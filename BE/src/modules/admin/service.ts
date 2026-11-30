import { randomInt } from 'crypto';
import type mysql from 'mysql2/promise';
import { exec, one, pool, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { buildAvailabilitySummary, findNearestCandidates, shortName, TRAVEL_BUFFER_MIN } from '../search/service';
import { calculateBookingPrice } from '../bookings/pricing';
import { getBookingDetailById } from '../bookings/service';
import { emitToUsers, getRealtimeStats } from '../../realtime/hub';
import { postSystemMessage } from '../chat/service';
import { computeCarerCompleteness } from '../carer/safety';
import { deletePhotoFile, resolvePhotoPath } from '../carer/photo';
import { invalidatePublicCaregiverCache } from '../public/service';

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (!val) return fallback;
  if (typeof val === 'string') {
    try { return JSON.parse(val) as T; } catch { return fallback; }
  }
  return val as T;
}

async function writeAudit(
  conn: Pick<mysql.PoolConnection, 'query'>,
  p: { actorUserId: number; action: string; entityType: string; entityId: string; before?: unknown; after?: unknown; note?: string; ip?: string },
) {
  await conn.query(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json, note, ip)
     VALUES (:actor, :action, :etype, :eid, :before, :after, :note, :ip)`,
    {
      actor: p.actorUserId,
      action: p.action,
      entityType: undefined,
      etype: p.entityType,
      eid: p.entityId,
      before: p.before !== undefined ? JSON.stringify(p.before) : null,
      after: p.after !== undefined ? JSON.stringify(p.after) : null,
      note: p.note ?? null,
      ip: p.ip ?? null,
    },
  );
}

export async function getLiveOps() {
  const [counts, active, unassigned, late] = await Promise.all([
    one<any>(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE status <> 'deleted') AS total_users,
        (SELECT COUNT(*) FROM users WHERE status = 'blocked') AS blocked_users,
        (SELECT COUNT(*) FROM services WHERE is_active = 1) AS active_services,
        (SELECT COUNT(*) FROM carer_profiles WHERE verification_status = 'pending') AS pending_carers,
        (SELECT COUNT(*) FROM carer_profiles WHERE verification_status = 'approved') AS approved_carers,
        (SELECT COUNT(*) FROM carer_profiles WHERE verification_status = 'approved' AND is_online = 1) AS online_carers,
        (SELECT COUNT(*) FROM bookings WHERE status IN ('accepted','on_the_way','in_progress')) AS active_bookings,
        (SELECT COUNT(*) FROM bookings WHERE status IN ('requested','expired')) AS unassigned_bookings,
        (SELECT COUNT(*) FROM bookings WHERE status = 'completed') AS completed_bookings,
        (SELECT COALESCE(SUM(total_paise), 0) FROM bookings WHERE status IN ('accepted','on_the_way','in_progress','completed')) AS total_gmv_paise,
        (SELECT COALESCE(SUM(commission_paise), 0) FROM bookings WHERE status IN ('accepted','on_the_way','in_progress','completed')) AS platform_revenue_paise,
        (SELECT COALESCE(SUM(carer_earning_paise), 0) FROM bookings WHERE status IN ('accepted','on_the_way','in_progress','completed')) AS carer_payouts_paise
    `),
    query<any>(`
      SELECT b.uuid, b.status, b.start_at, b.duration_min, b.total_paise, b.booked_for, b.recipient_name, b.recipient_relation,
             s.name_en AS service_name,
             cu.full_name AS customer_name, cu.phone AS customer_phone,
             ca.full_name AS carer_name, ca.phone AS carer_phone, COALESCE(b.visit_area, a.area) AS area
      FROM bookings b
      JOIN services s ON s.id = b.service_id
      JOIN users cu ON cu.id = b.customer_user_id
      LEFT JOIN users ca ON ca.id = b.carer_id
      LEFT JOIN addresses a ON a.id = b.address_id
      WHERE b.status IN ('accepted','on_the_way','in_progress')
      ORDER BY b.start_at ASC LIMIT 30
    `),
    query<any>(`
      SELECT b.uuid, b.status, b.start_at, b.duration_min, b.is_emergency, b.total_paise, s.name_en AS service_name,
             cu.full_name AS customer_name, cu.phone AS customer_phone, COALESCE(b.visit_area, a.area) AS area,
             (SELECT COUNT(*) FROM booking_offers bo WHERE bo.booking_id = b.id AND bo.attempt_round = b.offer_round) AS tries
      FROM bookings b
      JOIN services s ON s.id = b.service_id
      JOIN users cu ON cu.id = b.customer_user_id
      LEFT JOIN addresses a ON a.id = b.address_id
      WHERE b.status IN ('requested','expired')
      ORDER BY b.is_emergency DESC, b.start_at ASC LIMIT 30
    `),
    query<any>(`
      SELECT b.uuid, b.status, b.start_at, s.name_en AS service_name,
             cu.full_name AS customer_name, ca.full_name AS carer_name, COALESCE(b.visit_area, a.area) AS area
      FROM bookings b
      JOIN services s ON s.id = b.service_id
      JOIN users cu ON cu.id = b.customer_user_id
      LEFT JOIN users ca ON ca.id = b.carer_id
      LEFT JOIN addresses a ON a.id = b.address_id
      WHERE b.status IN ('accepted','on_the_way') AND b.start_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE
      ORDER BY b.start_at ASC LIMIT 20
    `),
  ]);

  return {
    counts: {
      totalUsers: Number(counts?.total_users ?? 0),
      blockedUsers: Number(counts?.blocked_users ?? 0),
      activeServices: Number(counts?.active_services ?? 0),
      pendingCarers: Number(counts?.pending_carers ?? 0),
      approvedCarers: Number(counts?.approved_carers ?? 0),
      onlineCarers: Number(counts?.online_carers ?? 0),
      activeBookings: Number(counts?.active_bookings ?? 0),
      unassignedBookings: Number(counts?.unassigned_bookings ?? 0),
      completedBookings: Number(counts?.completed_bookings ?? 0),
      lateBookings: late.length,
      totalGmvPaise: Number(counts?.total_gmv_paise ?? 0),
      platformRevenuePaise: Number(counts?.platform_revenue_paise ?? 0),
      carerPayoutsPaise: Number(counts?.carer_payouts_paise ?? 0),
    },
    realtime: getRealtimeStats(),
    uptimeSeconds: Math.round(process.uptime()),
    activeBookings: active,
    unassignedBookings: unassigned,
    lateBookings: late,
  };
}

