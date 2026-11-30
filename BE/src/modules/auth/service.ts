import crypto, { randomInt, randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import { env } from '../../config/env';
import { exec, one, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { normalizeIndianPhone } from '../../common/phone';
import { getSmsProvider } from './sms';
import { issueTokens } from './tokens';

const OTP_TTL_MIN = 5;
const MAX_ATTEMPTS = 5;
const LOCK_MIN = 15;
const RESEND_SECONDS = 30;
const MAX_SENDS_PER_10_MIN = 3;

const hashOtp = (phone: string, code: string) =>
  crypto.createHmac('sha256', env.OTP_PEPPER).update(`${phone}:${code}`).digest('hex');

export async function sendOtp(rawPhone: string) {
  const phone = normalizeIndianPhone(rawPhone);

  const lock = await one('SELECT 1 AS x FROM otp_lockouts WHERE phone = :p AND locked_until > UTC_TIMESTAMP()', { p: phone });
  if (lock) throw new ApiError(429, 'OTP_LOCKED', `Too many wrong attempts. Try again after ${LOCK_MIN} minutes`);

  const recent = await one<{ n: number; last_secs: number | null }>(
    `SELECT COUNT(*) AS n, TIMESTAMPDIFF(SECOND, MAX(created_at), UTC_TIMESTAMP()) AS last_secs
     FROM otp_codes WHERE phone = :p AND created_at > UTC_TIMESTAMP() - INTERVAL 10 MINUTE`, { p: phone });
  if (recent && Number(recent.n) >= MAX_SENDS_PER_10_MIN)
    throw new ApiError(429, 'OTP_RATE_LIMIT', 'Too many OTP requests. Please wait 10 minutes');
  if (recent && recent.last_secs !== null && Number(recent.last_secs) < RESEND_SECONDS)
    throw new ApiError(429, 'OTP_TOO_SOON', `Please wait ${RESEND_SECONDS - Number(recent.last_secs)} seconds before asking again`);

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const requestId = randomUUID();
  await exec(
    `INSERT INTO otp_codes (request_id, phone, code_hash, expires_at)
     VALUES (:rid, :p, :h, UTC_TIMESTAMP() + INTERVAL :m MINUTE)`,
    { rid: requestId, p: phone, h: hashOtp(phone, code), m: OTP_TTL_MIN });
  await getSmsProvider().sendOtp(phone, code);

  return { requestId, resendAfter: RESEND_SECONDS, ...(env.OTP_DEV_MODE ? { devOtp: code } : {}) };
}

export async function verifyOtp(rawPhone: string, otp: string, requestId: string, deviceId?: string) {
  const phone = normalizeIndianPhone(rawPhone);

  const lock = await one('SELECT 1 AS x FROM otp_lockouts WHERE phone = :p AND locked_until > UTC_TIMESTAMP()', { p: phone });
  if (lock) throw new ApiError(429, 'OTP_LOCKED', `Too many wrong attempts. Try again after ${LOCK_MIN} minutes`);

  // Count the attempt first (atomic), so parallel guesses cannot beat the limit.
  const bump = await exec(
    `UPDATE otp_codes SET attempts = attempts + 1
     WHERE request_id = :rid AND phone = :p AND used_at IS NULL AND attempts < :max AND expires_at > UTC_TIMESTAMP()`,
    { rid: requestId, p: phone, max: MAX_ATTEMPTS });
  if (bump.affectedRows === 0) throw new ApiError(400, 'OTP_INVALID', 'OTP is wrong or expired. Please request a new one');

  const row = await one<{ code_hash: string; attempts: number }>('SELECT code_hash, attempts FROM otp_codes WHERE request_id = :rid', { rid: requestId });
  const expected = Buffer.from(row!.code_hash, 'hex');
  const given = Buffer.from(hashOtp(phone, otp), 'hex');
  const ok = expected.length === given.length && crypto.timingSafeEqual(expected, given);

  if (!ok) {
    if (Number(row!.attempts) >= MAX_ATTEMPTS) {
      await exec(
        `INSERT INTO otp_lockouts (phone, locked_until) VALUES (:p, UTC_TIMESTAMP() + INTERVAL :m MINUTE)
         ON DUPLICATE KEY UPDATE locked_until = VALUES(locked_until)`, { p: phone, m: LOCK_MIN });
      await exec('UPDATE otp_codes SET used_at = UTC_TIMESTAMP() WHERE request_id = :rid', { rid: requestId });
      throw new ApiError(429, 'OTP_LOCKED', `Too many wrong attempts. Try again after ${LOCK_MIN} minutes`);
    }
    throw new ApiError(400, 'OTP_INVALID', 'OTP is wrong or expired. Please request a new one');
  }

  const used = await exec('UPDATE otp_codes SET used_at = UTC_TIMESTAMP() WHERE request_id = :rid AND used_at IS NULL', { rid: requestId });
  if (used.affectedRows === 0) throw new ApiError(400, 'OTP_INVALID', 'OTP is wrong or expired. Please request a new one');
  await exec('DELETE FROM otp_lockouts WHERE phone = :p', { p: phone });

  let user = await one<any>('SELECT * FROM users WHERE phone = :p', { p: phone });
  let isNewUser = false;
  if (!user) {
    await exec('INSERT IGNORE INTO users (uuid, phone) VALUES (:u, :p)', { u: randomUUID(), p: phone });
    user = await one<any>('SELECT * FROM users WHERE phone = :p', { p: phone });
    isNewUser = true;
  }
  if (user.status !== 'active') throw new ApiError(403, 'ACCOUNT_BLOCKED', 'This account is not active. Please contact support');

  await exec('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id', { id: user.id });
  const tokens = await issueTokens(user, deviceId);
  const roles = (await query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = :id', { id: user.id })).map((r) => r.role);
  return { ...tokens, isNewUser, needsRole: roles.length === 0, user: publicUser(user, roles) };
}

export function publicUser(u: any, roles: string[]) {
  return { id: u.uuid, phone: u.phone, email: u.email, fullName: u.full_name, gender: u.gender, language: u.language, roles };
}

const SELF_SERVICE_ROLES = ['PATIENT', 'CARER'] as const;
export type SelfRole = (typeof SELF_SERVICE_ROLES)[number];

/** Role select at signup. Strictly 1 isolated role per account; ADMIN can never be self-assigned. */
export async function addSelfRole(userId: number, role: SelfRole) {
  if (!SELF_SERVICE_ROLES.includes(role)) throw new ApiError(400, 'ROLE_NOT_ALLOWED', 'This role cannot be chosen');
  const existing = await query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = :u', { u: userId });
  if (existing.length > 0) {
    if (existing.some((r) => r.role === role)) return;
    throw new ApiError(409, 'ROLE_ALREADY_SET', `This account is already registered as ${existing[0].role}. Use a separate mobile number for a different role.`);
  }
  await exec('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, :r)', { u: userId, r: role });
}

export async function setPassword(userId: number, email: string, password: string) {
  const clash = await one('SELECT id FROM users WHERE email = :e AND id <> :id', { e: email.toLowerCase(), id: userId });
  if (clash) throw new ApiError(409, 'EMAIL_TAKEN', 'This email is already used');
  const hash = await bcrypt.hash(password, 12);
  await exec('UPDATE users SET email = :e, password_hash = :h WHERE id = :id', { e: email.toLowerCase(), h: hash, id: userId });
}

// A fixed hash so a login for an unknown email takes as long as a real one (no email enumeration by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

export async function emailLogin(email: string, password: string, deviceId?: string) {
  const user = await one<any>('SELECT * FROM users WHERE email = :e', { e: email.toLowerCase() });
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !user.password_hash || !ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is wrong');
  if (user.status !== 'active') throw new ApiError(403, 'ACCOUNT_BLOCKED', 'This account is not active. Please contact support');
  await exec('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id', { id: user.id });
  const tokens = await issueTokens(user, deviceId);
  const roles = (await query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = :id', { id: user.id })).map((r) => r.role);
  return { ...tokens, user: publicUser(user, roles) };
}
