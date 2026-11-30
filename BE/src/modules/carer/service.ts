import { randomUUID } from 'crypto';
import { exec, one, pool, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { isValidLatLng } from '../../common/geo';
import { deleteDocumentFile, saveCarerDocumentFile } from '../../common/uploads';
import { emitToUsers } from '../../realtime/hub';
import { assertSafePublicText, CARER_LIMITS, computeCarerCompleteness } from './safety';
import { deletePhotoFile, processAndSaveCarerPhoto } from './photo';
import { generateUniqueCaregiverSlug } from './slug';
import { invalidatePublicCaregiverCache } from '../public/service';

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try { return JSON.parse(val) as T; } catch { return fallback; }
  }
  return val as T;
}

export async function listActiveSkills() {
  const rows = await query<any>('SELECT id, code, name_en, name_hi, name_gu FROM skills WHERE is_active = 1 ORDER BY id ASC');
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    name: { en: r.name_en, hi: r.name_hi, gu: r.name_gu },
  }));
}

export async function getOwnCarerProfile(userId: number) {
  const u = await one<any>('SELECT uuid, phone, email, full_name, gender, language, created_at FROM users WHERE id = :u', { u: userId });
  const p = await one<any>(
    `SELECT cp.slug, cp.public_views_count,
            cp.bio, cp.headline, cp.pending_headline, cp.pending_bio, cp.bio_status, cp.bio_reject_reason,
            cp.photo_file_key, cp.photo_thumb_key, cp.pending_photo_file_key, cp.pending_photo_thumb_key,
            cp.photo_status, cp.photo_reject_reason,
            cp.experience_years, cp.home_lat, cp.home_lng, cp.service_radius_km, cp.service_area_name,
            cp.is_online, cp.last_location_at, cp.verification_status, cp.verified_at, cp.verified_badges_json,
            cp.onboarding_step, cp.dob, cp.references_json, cp.emergency_contact_json,
            cp.rejection_reason, cp.submitted_at, cp.level, cp.rating_avg, cp.rating_count, cp.jobs_completed
     FROM carer_profiles cp WHERE cp.user_id = :u`,
    { u: userId },
  );
  if (!p) return null;

  if (!p.slug) {
    const generated = await generateUniqueCaregiverSlug(u?.full_name);
    await exec('UPDATE carer_profiles SET slug = :slug WHERE user_id = :u AND slug IS NULL', { slug: generated, u: userId });
    p.slug = generated;
  }

  const [langs, services, availability, timeOff, documents, skills, pastRoles, qualifications] = await Promise.all([
    query<{ language_code: string }>('SELECT language_code FROM carer_languages WHERE carer_id = :u', { u: userId }),
    query<any>(
      `SELECT s.id, s.code, s.name_en, s.name_hi, s.name_gu, s.min_rate_paise, s.max_rate_paise, cs.hourly_rate_paise
       FROM carer_services cs JOIN services s ON s.id = cs.service_id WHERE cs.carer_id = :u ORDER BY s.id`,
      { u: userId },
    ),
    query<any>(
      'SELECT id, weekday, start_time, end_time FROM availability_slots WHERE carer_id = :u ORDER BY weekday, start_time',
      { u: userId },
    ),
    query<any>(
      'SELECT id, start_at, end_at, reason FROM carer_time_off WHERE carer_id = :u AND end_at > UTC_TIMESTAMP() ORDER BY start_at ASC',
      { u: userId },
    ),
    query<any>(
      `SELECT id, uuid, doc_type, id_last4, original_name, mime_type, size_bytes, status, reject_reason, uploaded_at, reviewed_at
       FROM carer_documents WHERE carer_id = :u ORDER BY uploaded_at DESC`,
      { u: userId },
    ),
    query<any>(
      `SELECT s.id, s.code, s.name_en, s.name_hi, s.name_gu
       FROM carer_skills cs JOIN skills s ON s.id = cs.skill_id
       WHERE cs.carer_id = :u ORDER BY s.id`,
      { u: userId },
    ),
    query<any>(
      'SELECT id, title, place_type, years FROM carer_past_roles WHERE carer_id = :u ORDER BY id ASC',
      { u: userId },
    ),
    query<any>(
      `SELECT q.uuid, q.name, q.institute, q.year, q.verified, q.verified_at, q.reject_reason, d.uuid AS doc_uuid
       FROM carer_qualifications q
       LEFT JOIN carer_documents d ON d.id = q.document_id
       WHERE q.carer_id = :u ORDER BY q.year DESC, q.id ASC`,
      { u: userId },
    ),
  ]);

  const mappedDocs = documents.map((d) => ({
    id: d.uuid,
    docType: d.doc_type,
    idLast4: d.id_last4,
    originalName: d.original_name,
    mimeType: d.mime_type,
    sizeBytes: d.size_bytes,
    status: d.status,
    rejectReason: d.reject_reason,
    uploadedAt: d.uploaded_at,
    reviewedAt: d.reviewed_at,
  }));

  const kycSummary = {
    total: mappedDocs.length,
    approved: mappedDocs.filter((d) => d.status === 'approved').length,
    pending: mappedDocs.filter((d) => d.status === 'pending').length,
    rejected: mappedDocs.filter((d) => d.status === 'rejected').length,
    hasValidGovtId: mappedDocs.some((d) => (d.docType === 'aadhaar' || d.docType === 'pan') && d.status !== 'rejected'),
    hasValidCertificate: mappedDocs.some((d) => d.docType === 'certificate' && d.status !== 'rejected'),
  };

  const hasPhoto = Boolean((p.photo_file_key || p.pending_photo_file_key) && p.photo_status !== 'rejected');
  const activeBioText = p.pending_bio || p.bio || '';
  const completeness = computeCarerCompleteness({
    hasPhoto,
    hasBio: activeBioText.trim().length >= 10 && p.bio_status !== 'rejected',
    skillsCount: skills.length,
    experienceYears: Number(p.experience_years ?? 0),
    pastRolesCount: pastRoles.length,
    qualificationsCount: qualifications.length + (kycSummary.hasValidCertificate ? 1 : 0),
    languagesCount: langs.length,
    servicesCount: services.length,
  });

  return {
    slug: p.slug ?? null,
    publicViewsCount: Number(p.public_views_count ?? 0),
    fullName: u?.full_name ?? null,
    phone: u?.phone ?? null,
    email: u?.email ?? null,
    gender: u?.gender ?? null,
    memberSince: u?.created_at ?? null,
    headline: p.headline ?? null,
    pendingHeadline: p.pending_headline ?? null,
    bio: p.bio,
    pendingBio: p.pending_bio ?? null,
    bioStatus: p.bio_status,
    bioRejectReason: p.bio_reject_reason ?? null,
    photoStatus: p.photo_status,
    photoRejectReason: p.photo_reject_reason ?? null,
    hasPhoto: Boolean(p.photo_file_key),
    hasPendingPhoto: Boolean(p.pending_photo_file_key),
    experienceYears: p.experience_years,
    homeLat: p.home_lat,
    homeLng: p.home_lng,
    serviceRadiusKm: Number(p.service_radius_km),
    serviceAreaName: p.service_area_name ?? null,
    isOnline: !!p.is_online,
    lastLocationAt: p.last_location_at,
    verificationStatus: p.verification_status,
    verifiedAt: p.verified_at,
    verifiedBadges: parseJsonSafe<string[]>(p.verified_badges_json, []),
    onboardingStep: Number(p.onboarding_step ?? 1),
    dob: p.dob ? String(p.dob).slice(0, 10) : null,
    references: parseJsonSafe<Array<{ name: string; relation: string; phone: string }>>(p.references_json, []),
    emergencyContact: parseJsonSafe<{ name: string; relation: string; phone: string } | null>(p.emergency_contact_json, null),
    rejectionReason: p.rejection_reason,
    submittedAt: p.submitted_at,
    level: p.level,
    rating: Number(p.rating_avg),
    reviewCount: p.rating_count,
    jobsCompleted: p.jobs_completed,
    languages: langs.map((l) => l.language_code),
    skills: skills.map((s) => ({ id: Number(s.id), code: s.code, name: { en: s.name_en, hi: s.name_hi, gu: s.name_gu } })),
    pastRoles: pastRoles.map((r) => ({ id: Number(r.id), title: r.title, placeType: r.place_type, years: Number(r.years) })),
    qualifications: qualifications.map((q) => ({
      id: q.uuid,
      name: q.name,
      institute: q.institute,
      year: Number(q.year),
      documentId: q.doc_uuid ?? null,
      verified: !!q.verified,
      verifiedAt: q.verified_at ?? null,
      rejectReason: q.reject_reason ?? null,
    })),
    services: services.map((s: any) => ({
      id: s.id,
      code: s.code,
      name: { en: s.name_en, hi: s.name_hi, gu: s.name_gu },
      ratePaise: Number(s.hourly_rate_paise),
      minRatePaise: Number(s.min_rate_paise),
      maxRatePaise: Number(s.max_rate_paise),
    })),
    availability: availability.map((a) => ({
      id: a.id,
      weekday: a.weekday,
      startTime: String(a.start_time).slice(0, 5),
      endTime: String(a.end_time).slice(0, 5),
    })),
    timeOff: timeOff.map((t) => ({ id: t.id, startAt: t.start_at, endAt: t.end_at, reason: t.reason })),
    documents: mappedDocs,
    kycSummary,
    completeness,
  };
}

