import { randomInt, randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import type mysql from 'mysql2/promise';
import { one, pool, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { Role } from '../../common/auth';
import { normalizeIndianPhone } from '../../common/phone';
import { isValidLatLng } from '../../common/geo';
import { emitToUsers } from '../../realtime/hub';
import { deleteDocumentFile } from '../../common/uploads';
import { deletePhotoFile } from '../carer/photo';
import { invalidatePublicCaregiverCache } from '../public/service';
import { getBookingDetailById } from '../bookings/service';
import { getAdminCarerDetail } from './service';

export async function writeAuditLog(
  conn: Pick<mysql.PoolConnection, 'query'>,
  p: { actorUserId: number; action: string; entityType: string; entityId: string; before?: unknown; after?: unknown; note?: string; ip?: string },
) {
  await conn.query(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json, note, ip)
     VALUES (:actor, :action, :etype, :eid, :before, :after, :note, :ip)`,
    {
      actor: p.actorUserId,
      action: p.action,
      etype: p.entityType,
      eid: p.entityId,
      before: p.before !== undefined ? JSON.stringify(p.before) : null,
      after: p.after !== undefined ? JSON.stringify(p.after) : null,
      note: p.note ?? null,
      ip: p.ip ?? null,
    },
  );
}

// ── USERS & ROLES ──────────────────────────────────────────────────────────

export async function listAdminUsers(opts: { q?: string; role?: string; status?: string; limit?: number } = {}) {
  const limit = Math.min(opts.limit ?? 100, 200);
  const like = opts.q?.trim() ? `%${opts.q.trim()}%` : null;
  const rows = await query<any>(
    `SELECT u.id, u.uuid, u.phone, u.email, u.full_name, u.gender, u.language, u.status, u.last_login_at, u.created_at,
            cp.verification_status AS carer_status, cp.is_online AS carer_online,
            (SELECT GROUP_CONCAT(ur.role ORDER BY ur.role) FROM user_roles ur WHERE ur.user_id = u.id) AS roles_csv,
            (SELECT COUNT(*) FROM bookings b WHERE b.customer_user_id = u.id OR b.carer_id = u.id) AS bookings_count,
            (SELECT locked_until FROM otp_lockouts ol WHERE ol.phone = u.phone AND ol.locked_until > UTC_TIMESTAMP()) AS otp_locked_until
     FROM users u
     LEFT JOIN carer_profiles cp ON cp.user_id = u.id
     WHERE (:status IS NULL OR u.status = :status)
       AND (:role IS NULL OR EXISTS (SELECT 1 FROM user_roles ur2 WHERE ur2.user_id = u.id AND ur2.role = :role))
       AND (:like IS NULL OR u.full_name LIKE :like OR u.phone LIKE :like OR u.email LIKE :like)
     ORDER BY u.created_at DESC
     LIMIT :limit`,
    { status: opts.status ?? null, role: opts.role ?? null, like, limit },
  );

  return rows.map((r) => ({
    id: r.uuid,
    phone: r.phone,
    email: r.email,
    fullName: r.full_name,
    gender: r.gender,
    language: r.language,
    status: r.status,
    roles: r.roles_csv ? String(r.roles_csv).split(',') : [],
    carerStatus: r.carer_status ?? null,
    carerOnline: !!r.carer_online,
    bookingsCount: Number(r.bookings_count ?? 0),
    otpLockedUntil: r.otp_locked_until ?? null,
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  }));
}

export async function adminCreateUser(
  adminUserId: number,
  input: {
    phone: string;
    fullName: string;
    email?: string;
    password?: string;
    gender?: 'male' | 'female' | 'other';
    language?: 'en' | 'hi' | 'gu';
    roles: Role[];
  },
  ip?: string,
) {
  const phone = normalizeIndianPhone(input.phone);
  const existing = await one<{ id: number }>('SELECT id FROM users WHERE phone = :phone', { phone });
  if (existing) throw new ApiError(409, 'PHONE_EXISTS', 'A user with this phone number already exists');
  if (input.email) {
    const emailDup = await one<{ id: number }>('SELECT id FROM users WHERE email = :email', { email: input.email.toLowerCase() });
    if (emailDup) throw new ApiError(409, 'EMAIL_EXISTS', 'A user with this email already exists');
  }

  const hash = input.password ? await bcrypt.hash(input.password, 10) : null;
  const uuid = randomUUID();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = (await conn.query(
      `INSERT INTO users (uuid, phone, email, password_hash, full_name, gender, language, status)
       VALUES (:uuid, :phone, :email, :hash, :name, :gender, :lang, 'active')`,
      {
        uuid, phone, email: input.email?.toLowerCase() ?? null, hash,
        name: input.fullName, gender: input.gender ?? null, lang: input.language ?? 'en',
      },
    )) as any;
    const uid = res.insertId;
    for (const role of new Set(input.roles)) {
      await conn.query('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, :r)', { u: uid, r: role });
    }
    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: 'USER_CREATED', entityType: 'user', entityId: uuid,
      after: { phone, fullName: input.fullName, roles: [...new Set(input.roles)] }, ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  return (await listAdminUsers({ q: phone, limit: 1 }))[0];
}

export async function adminUpdateUser(
  userUuid: string,
  adminUserId: number,
  input: {
    fullName?: string;
    email?: string | null;
    gender?: 'male' | 'female' | 'other' | null;
    language?: 'en' | 'hi' | 'gu';
    status?: 'active' | 'blocked';
    roles?: Role[];
    password?: string;
    note?: string;
  },
  ip?: string,
) {
  const u = await one<any>('SELECT * FROM users WHERE uuid = :u', { u: userUuid });
  if (!u) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');

  // Self-lockout safety guard
  if (Number(u.id) === adminUserId) {
    if (input.status === 'blocked') throw new ApiError(400, 'SELF_ACTION_BLOCKED', 'You cannot block your own admin account');
    if (input.roles && !input.roles.includes('ADMIN')) {
      throw new ApiError(400, 'SELF_ACTION_BLOCKED', 'You cannot remove your own ADMIN role');
    }
  }

  if (input.email) {
    const emailDup = await one<{ id: number }>('SELECT id FROM users WHERE email = :e AND id <> :id', { e: input.email.toLowerCase(), id: u.id });
    if (emailDup) throw new ApiError(409, 'EMAIL_EXISTS', 'This email is already used by another account');
  }

  const prevRoles = (await query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = :id', { id: u.id })).map((r) => r.role);
  const passwordHash = input.password ? await bcrypt.hash(input.password, 10) : null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE users
       SET full_name = COALESCE(:name, full_name),
           email = CASE WHEN :emailSet = 1 THEN :email ELSE email END,
           gender = CASE WHEN :genderSet = 1 THEN :gender ELSE gender END,
           language = COALESCE(:lang, language),
           status = COALESCE(:status, status),
           password_hash = COALESCE(:pw, password_hash)
       WHERE id = :id`,
      {
        name: input.fullName ?? null,
        emailSet: input.email !== undefined ? 1 : 0,
        email: input.email ? input.email.toLowerCase() : null,
        genderSet: input.gender !== undefined ? 1 : 0,
        gender: input.gender ?? null,
        lang: input.language ?? null,
        status: input.status ?? null,
        pw: passwordHash,
        id: u.id,
      },
    );

    if (input.roles) {
      await conn.query('DELETE FROM user_roles WHERE user_id = :id', { id: u.id });
      for (const r of new Set(input.roles)) {
        await conn.query('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:id, :r)', { id: u.id, r });
      }
    }

    if (input.status === 'blocked') {
      await conn.query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = :id AND revoked_at IS NULL', { id: u.id });
      await conn.query('UPDATE carer_profiles SET is_online = 0, live_lat = NULL, live_lng = NULL WHERE user_id = :id', { id: u.id });
    }

    await writeAuditLog(conn, {
      actorUserId: adminUserId,
      action: input.status === 'blocked' ? 'USER_BLOCKED' : input.status === 'active' && u.status === 'blocked' ? 'USER_UNBLOCKED' : 'USER_UPDATED',
      entityType: 'user',
      entityId: userUuid,
      before: { fullName: u.full_name, email: u.email, status: u.status, roles: prevRoles },
      after: {
        fullName: input.fullName ?? u.full_name,
        email: input.email !== undefined ? input.email : u.email,
        status: input.status ?? u.status,
        roles: input.roles ?? prevRoles,
        passwordReset: !!passwordHash,
      },
      note: input.note,
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  return (await listAdminUsers({ q: u.phone, limit: 1 }))[0];
}

export async function adminUnlockUserOtp(userUuid: string, adminUserId: number, ip?: string) {
  const u = await one<any>('SELECT id, uuid, phone FROM users WHERE uuid = :u', { u: userUuid });
  if (!u) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM otp_lockouts WHERE phone = :phone', { phone: u.phone });
    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: 'USER_OTP_UNLOCKED', entityType: 'user', entityId: u.uuid,
      note: `Cleared OTP lockout for ${u.phone}`, ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return { ok: true };
}

export async function adminDeleteUser(userUuid: string, adminUserId: number, ip?: string) {
  const u = await one<any>('SELECT id, uuid, phone, email, full_name FROM users WHERE uuid = :u', { u: userUuid });
  if (!u) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');

  if (Number(u.id) === adminUserId) {
    throw new ApiError(400, 'SELF_ACTION_BLOCKED', 'You cannot delete your own admin account');
  }

  const activeBooking = await one<{ id: number }>(
    `SELECT id FROM bookings
     WHERE (customer_user_id = :id OR carer_id = :id)
       AND status IN ('requested', 'accepted', 'on_the_way', 'in_progress')
     LIMIT 1`,
    { id: u.id },
  );
  if (activeBooking) {
    throw new ApiError(409, 'ACTIVE_BOOKINGS_EXIST', 'Cancel or complete active bookings before deleting this user');
  }

  const [docRows, cpRow] = await Promise.all([
    query<{ file_key: string }>('SELECT file_key FROM carer_documents WHERE carer_id = :id', { id: u.id }),
    one<any>(
      'SELECT slug, photo_file_key, photo_thumb_key, pending_photo_file_key, pending_photo_thumb_key FROM carer_profiles WHERE user_id = :id',
      { id: u.id },
    ),
  ]);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Clean up non-cascading booking references
    await conn.query(
      `DELETE FROM booking_offers
       WHERE carer_id = :id
          OR booking_id IN (SELECT id FROM bookings WHERE customer_user_id = :id)`,
      { id: u.id },
    );
    await conn.query('UPDATE bookings SET carer_id = NULL WHERE carer_id = :id', { id: u.id });
    await conn.query('DELETE FROM bookings WHERE customer_user_id = :id', { id: u.id });
    await conn.query('DELETE FROM audit_logs WHERE actor_user_id = :id', { id: u.id });
    await conn.query('DELETE FROM otp_codes WHERE phone = :phone', { phone: u.phone });
    await conn.query('DELETE FROM otp_lockouts WHERE phone = :phone', { phone: u.phone });

    // Cascades user_roles, refresh_tokens, consents, addresses, recipients, carer_profiles, carer_documents, etc.
    await conn.query('DELETE FROM users WHERE id = :id', { id: u.id });

    await writeAuditLog(conn, {
      actorUserId: adminUserId,
      action: 'USER_DELETED',
      entityType: 'user',
      entityId: u.uuid,
      before: { phone: u.phone, email: u.email, fullName: u.full_name },
      note: `Permanently deleted user ${u.full_name || u.phone}`,
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  // Clean up uploaded files on disk (best-effort)
  for (const d of docRows) {
    try { deleteDocumentFile(d.file_key); } catch { /* ignore */ }
  }
  if (cpRow) {
    for (const k of [cpRow.photo_file_key, cpRow.photo_thumb_key, cpRow.pending_photo_file_key, cpRow.pending_photo_thumb_key]) {
      if (k) { try { deletePhotoFile(k); } catch { /* ignore */ } }
    }
    if (cpRow.slug) invalidatePublicCaregiverCache(cpRow.slug);
  }

  return { ok: true, deletedId: u.uuid };
}

// ── CARER FULL MANAGEMENT ──────────────────────────────────────────────────

export async function adminCreateCarer(
  adminUserId: number,
  input: {
    phone: string;
    fullName: string;
    gender?: 'male' | 'female' | 'other';
    bio?: string;
    experienceYears: number;
    homeLat: number;
    homeLng: number;
    serviceRadiusKm: number;
    level?: 'bronze' | 'silver' | 'gold';
    languages: string[];
    services: { serviceId: number; hourlyRatePaise: number }[];
    schedulePreset: 'daily' | 'weekdays' | 'nights';
    verificationStatus: 'approved' | 'pending';
  },
  ip?: string,
) {
  if (!isValidLatLng(input.homeLat, input.homeLng)) throw new ApiError(400, 'LOCATION_INVALID', 'Invalid coordinates');
  const phone = normalizeIndianPhone(input.phone);

  const svcRows = await query<any>('SELECT id, min_rate_paise, max_rate_paise FROM services WHERE is_active = 1');
  const svcMap = new Map<number, any>(svcRows.map((s) => [Number(s.id), s]));
  for (const s of input.services) {
    if (!svcMap.has(s.serviceId)) throw new ApiError(400, 'SERVICE_NOT_FOUND', `Service ${s.serviceId} not found`);
  }

  const conn = await pool.getConnection();
  let carerUuid = '';
  try {
    await conn.beginTransaction();
    const [existingUsers] = (await conn.query('SELECT id, uuid FROM users WHERE phone = :p', { p: phone })) as any;
    let uid: number;
    if (existingUsers.length > 0) {
      uid = existingUsers[0].id;
      carerUuid = existingUsers[0].uuid;
      const [existingRoles] = (await conn.query('SELECT role FROM user_roles WHERE user_id = :u', { u: uid })) as any;
      const conflict = existingRoles.find((r: any) => r.role !== 'CARER');
      if (conflict) {
        throw new ApiError(409, 'ROLE_CONFLICT', `This mobile number already belongs to a ${conflict.role} account. Use a separate mobile number for a Caregiver.`);
      }
      await conn.query('UPDATE users SET full_name = :name, gender = COALESCE(:g, gender) WHERE id = :id', {
        name: input.fullName, g: input.gender ?? null, id: uid,
      });
    } else {
      carerUuid = randomUUID();
      const [uRes] = (await conn.query(
        `INSERT INTO users (uuid, phone, full_name, gender, language, status)
         VALUES (:uuid, :p, :name, :g, 'gu', 'active')`,
        { uuid: carerUuid, p: phone, name: input.fullName, g: input.gender ?? null },
      )) as any;
      uid = uRes.insertId;
    }

    await conn.query("INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, 'CARER')", { u: uid });

    const verifiedAtSql = input.verificationStatus === 'approved' ? 'UTC_TIMESTAMP()' : 'NULL';
    await conn.query(
      `INSERT INTO carer_profiles
       (user_id, bio, experience_years, home_lat, home_lng, service_radius_km, level, verification_status, verified_at, reviewed_by)
       VALUES (:u, :bio, :exp, :lat, :lng, :rad, :lvl, :st, ${verifiedAtSql}, :adm)
       ON DUPLICATE KEY UPDATE
         bio = VALUES(bio), experience_years = VALUES(experience_years),
         home_lat = VALUES(home_lat), home_lng = VALUES(home_lng),
         service_radius_km = VALUES(service_radius_km), level = VALUES(level),
         verification_status = VALUES(verification_status),
         verified_at = IF(VALUES(verification_status) = 'approved', UTC_TIMESTAMP(), verified_at),
         reviewed_by = VALUES(reviewed_by)`,
      {
        u: uid, bio: input.bio ?? null, exp: input.experienceYears,
        lat: input.homeLat, lng: input.homeLng, rad: input.serviceRadiusKm,
        lvl: input.level ?? 'bronze', st: input.verificationStatus, adm: adminUserId,
      },
    );

    await conn.query('DELETE FROM carer_languages WHERE carer_id = :u', { u: uid });
    for (const lang of new Set(input.languages.length ? input.languages : ['gu', 'hi'])) {
      await conn.query('INSERT INTO carer_languages (carer_id, language_code) VALUES (:u, :l)', { u: uid, l: lang });
    }

    await conn.query('DELETE FROM carer_services WHERE carer_id = :u', { u: uid });
    for (const s of input.services) {
      await conn.query('INSERT INTO carer_services (carer_id, service_id, hourly_rate_paise) VALUES (:u, :sid, :rate)', {
        u: uid, sid: s.serviceId, rate: s.hourlyRatePaise,
      });
    }

    await conn.query('DELETE FROM availability_slots WHERE carer_id = :u', { u: uid });
    const slots: [number, string, string][] =
      input.schedulePreset === 'weekdays'
        ? [1, 2, 3, 4, 5].map((d) => [d, '08:00:00', '20:00:00'])
        : input.schedulePreset === 'nights'
          ? [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [[d, '20:00:00', '23:59:59'], [d, '00:00:00', '07:00:00']] as [number, string, string][])
          : [0, 1, 2, 3, 4, 5, 6].map((d) => [d, '07:00:00', '21:00:00']);
    for (const [wd, st, en] of slots) {
      await conn.query('INSERT INTO availability_slots (carer_id, weekday, start_time, end_time) VALUES (:u, :wd, :st, :en)', {
        u: uid, wd, st, en,
      });
    }

    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: 'CARER_CREATED', entityType: 'carer', entityId: carerUuid,
      after: { phone, fullName: input.fullName, homeLat: input.homeLat, homeLng: input.homeLng, status: input.verificationStatus },
      note: 'Created directly from Admin panel', ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  return getAdminCarerDetail(carerUuid);
}

export async function adminUpdateCarer(
  carerUuid: string,
  adminUserId: number,
  input: {
    fullName?: string;
    bio?: string;
    experienceYears?: number;
    homeLat?: number;
    homeLng?: number;
    serviceRadiusKm?: number;
    level?: 'bronze' | 'silver' | 'gold';
    isOnline?: boolean;
    languages?: string[];
    services?: { serviceId: number; hourlyRatePaise: number }[];
    note?: string;
  },
  ip?: string,
) {
  const row = await one<any>(
    `SELECT cp.*, u.uuid, u.full_name FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');
  if ((input.homeLat !== undefined || input.homeLng !== undefined)) {
    const lat = input.homeLat ?? Number(row.home_lat);
    const lng = input.homeLng ?? Number(row.home_lng);
    if (!isValidLatLng(lat, lng)) throw new ApiError(400, 'LOCATION_INVALID', 'Invalid coordinates');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (input.fullName) {
      await conn.query('UPDATE users SET full_name = :name WHERE id = :id', { name: input.fullName, id: row.user_id });
    }
    const nextLat = input.homeLat ?? Number(row.home_lat);
    const nextLng = input.homeLng ?? Number(row.home_lng);

    await conn.query(
      `UPDATE carer_profiles
       SET bio = COALESCE(:bio, bio),
           experience_years = COALESCE(:exp, experience_years),
           home_lat = :lat,
           home_lng = :lng,
           service_radius_km = COALESCE(:rad, service_radius_km),
           level = COALESCE(:lvl, level),
           is_online = COALESCE(:online, is_online),
           live_lat = CASE WHEN :online = 1 THEN COALESCE(live_lat, :lat) WHEN :online = 0 THEN NULL ELSE live_lat END,
           live_lng = CASE WHEN :online = 1 THEN COALESCE(live_lng, :lng) WHEN :online = 0 THEN NULL ELSE live_lng END,
           last_location_at = CASE WHEN :online = 1 THEN UTC_TIMESTAMP() ELSE last_location_at END
       WHERE user_id = :uid`,
      {
        bio: input.bio ?? null,
        exp: input.experienceYears ?? null,
        lat: nextLat,
        lng: nextLng,
        rad: input.serviceRadiusKm ?? null,
        lvl: input.level ?? null,
        online: input.isOnline === undefined ? null : (input.isOnline ? 1 : 0),
        uid: row.user_id,
      },
    );

    if (input.languages) {
      await conn.query('DELETE FROM carer_languages WHERE carer_id = :u', { u: row.user_id });
      for (const l of new Set(input.languages)) {
        await conn.query('INSERT INTO carer_languages (carer_id, language_code) VALUES (:u, :l)', { u: row.user_id, l });
      }
    }

    if (input.services) {
      await conn.query('DELETE FROM carer_services WHERE carer_id = :u', { u: row.user_id });
      for (const s of input.services) {
        await conn.query('INSERT INTO carer_services (carer_id, service_id, hourly_rate_paise) VALUES (:u, :sid, :rate)', {
          u: row.user_id, sid: s.serviceId, rate: s.hourlyRatePaise,
        });
      }
    }

    await writeAuditLog(conn, {
      actorUserId: adminUserId,
      action: 'CARER_UPDATED',
      entityType: 'carer',
      entityId: carerUuid,
      before: {
        fullName: row.full_name, experienceYears: row.experience_years,
        serviceRadiusKm: Number(row.service_radius_km), level: row.level, isOnline: !!row.is_online,
      },
      after: {
        fullName: input.fullName ?? row.full_name,
        experienceYears: input.experienceYears ?? row.experience_years,
        serviceRadiusKm: input.serviceRadiusKm ?? Number(row.service_radius_km),
        level: input.level ?? row.level,
        isOnline: input.isOnline ?? !!row.is_online,
      },
      note: input.note || 'Updated from Admin panel',
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  return getAdminCarerDetail(carerUuid);
}

export async function adminReviewDocument(
  docUuid: string,
  adminUserId: number,
  status: 'approved' | 'rejected',
  rejectReason?: string,
  ip?: string,
  rejectApplication = false,
) {
  const doc = await one<any>(
    `SELECT cd.*, u.uuid AS carer_uuid, cp.verification_status
     FROM carer_documents cd
     JOIN users u ON u.id = cd.carer_id
     LEFT JOIN carer_profiles cp ON cp.user_id = cd.carer_id
     WHERE cd.uuid = :u`,
    { u: docUuid },
  );
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found');

  const trimmedReason = rejectReason?.trim() ?? '';
  if (status === 'rejected' && trimmedReason.length < 3) {
    throw new ApiError(400, 'REASON_REQUIRED', 'Please provide clear feedback explaining why this document was rejected (at least 3 characters)');
  }

  let applicationRejected = false;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE carer_documents SET status = :st, reject_reason = :reason, reviewed_by = :adm, reviewed_at = UTC_TIMESTAMP()
       WHERE id = :id`,
      { st: status, reason: status === 'rejected' ? trimmedReason : null, adm: adminUserId, id: doc.id },
    );
    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: `DOCUMENT_${status.toUpperCase()}`, entityType: 'document', entityId: docUuid,
      before: { status: doc.status, rejectReason: doc.reject_reason },
      after: { status, rejectReason: status === 'rejected' ? trimmedReason : null, docType: doc.doc_type },
      note: status === 'rejected' ? trimmedReason : `Approved ${doc.doc_type}`,
      ip,
    });

    if (status === 'rejected' && rejectApplication) {
      const appReason = `${String(doc.doc_type).toUpperCase()} rejected: ${trimmedReason}`.slice(0, 300);
      await conn.query(
        `UPDATE carer_profiles
         SET verification_status = 'rejected', is_online = 0, live_lat = NULL, live_lng = NULL,
             rejection_reason = :reason, reviewed_by = :adm
         WHERE user_id = :uid`,
        { reason: appReason, adm: adminUserId, uid: doc.carer_id },
      );
      await writeAuditLog(conn, {
        actorUserId: adminUserId, action: 'CARER_REJECTED', entityType: 'carer', entityId: doc.carer_uuid,
        before: { verificationStatus: doc.verification_status },
        after: { verificationStatus: 'rejected', reason: appReason },
        note: appReason, ip,
      });
      applicationRejected = true;
    }

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers(
    [doc.carer_id],
    {
      type: 'kyc.updated',
      carerId: doc.carer_uuid,
      docId: docUuid,
      status: applicationRejected ? 'rejected' : status,
      note: status === 'rejected' ? trimmedReason : `Document ${doc.doc_type} approved`,
    },
    true,
  );
  return {
    id: docUuid,
    status,
    rejectReason: status === 'rejected' ? trimmedReason : null,
    reviewedAt: new Date().toISOString(),
    applicationRejected,
  };
}

// ── BOOKINGS FULL OVERRIDE ─────────────────────────────────────────────────

export async function adminUpdateBooking(
  bookingUuid: string,
  adminUserId: number,
  input: {
    status?: 'requested' | 'accepted' | 'on_the_way' | 'in_progress' | 'completed' | 'cancelled' | 'expired';
    paymentStatus?: 'pending' | 'test_paid' | 'cash_due' | 'cash_collected' | 'refunded';
    totalPaise?: number;
    notes?: string;
    startAt?: Date;
    durationMin?: number;
    reason?: string;
  },
  ip?: string,
) {
  const b = await one<any>('SELECT * FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');

  if (input.status && ['accepted', 'on_the_way', 'in_progress', 'completed'].includes(input.status) && !b.carer_id) {
    throw new ApiError(400, 'CARER_REQUIRED', 'Assign a caregiver to this booking before moving it to this status');
  }

  let cancelledOfferCarers: number[] = [];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [lockedRows] = (await conn.query('SELECT * FROM bookings WHERE id = :id FOR UPDATE', { id: b.id })) as any;
    const locked = lockedRows[0];

    const nextStatus = input.status ?? locked.status;
    const nextStart = input.startAt ?? new Date(locked.start_at);
    const nextDur = input.durationMin ?? Number(locked.duration_min);
    const nextEnd = new Date(nextStart.getTime() + nextDur * 60000);

    let nextTotal = Number(locked.total_paise);
    let nextComm = Number(locked.commission_paise);
    let nextEarn = Number(locked.carer_earning_paise);
    if (input.totalPaise !== undefined) {
      nextTotal = input.totalPaise;
      const pct = Number(locked.commission_pct ?? 20);
      nextComm = Math.round((nextTotal * pct) / 100);
      nextEarn = nextTotal - nextComm;
    }

    const nextOtp = ['accepted', 'on_the_way'].includes(nextStatus) && !locked.checkin_otp
      ? String(randomInt(1000, 10000))
      : locked.checkin_otp;

    await conn.query(
      `UPDATE bookings
       SET status = :st,
           payment_status = COALESCE(:pay, payment_status),
           total_paise = :total,
           commission_paise = :comm,
           carer_earning_paise = :earn,
           notes = CASE WHEN :notesSet = 1 THEN :notes ELSE notes END,
           start_at = :start,
           end_at = :end,
           duration_min = :dur,
           checkin_otp = :otp,
           cancelled_by = IF(:st = 'cancelled' AND cancelled_by IS NULL, 'admin', cancelled_by),
           cancel_reason = IF(:st = 'cancelled', COALESCE(:reason, cancel_reason), cancel_reason),
           cancelled_at = IF(:st = 'cancelled' AND cancelled_at IS NULL, UTC_TIMESTAMP(), cancelled_at),
           on_the_way_at = IF(:st = 'on_the_way' AND on_the_way_at IS NULL, UTC_TIMESTAMP(), on_the_way_at),
           checked_in_at = IF(:st = 'in_progress' AND checked_in_at IS NULL, UTC_TIMESTAMP(), checked_in_at),
           completed_at = IF(:st = 'completed' AND completed_at IS NULL, UTC_TIMESTAMP(), completed_at)
       WHERE id = :id`,
      {
        st: nextStatus,
        pay: input.paymentStatus ?? null,
        total: nextTotal,
        comm: nextComm,
        earn: nextEarn,
        notesSet: input.notes !== undefined ? 1 : 0,
        notes: input.notes ?? null,
        start: nextStart,
        end: nextEnd,
        dur: nextDur,
        otp: nextOtp,
        reason: input.reason ?? null,
        id: locked.id,
      },
    );

    if (nextStatus === 'completed' && locked.status !== 'completed' && locked.carer_id) {
      await conn.query('UPDATE carer_profiles SET jobs_completed = jobs_completed + 1 WHERE user_id = :cid', { cid: locked.carer_id });
    }

    if (['cancelled', 'completed', 'expired'].includes(nextStatus)) {
      const [pending] = (await conn.query("SELECT carer_id FROM booking_offers WHERE booking_id = :bid AND status = 'pending'", { bid: locked.id })) as any;
      cancelledOfferCarers = pending.map((r: any) => Number(r.carer_id));
      await conn.query("UPDATE booking_offers SET status = 'cancelled' WHERE booking_id = :bid AND status = 'pending'", { bid: locked.id });
    }

    if (input.status && input.status !== locked.status) {
      await conn.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_user_id, actor_role, note)
         VALUES (:bid, :from, :to, :adm, 'ADMIN', :note)`,
        { bid: locked.id, from: locked.status, to: nextStatus, adm: adminUserId, note: input.reason || 'Admin override' },
      );
    }

    await writeAuditLog(conn, {
      actorUserId: adminUserId,
      action: 'BOOKING_ADMIN_OVERRIDE',
      entityType: 'booking',
      entityId: bookingUuid,
      before: { status: locked.status, paymentStatus: locked.payment_status, totalPaise: Number(locked.total_paise), notes: locked.notes },
      after: { status: nextStatus, paymentStatus: input.paymentStatus ?? locked.payment_status, totalPaise: nextTotal, notes: input.notes ?? locked.notes },
      note: input.reason || 'Admin override',
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([b.customer_user_id, b.carer_id], {
    type: 'booking.updated',
    bookingId: bookingUuid,
    status: input.status ?? b.status,
    note: input.status && input.status !== b.status ? `Admin updated status to ${input.status.replace(/_/g, ' ')}` : undefined,
  });
  if (cancelledOfferCarers.length > 0) {
    emitToUsers(cancelledOfferCarers, { type: 'offer.updated', bookingId: bookingUuid, status: 'cancelled' }, false);
  }

  return getBookingDetailById(b.id, { id: adminUserId, uuid: '', roles: ['ADMIN'] });
}

// ── SERVICES CATALOG CRUD ──────────────────────────────────────────────────

export async function listAdminServices() {
  const rows = await query<any>(
    `SELECT s.*,
            (SELECT COUNT(*) FROM carer_services cs WHERE cs.service_id = s.id) AS carers_count,
            (SELECT COUNT(*) FROM bookings b WHERE b.service_id = s.id) AS bookings_count
     FROM services s
     ORDER BY s.id ASC`,
  );
  return rows.map((s) => ({
    id: s.id,
    code: s.code,
    nameEn: s.name_en,
    nameHi: s.name_hi,
    nameGu: s.name_gu,
    descriptionEn: s.description_en,
    minRatePaise: Number(s.min_rate_paise),
    maxRatePaise: Number(s.max_rate_paise),
    isClinical: !!s.is_clinical,
    isActive: !!s.is_active,
    carersCount: Number(s.carers_count ?? 0),
    bookingsCount: Number(s.bookings_count ?? 0),
  }));
}

export async function adminCreateService(
  adminUserId: number,
  input: {
    code: string;
    nameEn: string;
    nameHi: string;
    nameGu: string;
    descriptionEn?: string;
    minRatePaise: number;
    maxRatePaise: number;
    isClinical: boolean;
    isActive?: boolean;
  },
  ip?: string,
) {
  if (input.maxRatePaise < input.minRatePaise) throw new ApiError(400, 'INVALID_RATE', 'Max rate must be >= min rate');
  const dup = await one<{ id: number }>('SELECT id FROM services WHERE code = :c', { c: input.code });
  if (dup) throw new ApiError(409, 'SERVICE_CODE_EXISTS', 'A service with this code already exists');

  const conn = await pool.getConnection();
  let newId = 0;
  try {
    await conn.beginTransaction();
    const [res] = (await conn.query(
      `INSERT INTO services (code, name_en, name_hi, name_gu, description_en, min_rate_paise, max_rate_paise, is_clinical, is_active)
       VALUES (:code, :en, :hi, :gu, :desc, :min, :max, :clin, :act)`,
      {
        code: input.code, en: input.nameEn, hi: input.nameHi, gu: input.nameGu,
        desc: input.descriptionEn ?? null, min: input.minRatePaise, max: input.maxRatePaise,
        clin: input.isClinical ? 1 : 0, act: input.isActive === false ? 0 : 1,
      },
    )) as any;
    newId = res.insertId;
    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: 'SERVICE_CREATED', entityType: 'service', entityId: String(newId),
      after: input, ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return (await listAdminServices()).find((s) => s.id === newId);
}

export async function adminUpdateService(
  serviceId: number,
  adminUserId: number,
  input: {
    nameEn?: string;
    nameHi?: string;
    nameGu?: string;
    descriptionEn?: string;
    minRatePaise?: number;
    maxRatePaise?: number;
    isClinical?: boolean;
    isActive?: boolean;
  },
  ip?: string,
) {
  const existing = await one<any>('SELECT * FROM services WHERE id = :id', { id: serviceId });
  if (!existing) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Service not found');

  const nextMin = input.minRatePaise ?? Number(existing.min_rate_paise);
  const nextMax = input.maxRatePaise ?? Number(existing.max_rate_paise);
  if (nextMax < nextMin) throw new ApiError(400, 'INVALID_RATE', 'Max rate must be >= min rate');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE services
       SET name_en = COALESCE(:en, name_en),
           name_hi = COALESCE(:hi, name_hi),
           name_gu = COALESCE(:gu, name_gu),
           description_en = COALESCE(:desc, description_en),
           min_rate_paise = :min,
           max_rate_paise = :max,
           is_clinical = COALESCE(:clin, is_clinical),
           is_active = COALESCE(:act, is_active)
       WHERE id = :id`,
      {
        en: input.nameEn ?? null, hi: input.nameHi ?? null, gu: input.nameGu ?? null,
        desc: input.descriptionEn ?? null, min: nextMin, max: nextMax,
        clin: input.isClinical === undefined ? null : (input.isClinical ? 1 : 0),
        act: input.isActive === undefined ? null : (input.isActive ? 1 : 0),
        id: serviceId,
      },
    );
    await writeAuditLog(conn, {
      actorUserId: adminUserId, action: 'SERVICE_UPDATED', entityType: 'service', entityId: String(serviceId),
      before: { nameEn: existing.name_en, minRatePaise: Number(existing.min_rate_paise), maxRatePaise: Number(existing.max_rate_paise), isActive: !!existing.is_active },
      after: { nameEn: input.nameEn ?? existing.name_en, minRatePaise: nextMin, maxRatePaise: nextMax, isActive: input.isActive ?? !!existing.is_active },
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return (await listAdminServices()).find((s) => s.id === serviceId);
}

// ── PLATFORM SETTINGS ──────────────────────────────────────────────────────

export async function listPlatformSettings() {
  const rows = await query<any>('SELECT setting_key, setting_value, description, updated_at FROM platform_settings ORDER BY setting_key ASC');
  return rows.map((r) => ({
    key: r.setting_key,
    value: r.setting_value,
    description: r.description,
    updatedAt: r.updated_at,
  }));
}

export async function updatePlatformSettings(
  adminUserId: number,
  updates: Record<string, string>,
  ip?: string,
) {
  const beforeRows = await listPlatformSettings();
  const beforeMap = Object.fromEntries(beforeRows.map((r) => [r.key, r.value]));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const [key, val] of Object.entries(updates)) {
      await conn.query(
        `INSERT INTO platform_settings (setting_key, setting_value, updated_by)
         VALUES (:k, :v, :adm)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
        { k: key, v: String(val), adm: adminUserId },
      );
    }
    await writeAuditLog(conn, {
      actorUserId: adminUserId,
      action: 'SETTINGS_UPDATED',
      entityType: 'settings',
      entityId: 'platform',
      before: beforeMap,
      after: { ...beforeMap, ...updates },
      note: `Updated keys: ${Object.keys(updates).join(', ')}`,
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return listPlatformSettings();
}
