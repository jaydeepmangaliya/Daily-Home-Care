import crypto from 'crypto';
import { randomUUID } from 'crypto';
import { pool } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { ACCESS_TTL_SECONDS, Role, signAccessToken } from '../../common/auth';

const REFRESH_TTL_DAYS = 30;
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export interface TokenPair { accessToken: string; refreshToken: string; expiresIn: number }

async function loadRoles(userId: number): Promise<Role[]> {
  const [rows] = (await pool.query('SELECT role FROM user_roles WHERE user_id = :id', { id: userId })) as any;
  return rows.map((r: any) => r.role as Role);
}

export async function issueTokens(user: { id: number; uuid: string }, deviceId?: string | null, familyId?: string): Promise<TokenPair> {
  const roles = await loadRoles(user.id);
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, device_id, expires_at)
     VALUES (:uid, :fam, :hash, :dev, UTC_TIMESTAMP() + INTERVAL :days DAY)`,
    { uid: user.id, fam: familyId ?? randomUUID(), hash: sha256(refreshToken), dev: deviceId ?? null, days: REFRESH_TTL_DAYS });
  return { accessToken: signAccessToken({ id: user.id, uuid: user.uuid, roles }), refreshToken, expiresIn: ACCESS_TTL_SECONDS };
}

/** Rotating refresh token. A token used twice means it was stolen, so the whole login family is revoked. */
export async function rotateRefreshToken(refreshToken: string): Promise<TokenPair> {
  const hash = sha256(refreshToken);
  const conn = await pool.getConnection();
  let user: { id: number; uuid: string }; let familyId: string; let deviceId: string | null;
  try {
    await conn.beginTransaction();
    const [rows] = (await conn.query(
      `SELECT rt.*, u.uuid, u.status,
              (rt.expires_at < UTC_TIMESTAMP()) AS expired
       FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
       WHERE rt.token_hash = :hash FOR UPDATE`, { hash })) as any;
    const row = rows[0];
    if (!row) { await conn.rollback(); throw new ApiError(401, 'TOKEN_INVALID', 'Please login again'); }
    if (row.revoked_at) {
      await conn.query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE family_id = :f AND revoked_at IS NULL', { f: row.family_id });
      await conn.commit();
      throw new ApiError(401, 'TOKEN_REUSED', 'Please login again');
    }
    if (row.expired || row.status !== 'active') { await conn.rollback(); throw new ApiError(401, 'TOKEN_INVALID', 'Please login again'); }
    await conn.query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE id = :id', { id: row.id });
    await conn.commit();
    user = { id: row.user_id, uuid: row.uuid }; familyId = row.family_id; deviceId = row.device_id;
  } catch (e) { try { await conn.rollback(); } catch {} throw e; } finally { conn.release(); }
  return issueTokens(user, deviceId, familyId);
}

export async function revokeRefreshToken(refreshToken: string) {
  await pool.query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE token_hash = :h AND revoked_at IS NULL', { h: sha256(refreshToken) });
}