export interface UpsertCarerProfileInput {
  fullName: string;
  gender: 'male' | 'female' | 'other';
  headline?: string;
  bio: string;
  experienceYears: number;
  homeLat: number;
  homeLng: number;
  serviceRadiusKm: number;
  serviceAreaName?: string;
  languages: string[];
  skillIds?: number[];
  pastRoles?: Array<{ title: string; placeType: 'hospital' | 'clinic' | 'home_care' | 'nursing_home' | 'ngo' | 'other'; years: number }>;
  qualifications?: Array<{ name: string; institute: string; year: number; documentId?: string | null }>;
  dob?: string | null;
  references?: Array<{ name: string; relation: string; phone: string }>;
  emergencyContact?: { name: string; relation: string; phone: string } | null;
  onboardingStep?: number;
}

export async function upsertCarerProfile(userId: number, input: UpsertCarerProfileInput) {
  if (!isValidLatLng(input.homeLat, input.homeLng)) throw new ApiError(400, 'LOCATION_INVALID', 'Home location is not valid');

  // Enforce strict limits with clear error codes
  if (input.headline && input.headline.length > CARER_LIMITS.HEADLINE_MAX) {
    throw new ApiError(400, 'HEADLINE_TOO_LONG', `Headline must be ${CARER_LIMITS.HEADLINE_MAX} characters or fewer`);
  }
  if (input.bio.length > CARER_LIMITS.BIO_MAX) {
    throw new ApiError(400, 'BIO_TOO_LONG', `Bio must be ${CARER_LIMITS.BIO_MAX} characters or fewer`);
  }
  if (input.experienceYears < CARER_LIMITS.EXPERIENCE_MIN || input.experienceYears > CARER_LIMITS.EXPERIENCE_MAX) {
    throw new ApiError(400, 'EXPERIENCE_OUT_OF_RANGE', `Experience must be between ${CARER_LIMITS.EXPERIENCE_MIN} and ${CARER_LIMITS.EXPERIENCE_MAX} years`);
  }
  if (input.languages.length > CARER_LIMITS.LANGUAGES_MAX) {
    throw new ApiError(400, 'TOO_MANY_LANGUAGES', `Select at most ${CARER_LIMITS.LANGUAGES_MAX} languages`);
  }
  if (input.skillIds && input.skillIds.length > CARER_LIMITS.SKILLS_MAX) {
    throw new ApiError(400, 'TOO_MANY_SKILLS', `Select at most ${CARER_LIMITS.SKILLS_MAX} skills`);
  }
  if (input.pastRoles && input.pastRoles.length > CARER_LIMITS.PAST_ROLES_MAX) {
    throw new ApiError(400, 'TOO_MANY_PAST_ROLES', `Add at most ${CARER_LIMITS.PAST_ROLES_MAX} past roles`);
  }
  if (input.qualifications && input.qualifications.length > CARER_LIMITS.QUALIFICATIONS_MAX) {
    throw new ApiError(400, 'TOO_MANY_QUALIFICATIONS', `Add at most ${CARER_LIMITS.QUALIFICATIONS_MAX} qualifications`);
  }
  if (input.references && input.references.length > CARER_LIMITS.REFERENCES_MAX) {
    throw new ApiError(400, 'TOO_MANY_REFERENCES', `Add at most ${CARER_LIMITS.REFERENCES_MAX} references`);
  }

  // Content safety: block phone numbers, emails, URLs, UPI/direct pay, profanity in public text
  assertSafePublicText(input.headline, 'headline');
  assertSafePublicText(input.bio, 'bio');
  for (const r of input.pastRoles ?? []) {
    assertSafePublicText(r.title, 'past role title');
  }
  for (const q of input.qualifications ?? []) {
    assertSafePublicText(q.name, 'qualification name');
    assertSafePublicText(q.institute, 'institute name');
  }

  const existing = await one<any>(
    'SELECT verification_status, bio, headline FROM carer_profiles WHERE user_id = :u',
    { u: userId },
  );
  const isAlreadyApproved = existing?.verification_status === 'approved';
  const bioChanged = isAlreadyApproved && (input.bio !== (existing.bio ?? '') || (input.headline ?? null) !== (existing.headline ?? null));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('UPDATE users SET full_name = :name, gender = :gender WHERE id = :u', {
      name: input.fullName, gender: input.gender, u: userId,
    });

    if (!existing) {
      const slug = await generateUniqueCaregiverSlug(input.fullName);
      await conn.query(
        `INSERT INTO carer_profiles
           (user_id, slug, headline, bio, bio_status, experience_years, home_lat, home_lng, service_radius_km,
            service_area_name, onboarding_step, dob, references_json, emergency_contact_json, verification_status)
         VALUES
           (:u, :slug, :headline, :bio, 'approved', :exp, :lat, :lng, :radius,
            :areaName, :step, :dob, :refs, :emerg, 'draft')`,
        {
          u: userId,
          slug,
          headline: input.headline ?? null,
          bio: input.bio,
          exp: input.experienceYears,
          lat: input.homeLat,
          lng: input.homeLng,
          radius: input.serviceRadiusKm,
          areaName: input.serviceAreaName ?? null,
          step: input.onboardingStep ?? 1,
          dob: input.dob ?? null,
          refs: input.references ? JSON.stringify(input.references) : null,
          emerg: input.emergencyContact ? JSON.stringify(input.emergencyContact) : null,
        },
      );
    } else {
      // Profile data (headline, bio, skills, roles) goes live immediately without separate admin approval;
      // only KYC verification requires admin approval.
      await conn.query(
        `UPDATE carer_profiles
         SET headline = COALESCE(:headline, headline),
             bio = :bio,
             pending_headline = NULL,
             pending_bio = NULL,
             bio_status = 'approved',
             bio_reject_reason = NULL,
             experience_years = :exp,
             home_lat = :lat,
             home_lng = :lng,
             service_radius_km = :radius,
             service_area_name = COALESCE(:areaName, service_area_name),
             onboarding_step = COALESCE(:step, onboarding_step),
             dob = COALESCE(:dob, dob),
             references_json = COALESCE(:refs, references_json),
             emergency_contact_json = COALESCE(:emerg, emergency_contact_json)
         WHERE user_id = :u`,
        {
          u: userId,
          headline: input.headline ?? null,
          bio: input.bio,
          exp: input.experienceYears,
          lat: input.homeLat,
          lng: input.homeLng,
          radius: input.serviceRadiusKm,
          areaName: input.serviceAreaName ?? null,
          step: input.onboardingStep ?? null,
          dob: input.dob ?? null,
          refs: input.references ? JSON.stringify(input.references) : null,
          emerg: input.emergencyContact ? JSON.stringify(input.emergencyContact) : null,
        },
      );
    }

    await conn.query('DELETE FROM carer_languages WHERE carer_id = :u', { u: userId });
    for (const lang of Array.from(new Set(input.languages)).slice(0, CARER_LIMITS.LANGUAGES_MAX)) {
      await conn.query('INSERT INTO carer_languages (carer_id, language_code) VALUES (:u, :l)', { u: userId, l: lang });
    }

    if (input.skillIds !== undefined) {
      await conn.query('DELETE FROM carer_skills WHERE carer_id = :u', { u: userId });
      for (const sid of Array.from(new Set(input.skillIds)).slice(0, CARER_LIMITS.SKILLS_MAX)) {
        await conn.query('INSERT IGNORE INTO carer_skills (carer_id, skill_id) VALUES (:u, :sid)', { u: userId, sid });
      }
    }

    if (input.pastRoles !== undefined) {
      await conn.query('DELETE FROM carer_past_roles WHERE carer_id = :u', { u: userId });
      for (const r of input.pastRoles.slice(0, CARER_LIMITS.PAST_ROLES_MAX)) {
        await conn.query(
          'INSERT INTO carer_past_roles (carer_id, title, place_type, years) VALUES (:u, :title, :pt, :yrs)',
          { u: userId, title: r.title.slice(0, 60), pt: r.placeType, yrs: r.years },
        );
      }
    }

    if (input.qualifications !== undefined) {
      await conn.query('DELETE FROM carer_qualifications WHERE carer_id = :u AND verified = 0', { u: userId });
      const [verifiedRows] = (await conn.query(
        'SELECT name, institute, year FROM carer_qualifications WHERE carer_id = :u AND verified = 1',
        { u: userId },
      )) as any;
      const verifiedSet = new Set<string>(verifiedRows.map((v: any) => `${v.name}|${v.institute}|${v.year}`));
      const remainingSlots = Math.max(0, CARER_LIMITS.QUALIFICATIONS_MAX - verifiedRows.length);

      let inserted = 0;
      for (const q of input.qualifications) {
        if (verifiedSet.has(`${q.name}|${q.institute}|${q.year}`)) continue;
        if (inserted >= remainingSlots) break;
        let docDbId: number | null = null;
        if (q.documentId) {
          const [dRows] = (await conn.query(
            'SELECT id FROM carer_documents WHERE uuid = :du AND carer_id = :u LIMIT 1',
            { du: q.documentId, u: userId },
          )) as any;
          if (dRows[0]) docDbId = Number(dRows[0].id);
        }
        await conn.query(
          `INSERT INTO carer_qualifications (uuid, carer_id, name, institute, year, document_id, verified)
           VALUES (:uuid, :u, :name, :inst, :yr, :docId, 0)`,
          { uuid: randomUUID(), u: userId, name: q.name.slice(0, 100), inst: q.institute.slice(0, 120), yr: q.year, docId: docDbId },
        );
        inserted++;
      }
    }

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  invalidatePublicCaregiverCache(existing?.slug);
  return getOwnCarerProfile(userId);
}