export async function listAdminCarers(status?: string) {
  const rows = await query<any>(
    `SELECT u.uuid, u.phone, u.full_name, u.gender,
            cp.experience_years, cp.service_radius_km, cp.is_online, cp.verification_status,
            cp.submitted_at, cp.verified_at, cp.rejection_reason, cp.rating_avg, cp.rating_count, cp.jobs_completed,
            (SELECT COUNT(*) FROM carer_services cs WHERE cs.carer_id = cp.user_id) AS services_count,
            (SELECT COUNT(*) FROM carer_documents cd WHERE cd.carer_id = cp.user_id) AS docs_count,
            (SELECT COUNT(*) FROM carer_documents cd WHERE cd.carer_id = cp.user_id AND cd.status = 'pending') AS pending_docs_count,
            (SELECT COUNT(*) FROM carer_documents cd WHERE cd.carer_id = cp.user_id AND cd.status = 'approved') AS approved_docs_count,
            (SELECT COUNT(*) FROM carer_documents cd WHERE cd.carer_id = cp.user_id AND cd.status = 'rejected') AS rejected_docs_count
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id
     WHERE (:status IS NULL OR cp.verification_status = :status)
     ORDER BY FIELD(cp.verification_status, 'pending', 'draft', 'rejected', 'approved', 'suspended'),
              COALESCE(cp.submitted_at, u.created_at) DESC`,
    { status: status ?? null },
  );
  return rows.map((r) => ({
    id: r.uuid,
    phone: r.phone,
    fullName: r.full_name,
    gender: r.gender,
    experienceYears: r.experience_years,
    serviceRadiusKm: Number(r.service_radius_km),
    isOnline: !!r.is_online,
    verificationStatus: r.verification_status,
    submittedAt: r.submitted_at,
    verifiedAt: r.verified_at,
    rejectionReason: r.rejection_reason,
    rating: Number(r.rating_avg),
    reviewCount: r.rating_count,
    jobsCompleted: r.jobs_completed,
    servicesCount: Number(r.services_count),
    docsCount: Number(r.docs_count),
    pendingDocsCount: Number(r.pending_docs_count),
    approvedDocsCount: Number(r.approved_docs_count),
    rejectedDocsCount: Number(r.rejected_docs_count),
  }));
}