/** Upload a square carer profile photo (JPG/PNG, >=400x400, <=5MB, EXIF stripped, 800x800 + 200x200). Live immediately once KYC is approved. */
export async function uploadCarerPhoto(userId: number, file: Express.Multer.File) {
  let existing = await one<any>(
    'SELECT user_id, slug, photo_file_key, photo_thumb_key, pending_photo_file_key, pending_photo_thumb_key FROM carer_profiles WHERE user_id = :u',
    { u: userId },
  );
  if (!existing) {
    // Auto-create a draft profile so a brand-new Care Partner can upload their photo first on Step 1
    const u = await one<{ full_name: string | null }>('SELECT full_name FROM users WHERE id = :u', { u: userId });
    const slug = await generateUniqueCaregiverSlug(u?.full_name);
    await exec(
      `INSERT INTO carer_profiles (user_id, slug, home_lat, home_lng, service_radius_km, verification_status, onboarding_step)
       VALUES (:u, :slug, 22.3039, 70.8022, 10, 'draft', 1)`,
      { u: userId, slug },
    );
    existing = { user_id: userId, slug, photo_file_key: null, photo_thumb_key: null, pending_photo_file_key: null, pending_photo_thumb_key: null };
  }

  const { fileKey, thumbKey } = await processAndSaveCarerPhoto(userId, file);

  // Clean up any previous photo files (never delete shared seed file)
  for (const oldKey of [existing.photo_file_key, existing.photo_thumb_key, existing.pending_photo_file_key, existing.pending_photo_thumb_key]) {
    if (oldKey && !String(oldKey).startsWith('seed/')) deletePhotoFile(oldKey);
  }

  await exec(
    `UPDATE carer_profiles
     SET photo_file_key = :fk, photo_thumb_key = :tk,
         pending_photo_file_key = NULL, pending_photo_thumb_key = NULL,
         photo_status = 'approved', photo_reject_reason = NULL
     WHERE user_id = :u`,
    { fk: fileKey, tk: thumbKey, u: userId },
  );
  invalidatePublicCaregiverCache(existing.slug);
  return getOwnCarerProfile(userId);
}

export async function getOwnPhotoKey(userId: number, variant: 'full' | 'thumb' = 'full') {
  const row = await one<any>(
    'SELECT photo_file_key, photo_thumb_key, pending_photo_file_key, pending_photo_thumb_key FROM carer_profiles WHERE user_id = :u',
    { u: userId },
  );
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Photo not found');
  const key =
    variant === 'thumb'
      ? (row.pending_photo_thumb_key || row.photo_thumb_key)
      : (row.pending_photo_file_key || row.photo_file_key);
  if (!key) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'No photo uploaded yet');
  return key as string;
}

export async function updateCarerServices(userId: number, items: { serviceId: number; hourlyRatePaise: number }[]) {
  const existing = await one('SELECT user_id FROM carer_profiles WHERE user_id = :u', { u: userId });
  if (!existing) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Save your basic profile first');

  const svcRows = await query<any>('SELECT id, name_en, min_rate_paise, max_rate_paise FROM services WHERE is_active = 1');
  const byId = new Map<number, any>(svcRows.map((s) => [Number(s.id), s]));

  for (const it of items) {
    const svc = byId.get(it.serviceId);
    if (!svc) throw new ApiError(400, 'SERVICE_NOT_FOUND', `Service #${it.serviceId} is not available`);
    if (it.hourlyRatePaise < svc.min_rate_paise || it.hourlyRatePaise > svc.max_rate_paise) {
      throw new ApiError(
        400,
        'RATE_OUT_OF_RANGE',
        `${svc.name_en} rate must be between ₹${svc.min_rate_paise / 100} and ₹${svc.max_rate_paise / 100} per hour`,
      );
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM carer_services WHERE carer_id = :u', { u: userId });
    const seen = new Set<number>();
    for (const it of items) {
      if (seen.has(it.serviceId)) continue;
      seen.add(it.serviceId);
      await conn.query('INSERT INTO carer_services (carer_id, service_id, hourly_rate_paise) VALUES (:u, :s, :r)', {
        u: userId, s: it.serviceId, r: it.hourlyRatePaise,
      });
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return getOwnCarerProfile(userId);
}

export async function updateCarerAvailability(userId: number, slots: { weekday: number; startTime: string; endTime: string }[]) {
  const existing = await one('SELECT user_id FROM carer_profiles WHERE user_id = :u', { u: userId });
  if (!existing) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Save your basic profile first');

  const toSqlTime = (hhmm: string) => (hhmm.length === 5 ? `${hhmm}:00` : hhmm);
  for (const s of slots) {
    const st = toSqlTime(s.startTime);
    const en = toSqlTime(s.endTime);
    if (st >= en) throw new ApiError(400, 'INVALID_SLOT', `End time (${s.endTime}) must be after start time (${s.startTime})`);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM availability_slots WHERE carer_id = :u', { u: userId });
    for (const s of slots) {
      await conn.query(
        'INSERT INTO availability_slots (carer_id, weekday, start_time, end_time) VALUES (:u, :wd, :st, :en)',
        { u: userId, wd: s.weekday, st: toSqlTime(s.startTime), en: toSqlTime(s.endTime) },
      );
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return getOwnCarerProfile(userId);
}

export async function addCarerTimeOff(userId: number, startAt: Date, endAt: Date, reason?: string) {
  const existing = await one('SELECT user_id FROM carer_profiles WHERE user_id = :u', { u: userId });
  if (!existing) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Save your basic profile first');
  if (endAt <= startAt) throw new ApiError(400, 'INVALID_RANGE', 'End time must be after start time');
  const res = await exec(
    'INSERT INTO carer_time_off (carer_id, start_at, end_at, reason) VALUES (:u, :s, :e, :r)',
    { u: userId, s: startAt, e: endAt, r: reason ?? null },
  );
  return { id: res.insertId, startAt, endAt, reason: reason ?? null };
}

export async function deleteCarerTimeOff(userId: number, id: number) {
  const r = await exec('DELETE FROM carer_time_off WHERE id = :id AND carer_id = :u', { id, u: userId });
  if (r.affectedRows === 0) throw new ApiError(404, 'NOT_FOUND', 'Time-off entry not found');
  return { ok: true };
}

export async function uploadCarerDocument(
  userId: number,
  docType: 'aadhaar' | 'pan' | 'certificate' | 'police' | 'photo',
  file: Express.Multer.File,
  idLast4?: string,
) {
  const existing = await one('SELECT user_id FROM carer_profiles WHERE user_id = :u', { u: userId });
  if (!existing) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Save your basic profile first');

  // Lock rule: once a document of this type is uploaded (pending or approved), it cannot be changed until Admin rejects it.
  const locked = await one<any>(
    `SELECT uuid, status FROM carer_documents
     WHERE carer_id = :cid AND doc_type = :type AND status IN ('pending', 'approved')
     LIMIT 1`,
    { cid: userId, type: docType },
  );
  if (locked) {
    throw new ApiError(
      409,
      'DOC_LOCKED',
      locked.status === 'approved'
        ? 'This document is already verified and locked.'
        : 'This document is already uploaded and awaiting Admin review. You can only replace it if Admin rejects it.',
    );
  }

  // Privacy & legal compliance: NEVER accept a full 12-digit Aadhaar or full PAN number.
  let cleanLast4: string | null = null;
  if (idLast4 && idLast4.trim() !== '') {
    const trimmed = idLast4.trim().toUpperCase();
    if (docType === 'aadhaar' && !/^\d{4}$/.test(trimmed)) {
      throw new ApiError(400, 'AADHAAR_MASK_REQUIRED', 'Enter ONLY the last 4 digits of your Aadhaar number (never the full number)');
    }
    if (docType === 'pan' && !/^[A-Z0-9]{4}$/.test(trimmed)) {
      throw new ApiError(400, 'INVALID_ID_LAST4', 'Enter only the last 4 characters of your PAN');
    }
    if (trimmed.length > 4) {
      throw new ApiError(400, 'INVALID_ID_LAST4', 'Enter only the last 4 characters');
    }
    cleanLast4 = trimmed;
  }

  // Prevent two different caregivers from registering with the same PAN / Aadhaar ID
  if ((docType === 'aadhaar' || docType === 'pan') && cleanLast4) {
    const dupDoc = await one<{ carer_id: number }>(
      `SELECT carer_id FROM carer_documents
       WHERE doc_type = :type AND id_last4 = :last4 AND carer_id <> :cid AND status IN ('pending', 'approved')
       LIMIT 1`,
      { type: docType, last4: cleanLast4, cid: userId },
    );
    if (dupDoc) {
      throw new ApiError(
        409,
        'DUPLICATE_GOVT_ID',
        `This ${docType === 'pan' ? 'PAN' : 'Aadhaar'} number is already registered with another caregiver account.`,
      );
    }
  }

  const { fileKey } = saveCarerDocumentFile(userId, file);
  const uuid = randomUUID();
  await exec(
    `INSERT INTO carer_documents (uuid, carer_id, doc_type, id_last4, original_name, mime_type, size_bytes, file_key, status)
     VALUES (:uuid, :cid, :type, :last4, :orig, :mime, :size, :key, 'pending')`,
    {
      uuid, cid: userId, type: docType, last4: cleanLast4,
      orig: file.originalname.slice(0, 200), mime: file.mimetype, size: file.size, key: fileKey,
    },
  );
  emitToUsers([userId], { type: 'kyc.updated', docId: uuid, status: 'pending', note: `Uploaded ${docType} document` }, true);
  return {
    id: uuid, docType, idLast4: cleanLast4, originalName: file.originalname,
    mimeType: file.mimetype, sizeBytes: file.size, status: 'pending',
  };
}

export async function deleteCarerDocument(userId: number, docUuid: string) {
  const doc = await one<any>('SELECT * FROM carer_documents WHERE uuid = :u AND carer_id = :cid', { u: docUuid, cid: userId });
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found');
  if (doc.status === 'pending' || doc.status === 'approved') {
    throw new ApiError(
      409,
      'DOC_LOCKED',
      doc.status === 'approved'
        ? 'Verified documents cannot be deleted.'
        : 'Uploaded documents cannot be changed or deleted while awaiting Admin review.',
    );
  }
  await exec('DELETE FROM carer_documents WHERE id = :id', { id: doc.id });
  deleteDocumentFile(doc.file_key);
  emitToUsers([userId], { type: 'kyc.updated', docId: docUuid, note: 'Document removed' }, true);
  return { ok: true };
}

export async function getOwnDocumentFile(userId: number, docUuid: string) {
  const doc = await one<any>('SELECT * FROM carer_documents WHERE uuid = :u AND carer_id = :cid', { u: docUuid, cid: userId });
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found');
  return doc;
}

export async function submitForVerification(userId: number) {
  const profile = await getOwnCarerProfile(userId);
  if (!profile) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Complete your basic Care Partner profile first');
  if (profile.verificationStatus === 'approved') throw new ApiError(409, 'ALREADY_VERIFIED', 'Your profile is already approved');
  if (profile.verificationStatus === 'suspended') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Your account is suspended. Please contact support');

  const missing: string[] = [];
  if (!profile.fullName || profile.fullName.trim().length < 2) missing.push('full name');
  if (!profile.bio || profile.bio.trim().length < 10) missing.push('short bio (at least 10 characters)');
  if (profile.services.length === 0) missing.push('at least 1 service and hourly rate');
  if (profile.availability.length === 0) missing.push('weekly availability slots');
  const hasAnyGovtId = profile.documents.some((d) => d.docType === 'aadhaar' || d.docType === 'pan');
  const hasValidGovtId = profile.documents.some((d) => (d.docType === 'aadhaar' || d.docType === 'pan') && d.status !== 'rejected');
  if (!hasValidGovtId) {
    missing.push(
      hasAnyGovtId
        ? 'a fresh replacement government ID (your previous Aadhaar/PAN was rejected)'
        : 'a government ID document (masked Aadhaar or PAN)',
    );
  }
  const hasAnyCert = profile.documents.some((d) => d.docType === 'certificate');
  const hasValidCert = profile.documents.some((d) => d.docType === 'certificate' && d.status !== 'rejected');
  if (!hasValidCert) {
    missing.push(
      hasAnyCert
        ? 'a fresh replacement Care / Nursing / Physio Certificate (your previous certificate was rejected)'
        : 'a Care / Nursing / Physio Certificate',
    );
  }
  if (missing.length > 0) {
    throw new ApiError(400, 'INCOMPLETE_APPLICATION', `Please complete before submitting: ${missing.join(', ')}`, { missing });
  }

  await exec(
    `UPDATE carer_profiles
     SET verification_status = 'pending', submitted_at = UTC_TIMESTAMP(), rejection_reason = NULL
     WHERE user_id = :u`,
    { u: userId },
  );
  emitToUsers([userId], { type: 'kyc.updated', status: 'pending', note: 'KYC application submitted for review' }, true);
  return getOwnCarerProfile(userId);
}