export async function getAdminCarerDetail(carerUuid: string) {
  const c = await one<any>(
    `SELECT u.id AS user_id, u.uuid, u.phone, u.email, u.full_name, u.gender, u.status AS user_status, u.created_at,
            cp.slug, cp.public_views_count,
            cp.headline, cp.pending_headline, cp.bio, cp.pending_bio, cp.bio_status, cp.bio_reject_reason,
            cp.photo_file_key, cp.photo_thumb_key, cp.pending_photo_file_key, cp.pending_photo_thumb_key,
            cp.photo_status, cp.photo_reject_reason, cp.service_area_name, cp.verified_badges_json,
            cp.onboarding_step, cp.dob, cp.references_json, cp.emergency_contact_json, cp.rejected_at,
            cp.experience_years, cp.home_lat, cp.home_lng, cp.service_radius_km, cp.is_online,
            cp.verification_status, cp.verified_at, cp.submitted_at, cp.rejection_reason, cp.verification_checklist,
            cp.level, cp.rating_avg, cp.rating_count, cp.jobs_completed
     FROM carer_profiles cp JOIN users u ON u.id = cp.user_id
     WHERE u.uuid = :uuid`,
    { uuid: carerUuid },
  );
  if (!c) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');

  const [langs, services, availability, documents, skills, pastRoles, qualifications] = await Promise.all([
    query<{ language_code: string }>('SELECT language_code FROM carer_languages WHERE carer_id = :id', { id: c.user_id }),
    query<any>(
      `SELECT s.id, s.code, s.name_en, s.name_hi, s.name_gu, cs.hourly_rate_paise
       FROM carer_services cs JOIN services s ON s.id = cs.service_id WHERE cs.carer_id = :id ORDER BY s.id`,
      { id: c.user_id },
    ),
    query<any>('SELECT weekday, start_time, end_time FROM availability_slots WHERE carer_id = :id ORDER BY weekday, start_time', { id: c.user_id }),
    query<any>(
      `SELECT uuid, doc_type, id_last4, original_name, mime_type, size_bytes, status, reject_reason, uploaded_at, reviewed_at
       FROM carer_documents WHERE carer_id = :id ORDER BY uploaded_at DESC`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT sk.id, sk.code, sk.name_en, sk.name_hi, sk.name_gu
       FROM carer_skills ck JOIN skills sk ON sk.id = ck.skill_id WHERE ck.carer_id = :id ORDER BY sk.id`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT id, title, place_type, years FROM carer_past_roles WHERE carer_id = :id ORDER BY id ASC`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT q.id, q.name, q.institute, q.year, q.verified, q.verified_at, q.reject_reason, d.uuid AS document_uuid
       FROM carer_qualifications q LEFT JOIN carer_documents d ON d.id = q.document_id
       WHERE q.carer_id = :id ORDER BY q.id ASC`,
      { id: c.user_id },
    ),
  ]);

  const completeness = computeCarerCompleteness({
    hasPhoto: Boolean(c.photo_file_key || c.pending_photo_file_key),
    hasBio: Boolean((c.bio && String(c.bio).trim()) || (c.pending_bio && String(c.pending_bio).trim())),
    skillsCount: skills.length,
    experienceYears: Number(c.experience_years ?? 0),
    pastRolesCount: pastRoles.length,
    qualificationsCount: qualifications.length,
    languagesCount: langs.length,
    servicesCount: services.length,
  });

  return {
    id: c.uuid,
    slug: c.slug ?? null,
    publicViewsCount: Number(c.public_views_count ?? 0),
    phone: c.phone,
    email: c.email,
    fullName: c.full_name,
    shortName: shortName(c.full_name),
    gender: c.gender,
    userStatus: c.user_status,
    memberSince: c.created_at,
    // Public + moderation fields
    headline: c.headline ?? null,
    pendingHeadline: c.pending_headline ?? null,
    bio: c.bio ?? null,
    pendingBio: c.pending_bio ?? null,
    bioStatus: c.bio_status ?? 'pending',
    bioRejectReason: c.bio_reject_reason ?? null,
    photoStatus: c.photo_status ?? 'none',
    photoRejectReason: c.photo_reject_reason ?? null,
    hasApprovedPhoto: Boolean(c.photo_file_key),
    hasPendingPhoto: Boolean(c.pending_photo_file_key),
    serviceAreaName: c.service_area_name ?? null,
    verifiedBadges: parseJsonSafe<string[]>(c.verified_badges_json, []),
    onboardingStep: Number(c.onboarding_step ?? 1),
    // Private admin-only fields
    dob: c.dob ? String(c.dob).slice(0, 10) : null,
    references: parseJsonSafe<Array<{ name: string; phone: string; relation: string }>>(c.references_json, []),
    emergencyContact: parseJsonSafe<{ name: string; phone: string; relation: string } | null>(c.emergency_contact_json, null),
    rejectedAt: c.rejected_at ?? null,
    // Core profile fields
    experienceYears: c.experience_years,
    homeLat: c.home_lat,
    homeLng: c.home_lng,
    serviceRadiusKm: Number(c.service_radius_km),
    isOnline: !!c.is_online,
    verificationStatus: c.verification_status,
    submittedAt: c.submitted_at,
    verifiedAt: c.verified_at,
    rejectionReason: c.rejection_reason,
    verificationChecklist: parseJsonSafe<Record<string, boolean> | null>(c.verification_checklist, null),
    level: c.level,
    rating: Number(c.rating_avg),
    reviewCount: c.rating_count,
    jobsCompleted: c.jobs_completed,
    completeness,
    languages: langs.map((l) => l.language_code),
    skills: skills.map((sk) => ({
      id: sk.id, code: sk.code, name: { en: sk.name_en, hi: sk.name_hi, gu: sk.name_gu },
    })),
    pastRoles: pastRoles.map((pr) => ({
      id: pr.id, title: pr.title, placeType: pr.place_type, years: Number(pr.years),
    })),
    qualifications: qualifications.map((q) => ({
      id: q.id, name: q.name, institute: q.institute, year: q.year,
      documentId: q.document_uuid ?? null, verified: Boolean(q.verified),
      verifiedAt: q.verified_at ?? null, rejectReason: q.reject_reason ?? null,
    })),
    services: services.map((s) => ({
      id: s.id, code: s.code, name: s.name_en,
      nameI18n: { en: s.name_en, hi: s.name_hi, gu: s.name_gu },
      ratePaise: Number(s.hourly_rate_paise),
    })),
    availability: availability.map((a) => ({
      weekday: a.weekday,
      startTime: String(a.start_time).slice(0, 5),
      endTime: String(a.end_time).slice(0, 5),
    })),
    availabilitySummary: buildAvailabilitySummary(availability),
    documents: documents.map((d) => ({
      id: d.uuid, docType: d.doc_type, idLast4: d.id_last4, originalName: d.original_name,
      mimeType: d.mime_type, sizeBytes: d.size_bytes, status: d.status, rejectReason: d.reject_reason,
      uploadedAt: d.uploaded_at, reviewedAt: d.reviewed_at,
    })),
  };
}

export async function getAdminDocumentFile(docUuid: string) {
  const doc = await one<any>('SELECT * FROM carer_documents WHERE uuid = :u', { u: docUuid });
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found');
  return doc;
}

export async function reviewCarer(
  carerUuid: string,
  adminUserId: number,
  decision: 'approved' | 'rejected' | 'suspended',
  opts: { reason?: string; note?: string; checklist?: Record<string, boolean>; ip?: string },
) {
  const row = await one<any>(
    `SELECT cp.user_id, cp.verification_status, u.uuid FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const before = { verificationStatus: row.verification_status };

    if (decision === 'approved') {
      const derivedBadges = opts.checklist
        ? Object.entries(opts.checklist).filter(([, v]) => Boolean(v)).map(([k]) => k)
        : null;
      await conn.query(
        `UPDATE carer_profiles
         SET verification_status = 'approved', verified_at = UTC_TIMESTAMP(),
             rejection_reason = NULL, rejected_at = NULL, reviewed_by = :adm,
             bio_status = IF(pending_bio IS NULL AND pending_headline IS NULL AND bio IS NOT NULL, 'approved', bio_status),
             verification_checklist = COALESCE(:chk, verification_checklist),
             verified_badges_json = COALESCE(:badges, verified_badges_json)
         WHERE user_id = :uid`,
        {
          adm: adminUserId,
          chk: opts.checklist ? JSON.stringify(opts.checklist) : null,
          badges: derivedBadges ? JSON.stringify(derivedBadges) : null,
          uid: row.user_id,
        },
      );
      await conn.query(
        `UPDATE carer_documents SET status = 'approved', reviewed_by = :adm, reviewed_at = UTC_TIMESTAMP()
         WHERE carer_id = :uid AND status = 'pending'`,
        { adm: adminUserId, uid: row.user_id },
      );
    } else if (decision === 'rejected') {
      await conn.query(
        `UPDATE carer_profiles
         SET verification_status = 'rejected', is_online = 0, live_lat = NULL, live_lng = NULL,
             rejection_reason = :reason, rejected_at = UTC_TIMESTAMP(), reviewed_by = :adm
         WHERE user_id = :uid`,
        { reason: opts.reason ?? 'Documents incomplete', adm: adminUserId, uid: row.user_id },
      );
    } else {
      await conn.query(
        `UPDATE carer_profiles
         SET verification_status = 'suspended', is_online = 0, live_lat = NULL, live_lng = NULL,
             rejection_reason = :reason, reviewed_by = :adm
         WHERE user_id = :uid`,
        { reason: opts.reason ?? 'Suspended by admin', adm: adminUserId, uid: row.user_id },
      );
    }

    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: `CARER_${decision.toUpperCase()}`,
      entityType: 'carer',
      entityId: carerUuid,
      before,
      after: { verificationStatus: decision, reason: opts.reason ?? null, checklist: opts.checklist ?? null },
      note: opts.note || opts.reason,
      ip: opts.ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  invalidatePublicCaregiverCache();
  emitToUsers([row.user_id], { type: 'kyc.updated', carerId: carerUuid, status: decision, note: opts.reason || opts.note }, true);
  return getAdminCarerDetail(carerUuid);
}

export async function getAdminCarerPhotoPath(carerUuid: string, kind: 'pending' | 'approved', size: 'full' | 'thumb'): Promise<string> {
  const c = await one<any>(
    `SELECT cp.photo_file_key, cp.photo_thumb_key, cp.pending_photo_file_key, cp.pending_photo_thumb_key
     FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!c) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');
  const key = kind === 'pending'
    ? (size === 'thumb' ? (c.pending_photo_thumb_key || c.pending_photo_file_key) : c.pending_photo_file_key)
    : (size === 'thumb' ? (c.photo_thumb_key || c.photo_file_key) : c.photo_file_key);
  if (!key) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Photo not found');
  return resolvePhotoPath(key);
}

export async function reviewCarerPhoto(
  carerUuid: string,
  adminUserId: number,
  decision: 'approved' | 'rejected',
  reason?: string,
  ip?: string,
) {
  if (decision === 'rejected' && (!reason || reason.trim().length < 3)) {
    throw new ApiError(400, 'REASON_REQUIRED', 'Please provide a rejection reason (at least 3 characters)');
  }
  const row = await one<any>(
    `SELECT cp.user_id, cp.photo_status, cp.photo_file_key, cp.photo_thumb_key,
            cp.pending_photo_file_key, cp.pending_photo_thumb_key
     FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');
  if (!row.pending_photo_file_key && !row.photo_file_key) {
    throw new ApiError(400, 'NO_PHOTO', 'Caregiver has not uploaded a photo');
  }

  const oldFileToDelete: string[] = [];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const before = { photoStatus: row.photo_status, hasApprovedPhoto: Boolean(row.photo_file_key), hasPendingPhoto: Boolean(row.pending_photo_file_key) };

    if (decision === 'approved') {
      const nextFile = row.pending_photo_file_key || row.photo_file_key;
      const nextThumb = row.pending_photo_thumb_key || row.photo_thumb_key;
      if (row.pending_photo_file_key && row.photo_file_key && row.photo_file_key !== row.pending_photo_file_key) {
        oldFileToDelete.push(row.photo_file_key);
        if (row.photo_thumb_key) oldFileToDelete.push(row.photo_thumb_key);
      }
      await conn.query(
        `UPDATE carer_profiles
         SET photo_file_key = :fk, photo_thumb_key = :tk,
             pending_photo_file_key = NULL, pending_photo_thumb_key = NULL,
             photo_status = 'approved', photo_reject_reason = NULL
         WHERE user_id = :uid`,
        { fk: nextFile, tk: nextThumb, uid: row.user_id },
      );
    } else {
      if (row.pending_photo_file_key) oldFileToDelete.push(row.pending_photo_file_key);
      if (row.pending_photo_thumb_key) oldFileToDelete.push(row.pending_photo_thumb_key);
      const nextStatus = row.photo_file_key ? 'approved' : 'rejected';
      await conn.query(
        `UPDATE carer_profiles
         SET pending_photo_file_key = NULL, pending_photo_thumb_key = NULL,
             photo_status = :st, photo_reject_reason = :reason
         WHERE user_id = :uid`,
        { st: nextStatus, reason: reason!.trim(), uid: row.user_id },
      );
    }

    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: decision === 'approved' ? 'CARER_PHOTO_APPROVED' : 'CARER_PHOTO_REJECTED',
      entityType: 'carer',
      entityId: carerUuid,
      before,
      after: { decision, reason: reason?.trim() ?? null },
      note: reason?.trim(),
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  for (const k of oldFileToDelete) deletePhotoFile(k);
  invalidatePublicCaregiverCache();
  emitToUsers([row.user_id], { type: 'kyc.updated', carerId: carerUuid, status: decision, note: reason ? `Photo: ${reason}` : `Photo ${decision}` }, true);
  return getAdminCarerDetail(carerUuid);
}

export async function reviewCarerBio(
  carerUuid: string,
  adminUserId: number,
  decision: 'approved' | 'rejected',
  reason?: string,
  ip?: string,
) {
  if (decision === 'rejected' && (!reason || reason.trim().length < 3)) {
    throw new ApiError(400, 'REASON_REQUIRED', 'Please provide a rejection reason (at least 3 characters)');
  }
  const row = await one<any>(
    `SELECT cp.user_id, cp.headline, cp.pending_headline, cp.bio, cp.pending_bio, cp.bio_status
     FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const before = { headline: row.headline, pendingHeadline: row.pending_headline, bio: row.bio, pendingBio: row.pending_bio, bioStatus: row.bio_status };

    if (decision === 'approved') {
      const nextHeadline = row.pending_headline !== null ? row.pending_headline : row.headline;
      const nextBio = row.pending_bio !== null ? row.pending_bio : row.bio;
      await conn.query(
        `UPDATE carer_profiles
         SET headline = :hl, bio = :bio,
             pending_headline = NULL, pending_bio = NULL,
             bio_status = 'approved', bio_reject_reason = NULL
         WHERE user_id = :uid`,
        { hl: nextHeadline, bio: nextBio, uid: row.user_id },
      );
    } else {
      // If carer already has a live approved bio, keep it live and discard pending edits while storing reject reason.
      const hadPendingEdit = row.pending_headline !== null || row.pending_bio !== null;
      const nextStatus = hadPendingEdit && row.bio ? 'approved' : 'rejected';
      await conn.query(
        `UPDATE carer_profiles
         SET pending_headline = NULL, pending_bio = NULL,
             bio_status = :st, bio_reject_reason = :reason
         WHERE user_id = :uid`,
        { st: nextStatus, reason: reason!.trim(), uid: row.user_id },
      );
    }

    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: decision === 'approved' ? 'CARER_BIO_APPROVED' : 'CARER_BIO_REJECTED',
      entityType: 'carer',
      entityId: carerUuid,
      before,
      after: { decision, reason: reason?.trim() ?? null },
      note: reason?.trim(),
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  invalidatePublicCaregiverCache();
  emitToUsers([row.user_id], { type: 'kyc.updated', carerId: carerUuid, status: decision, note: reason ? `Bio: ${reason}` : `Bio ${decision}` }, true);
  return getAdminCarerDetail(carerUuid);
}

export async function reviewCarerQualification(
  carerUuid: string,
  qualId: number,
  adminUserId: number,
  decision: 'approved' | 'rejected',
  reason?: string,
  ip?: string,
) {
  if (decision === 'rejected' && (!reason || reason.trim().length < 3)) {
    throw new ApiError(400, 'REASON_REQUIRED', 'Please provide a rejection reason (at least 3 characters)');
  }
  const row = await one<any>(
    `SELECT q.id, q.carer_id, q.name, q.verified, u.uuid
     FROM carer_qualifications q JOIN users u ON u.id = q.carer_id
     WHERE q.id = :qid AND u.uuid = :u`,
    { qid: qualId, u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'QUALIFICATION_NOT_FOUND', 'Qualification not found');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE carer_qualifications
       SET verified = :v, verified_at = UTC_TIMESTAMP(), reject_reason = :reason
       WHERE id = :qid`,
      { v: decision === 'approved' ? 1 : 0, reason: decision === 'rejected' ? reason!.trim() : null, qid: qualId },
    );
    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: decision === 'approved' ? 'CARER_QUALIFICATION_APPROVED' : 'CARER_QUALIFICATION_REJECTED',
      entityType: 'carer_qualification',
      entityId: String(qualId),
      before: { name: row.name, verified: Boolean(row.verified) },
      after: { verified: decision === 'approved', reason: reason?.trim() ?? null },
      note: reason?.trim(),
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

export async function updateCarerBadges(
  carerUuid: string,
  adminUserId: number,
  badges: string[],
  note?: string,
  ip?: string,
) {
  const row = await one<any>(
    `SELECT cp.user_id, cp.verified_badges_json FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :u`,
    { u: carerUuid },
  );
  if (!row) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');
  const uniqueBadges = Array.from(new Set(badges));
  const checklist = Object.fromEntries(uniqueBadges.map((b) => [b, true]));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE carer_profiles SET verified_badges_json = :badges, verification_checklist = :chk WHERE user_id = :uid`,
      { badges: JSON.stringify(uniqueBadges), chk: JSON.stringify(checklist), uid: row.user_id },
    );
    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: 'CARER_BADGES_UPDATED',
      entityType: 'carer',
      entityId: carerUuid,
      before: { badges: parseJsonSafe<string[]>(row.verified_badges_json, []) },
      after: { badges: uniqueBadges },
      note,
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

export async function listAdminBookings(status?: string, limit = 50, q?: string) {
  const like = q?.trim() ? `%${q.trim()}%` : null;
  const rows = await query<any>(
    `SELECT b.uuid, b.status, b.booking_mode, b.start_at, b.end_at, b.duration_min, b.is_emergency,
            b.total_paise, b.commission_paise, b.carer_earning_paise, b.payment_mode, b.payment_status,
            b.notes, b.checkin_otp, b.booked_for, b.recipient_name, b.recipient_relation, b.recipient_phone, b.created_at,
            s.name_en AS service_name, cu.full_name AS customer_name, cu.phone AS customer_phone,
            ca.full_name AS carer_name, ca.phone AS carer_phone, ca.uuid AS carer_uuid,
            COALESCE(b.visit_area, a.area) AS area, COALESCE(b.visit_line1, a.line1) AS line1
     FROM bookings b
     JOIN services s ON s.id = b.service_id
     JOIN users cu ON cu.id = b.customer_user_id
     LEFT JOIN users ca ON ca.id = b.carer_id
     LEFT JOIN addresses a ON a.id = b.address_id
     WHERE (:status IS NULL OR b.status = :status)
       AND (:like IS NULL OR b.uuid LIKE :like OR s.name_en LIKE :like OR cu.full_name LIKE :like OR cu.phone LIKE :like OR ca.full_name LIKE :like OR COALESCE(b.visit_area, a.area) LIKE :like OR b.recipient_name LIKE :like)
     ORDER BY b.created_at DESC
     LIMIT :limit`,
    { status: status ?? null, like, limit: Math.min(limit, 100) },
  );
  return rows.map((r) => ({
    id: r.uuid,
    status: r.status,
    mode: r.booking_mode,
    startAt: r.start_at,
    endAt: r.end_at,
    durationMin: r.duration_min,
    isEmergency: !!r.is_emergency,
    totalPaise: Number(r.total_paise),
    commissionPaise: Number(r.commission_paise),
    carerEarningPaise: Number(r.carer_earning_paise),
    paymentMode: r.payment_mode,
    paymentStatus: r.payment_status,
    notes: r.notes,
    checkinOtp: r.checkin_otp,
    bookedFor: r.booked_for ?? 'self',
    recipientName: r.recipient_name,
    recipientRelation: r.recipient_relation,
    recipientPhone: r.recipient_phone,
    serviceName: r.service_name,
    customerName: r.customer_name || r.customer_phone,
    customerPhone: r.customer_phone,
    carerName: r.carer_name,
    carerPhone: r.carer_phone,
    carerId: r.carer_uuid,
    area: r.area,
    line1: r.line1,
    createdAt: r.created_at,
  }));
}

export async function getNearestCarersForBooking(bookingUuid: string, includeAll = false) {
  const b = await one<any>(
    `SELECT b.*, COALESCE(b.visit_lat, a.lat) AS lat, COALESCE(b.visit_lng, a.lng) AS lng FROM bookings b LEFT JOIN addresses a ON a.id = b.address_id WHERE b.uuid = :u`,
    { u: bookingUuid },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const candidates = await findNearestCandidates({
    lat: b.lat, lng: b.lng, serviceId: b.service_id,
    startAt: new Date(b.start_at), endAt: new Date(b.end_at),
    isEmergency: !!b.is_emergency,
  });
  const eligibleIds = new Set(candidates.map((c) => c.uuid));
  const eligible = candidates.map((c) => ({
    carerId: c.uuid,
    name: shortName(c.fullName),
    fullName: c.fullName,
    rating: c.ratingAvg,
    distanceKm: Math.round(c.distanceKm * 10) / 10,
    ratePaise: c.hourlyRatePaise,
    eligible: true,
  }));

  if (!includeAll) return eligible;

  const allRows = await query<any>(
    `SELECT u.uuid, u.full_name, cp.rating_avg,
            COALESCE(cs.hourly_rate_paise, (SELECT min_rate_paise FROM services WHERE id = :sid)) AS rate_paise,
            (cs.service_id IS NOT NULL) AS offers_service,
            ST_Distance_Sphere(POINT(cp.home_lng, cp.home_lat), POINT(:lng, :lat)) / 1000 AS distance_km
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     LEFT JOIN carer_services cs ON cs.carer_id = cp.user_id AND cs.service_id = :sid
     WHERE cp.verification_status = 'approved'
     ORDER BY distance_km ASC
     LIMIT 50`,
    { sid: b.service_id, lat: b.lat, lng: b.lng },
  );

  const extra = allRows
    .filter((r) => !eligibleIds.has(r.uuid))
    .map((r) => ({
      carerId: r.uuid,
      name: shortName(r.full_name),
      fullName: r.full_name,
      rating: Number(r.rating_avg),
      distanceKm: Math.round(Number(r.distance_km) * 10) / 10,
      ratePaise: Number(r.rate_paise),
      eligible: false,
      offersService: !!r.offers_service,
    }));

  return [...eligible, ...extra];
}

/** Manual assignment or reassignment by admin (supports force override for emergencies). */
export async function adminAssignBooking(bookingUuid: string, carerUuid: string, adminUserId: number, note?: string, ip?: string, force = false) {
  const bookingRow = await one<any>('SELECT id, customer_user_id, carer_id FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!bookingRow) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const carerUser = await one<any>('SELECT id FROM users WHERE uuid = :u', { u: carerUuid });
  if (!carerUser) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');

  let cancelledOfferCarers: number[] = [];
  const prevCarerId = bookingRow.carer_id ? Number(bookingRow.carer_id) : null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 1. Lock carer_profiles first (same global lock order as acceptOffer).
    const [cpRows] = (await conn.query('SELECT * FROM carer_profiles WHERE user_id = :cid FOR UPDATE', { cid: carerUser.id })) as any;
    const cp = cpRows[0];
    if (!cp || cp.verification_status !== 'approved') throw new ApiError(400, 'NOT_VERIFIED', 'Caregiver must be approved before assignment');

    // 2. Lock booking row.
    const [bRows] = (await conn.query('SELECT * FROM bookings WHERE id = :bid FOR UPDATE', { bid: bookingRow.id })) as any;
    const b = bRows[0];
    if (!['requested', 'expired', 'accepted', 'on_the_way'].includes(b.status)) {
      throw new ApiError(409, 'INVALID_STATUS', `Cannot assign booking in status ${b.status}`);
    }

    const [svcRow] = (await conn.query(
      'SELECT hourly_rate_paise FROM carer_services WHERE carer_id = :cid AND service_id = :sid',
      { cid: carerUser.id, sid: b.service_id },
    )) as any;
    if (!svcRow[0] && !force) throw new ApiError(400, 'SERVICE_NOT_OFFERED', 'This caregiver does not offer the requested service');

    let hourlyRate = svcRow[0] ? Number(svcRow[0].hourly_rate_paise) : Number(b.hourly_rate_paise);
    if (!hourlyRate) {
      const [sDef] = (await conn.query('SELECT min_rate_paise FROM services WHERE id = :sid', { sid: b.service_id })) as any;
      hourlyRate = Number(sDef[0]?.min_rate_paise ?? 30000);
    }

    // 3. Double-booking check (30-min travel buffer) unless force=true.
    if (!force) {
      const bufMs = TRAVEL_BUFFER_MIN * 60000;
      const startBuf = new Date(new Date(b.start_at).getTime() - bufMs);
      const endBuf = new Date(new Date(b.end_at).getTime() + bufMs);
      const [clashes] = (await conn.query(
        `SELECT id FROM bookings
         WHERE carer_id = :cid AND id <> :bid AND status IN ('accepted','on_the_way','in_progress')
           AND start_at < :endBuf AND end_at > :startBuf FOR UPDATE`,
        { cid: carerUser.id, bid: b.id, startBuf, endBuf },
      )) as any;
      if (clashes.length > 0) throw new ApiError(409, 'SLOT_TAKEN', 'Selected caregiver already has an overlapping booking');
    }

    const price = calculateBookingPrice({
      hourlyRatePaise: hourlyRate,
      durationMin: b.duration_min,
      isEmergency: !!b.is_emergency,
    });
    const checkinOtp = b.checkin_otp || String(randomInt(1000, 10000));
    const payStatus = b.payment_mode === 'cash' ? 'cash_due' : 'test_paid';

    await conn.query(
      `UPDATE bookings
       SET carer_id = :cid, status = 'accepted',
           hourly_rate_paise = :rate, service_paise = :svc, surge_paise = :surge,
           total_paise = :total, commission_paise = :comm, carer_earning_paise = :earn,
           payment_status = :payStatus, checkin_otp = :otp, accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP())
       WHERE id = :bid`,
      {
        cid: carerUser.id, rate: price.hourlyRatePaise, svc: price.servicePaise, surge: price.surgePaise,
        total: price.totalPaise, comm: price.commissionPaise, earn: price.carerEarningPaise,
        payStatus, otp: checkinOtp, bid: b.id,
      },
    );
    const [pendingOffers] = (await conn.query("SELECT carer_id FROM booking_offers WHERE booking_id = :bid AND status = 'pending'", { bid: b.id })) as any;
    cancelledOfferCarers = pendingOffers.map((o: any) => Number(o.carer_id));
    await conn.query("UPDATE booking_offers SET status = 'cancelled' WHERE booking_id = :bid AND status = 'pending'", { bid: b.id });
    await conn.query(
      `INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_user_id, actor_role, note)
       VALUES (:bid, :from, 'accepted', :adm, 'ADMIN', :note)`,
      { bid: b.id, from: b.status, adm: adminUserId, note: note || (prevCarerId ? 'Reassigned by admin' : 'Manually assigned by admin') },
    );
    await writeAudit(conn, {
      actorUserId: adminUserId,
      action: prevCarerId ? 'BOOKING_REASSIGNED' : 'BOOKING_ASSIGNED',
      entityType: 'booking',
      entityId: bookingUuid,
      before: { status: b.status, carerId: prevCarerId },
      after: { status: 'accepted', carerId: carerUuid, force },
      note: note || (prevCarerId ? 'Manual reassignment' : 'Manual assignment'),
      ip,
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([bookingRow.customer_user_id, carerUser.id, prevCarerId], {
    type: 'booking.updated', bookingId: bookingUuid, status: 'accepted',
    note: prevCarerId ? 'Admin reassigned a verified caregiver to your booking' : 'Caregiver assigned to your booking',
  });
  if (cancelledOfferCarers.length > 0) {
    emitToUsers(cancelledOfferCarers, { type: 'offer.updated', bookingId: bookingUuid, status: 'cancelled' }, false);
  }
  await postSystemMessage(bookingRow.id, bookingUuid, prevCarerId
    ? 'Admin assigned a new caregiver ✅ Live chat is open with your new caregiver.'
    : 'A caregiver was assigned to this booking ✅ Live chat is now open.').catch(() => {});

  return getBookingDetailById(bookingRow.id, { id: adminUserId, uuid: '', roles: ['ADMIN'] });
}

export async function listAuditLogs(limit = 100, entityType?: string, q?: string) {
  const like = q?.trim() ? `%${q.trim()}%` : null;
  const rows = await query<any>(
    `SELECT al.id, al.action, al.entity_type, al.entity_id, al.before_json, al.after_json, al.note, al.ip, al.created_at,
            u.full_name AS actor_name, u.email AS actor_email
     FROM audit_logs al JOIN users u ON u.id = al.actor_user_id
     WHERE (:etype IS NULL OR al.entity_type = :etype)
       AND (:like IS NULL OR al.action LIKE :like OR al.entity_id LIKE :like OR al.note LIKE :like OR u.full_name LIKE :like)
     ORDER BY al.id DESC LIMIT :limit`,
    { etype: entityType ?? null, like, limit: Math.min(limit, 200) },
  );
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    before: r.before_json,
    after: r.after_json,
    note: r.note,
    ip: r.ip,
    actor: r.actor_name || r.actor_email || 'Admin',
    createdAt: r.created_at,
  }));
}
