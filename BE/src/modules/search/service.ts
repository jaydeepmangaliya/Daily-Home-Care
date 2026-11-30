import { env } from '../../config/env';
import { one, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { boundingBox, estimateTravelMinutes, isValidLatLng } from '../../common/geo';
import { istSegments } from '../../common/time';
import { resolvePhotoPath } from '../carer/photo';

export interface SearchInput {
  userId: number;
  serviceId: number;
  addressId?: string;
  lat?: number;
  lng?: number;
  startAt?: Date;
  durationMin: number;
  isEmergency: boolean;
  sort: 'nearest' | 'rating' | 'price';
  gender?: 'male' | 'female' | 'other';
  language?: string;
  minRating?: number;
  maxPricePaise?: number;
  minExperience?: number;
  page: number;
  limit: number;
}

export const TRAVEL_BUFFER_MIN = 30;   // gap needed between two visits
const MAX_CANDIDATES = 100;
const LIVE_LOCATION_FRESH_MIN = 5;

export interface NearestCandidate {
  carerId: number;
  uuid: string;
  slug: string | null;
  fullName: string | null;
  headline: string | null;
  photoStatus: string | null;
  photoFileKey: string | null;
  verifiedBadges: string[];
  serviceArea: string | null;
  gender: string | null;
  ratingAvg: number;
  ratingCount: number;
  experienceYears: number;
  serviceRadiusKm: number;
  level: string;
  hourlyRatePaise: number;
  distanceKm: number;
}

function parseJsonArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Only exposes a carer's photo URL when BOTH the carer's verification and photo are approved.
 * Patients see a neutral placeholder avatar (null) until then.
 */
export function publicPhotoUrl(
  carerUuid: string,
  verificationStatus: string | null | undefined,
  photoStatus: string | null | undefined,
  photoFileKey: string | null | undefined,
  thumb = false,
): string | null {
  if (verificationStatus !== 'approved' || photoStatus !== 'approved' || !photoFileKey) {
    return null;
  }
  return `/api/v1/carers/${carerUuid}/photo${thumb ? '?size=thumb' : ''}`;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function buildAvailabilitySummary(slots: { weekday: number; start_time: string; end_time: string }[]): string | null {
  if (!slots.length) return null;
  const days = Array.from(new Set(slots.map((s) => s.weekday))).sort((a, b) => a - b);
  const first = slots[0];
  const start = String(first.start_time).slice(0, 5);
  const end = String(first.end_time).slice(0, 5);
  let dayLabel: string;
  if (days.length === 7) dayLabel = 'Daily';
  else if (days.length === 6 && days[0] === 1 && days[5] === 6) dayLabel = 'Mon–Sat';
  else if (days.length === 5 && days[0] === 1 && days[4] === 5) dayLabel = 'Mon–Fri';
  else dayLabel = days.map((d) => DAY_NAMES[d] ?? '').filter(Boolean).join(', ');
  return `${dayLabel} · ${start}–${end}`;
}

export async function findNearestCandidates(p: {
  lat: number;
  lng: number;
  serviceId: number;
  startAt: Date;
  endAt: Date;
  isEmergency: boolean;
  sort?: SearchInput['sort'];
  gender?: string;
  minRating?: number;
  maxPricePaise?: number;
  minExperience?: number;
  language?: string;
}): Promise<NearestCandidate[]> {
  const [seg1, seg2] = istSegments(p.startAt, p.endAt);
  const maxKm = env.MAX_SEARCH_KM;
  const emerg = p.isEmergency ? 1 : 0;
  const box = boundingBox(p.lat, p.lng, maxKm);
  const buf = TRAVEL_BUFFER_MIN * 60000;

  const rows = await query<any>(NEAREST_SQL(ORDER[p.sort ?? 'nearest']), {
    emerg, lat: p.lat, lng: p.lng, serviceId: p.serviceId, ...box,
    wd1: seg1.weekday, s1: seg1.start, e1: seg1.end,
    hasSeg2: seg2 ? 1 : 0, wd2: seg2?.weekday ?? 0, s2: seg2?.start ?? '00:00:00', e2: seg2?.end ?? '00:00:00',
    startAt: p.startAt, endAt: p.endAt,
    startBuf: new Date(p.startAt.getTime() - buf), endBuf: new Date(p.endAt.getTime() + buf),
    gender: p.gender ?? null, minRating: p.minRating ?? null,
    maxPrice: p.maxPricePaise ?? null, minExp: p.minExperience ?? null,
    language: p.language ?? null, maxKm,
  });

  return rows.map((r) => ({
    carerId: r.carer_id,
    uuid: r.uuid,
    slug: r.slug ?? null,
    fullName: r.full_name,
    headline: r.headline ?? null,
    photoStatus: r.photo_status ?? null,
    photoFileKey: r.photo_file_key ?? null,
    verifiedBadges: parseJsonArray(r.verified_badges_json),
    serviceArea: r.service_area_name ?? null,
    gender: r.gender,
    ratingAvg: Number(r.rating_avg),
    ratingCount: Number(r.rating_count),
    experienceYears: Number(r.experience_years),
    serviceRadiusKm: Number(r.service_radius_km),
    level: r.level,
    hourlyRatePaise: Number(r.hourly_rate_paise),
    distanceKm: Number(r.distance_km),
  }));
}

// Sort order is chosen from a fixed list (never from user text), so it is safe to put into SQL.
// "nearest" compares distance rounded to 0.1 km, which is what the user sees, then rating breaks ties.
const ORDER: Record<SearchInput['sort'], string> = {
  nearest: 'ROUND(distance_km, 1) ASC, rating_avg DESC, distance_km ASC',
  rating: 'rating_avg DESC, rating_count DESC, distance_km ASC',
  price: 'hourly_rate_paise ASC, distance_km ASC',
};

const NEAREST_SQL = (orderBy: string) => `
SELECT * FROM (
  SELECT cp.user_id AS carer_id, cp.slug, u.uuid, u.full_name, u.gender,
         cp.headline, cp.photo_status, cp.photo_file_key, cp.verified_badges_json, cp.service_area_name,
         cp.rating_avg, cp.rating_count, cp.experience_years, cp.service_radius_km, cp.level,
         cs.hourly_rate_paise,
         ST_Distance_Sphere(
           POINT(IF(:emerg = 1, cp.live_lng, cp.home_lng), IF(:emerg = 1, cp.live_lat, cp.home_lat)),
           POINT(:lng, :lat)) / 1000 AS distance_km
  FROM carer_profiles cp
  JOIN users u            ON u.id = cp.user_id AND u.status = 'active'
  JOIN carer_services cs  ON cs.carer_id = cp.user_id AND cs.service_id = :serviceId
  WHERE cp.verification_status = 'approved'
    -- Emergency / "now": carer must be online with a fresh live location. Otherwise home location is used.
    AND (:emerg = 0 OR (cp.is_online = 1 AND cp.live_lat IS NOT NULL
                        AND cp.last_location_at > UTC_TIMESTAMP() - INTERVAL ${LIVE_LOCATION_FRESH_MIN} MINUTE))
    -- Bounding box: cheap square filter before the exact distance is calculated
    AND IF(:emerg = 1, cp.live_lat, cp.home_lat) BETWEEN :minLat AND :maxLat
    AND IF(:emerg = 1, cp.live_lng, cp.home_lng) BETWEEN :minLng AND :maxLng
    -- Weekly availability (IST). A shift across midnight is checked as two segments.
    AND (:emerg = 1 OR EXISTS (SELECT 1 FROM availability_slots a
          WHERE a.carer_id = cp.user_id AND a.weekday = :wd1 AND a.start_time <= :s1 AND a.end_time >= :e1))
    AND (:emerg = 1 OR :hasSeg2 = 0 OR EXISTS (SELECT 1 FROM availability_slots a
          WHERE a.carer_id = cp.user_id AND a.weekday = :wd2 AND a.start_time <= :s2 AND a.end_time >= :e2))
    AND NOT EXISTS (SELECT 1 FROM carer_time_off t
          WHERE t.carer_id = cp.user_id AND t.start_at < :endAt AND t.end_at > :startAt)
    AND NOT EXISTS (SELECT 1 FROM bookings b
          WHERE b.carer_id = cp.user_id AND b.status IN ('accepted','on_the_way','in_progress')
            AND b.start_at < :endBuf AND b.end_at > :startBuf)
    -- Customer filters
    AND (:gender IS NULL OR u.gender = :gender)
    AND (:minRating IS NULL OR cp.rating_avg >= :minRating)
    AND (:maxPrice IS NULL OR cs.hourly_rate_paise <= :maxPrice)
    AND (:minExp IS NULL OR cp.experience_years >= :minExp)
    AND (:language IS NULL OR EXISTS (SELECT 1 FROM carer_languages cl WHERE cl.carer_id = cp.user_id AND cl.language_code = :language))
) t
WHERE distance_km <= LEAST(service_radius_km, :maxKm)
ORDER BY ${orderBy}
LIMIT ${MAX_CANDIDATES}`;

async function resolveOrigin(input: SearchInput): Promise<{ lat: number; lng: number }> {
  if (input.addressId) {
    // Ownership check: you can only search from your own saved addresses.
    const a = await one<any>('SELECT lat, lng FROM addresses WHERE uuid = :id AND user_id = :u AND deleted_at IS NULL',
      { id: input.addressId, u: input.userId });
    if (!a) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Address not found');
    return { lat: a.lat, lng: a.lng };
  }
  if (input.lat === undefined || input.lng === undefined || !isValidLatLng(input.lat, input.lng))
    throw new ApiError(400, 'LOCATION_REQUIRED', 'Send addressId, or lat and lng');
  return { lat: input.lat, lng: input.lng };
}

async function isServiceable(lat: number, lng: number): Promise<boolean> {
  const row = await one<{ n: number }>(
    `SELECT COUNT(*) AS n
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     WHERE cp.verification_status = 'approved'
       AND ST_Distance_Sphere(POINT(cp.home_lng, cp.home_lat), POINT(:lng, :lat)) / 1000 <= LEAST(cp.service_radius_km, :maxKm)`,
    { lat, lng, maxKm: env.MAX_SEARCH_KM },
  );
  return Number(row?.n ?? 0) > 0;
}

export async function searchCarers(input: SearchInput) {
  const service = await one<any>('SELECT id FROM services WHERE id = :id AND is_active = 1', { id: input.serviceId });
  if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Service not found');

  const origin = await resolveOrigin(input);

  const now = new Date();
  const startAt = input.startAt ?? new Date(now.getTime() + 30 * 60000);
  if (!input.isEmergency && startAt.getTime() < now.getTime() - 2 * 60000)
    throw new ApiError(400, 'TIME_IN_PAST', 'Start time must be in the future');
  if (startAt.getTime() > now.getTime() + 90 * 24 * 3600 * 1000)
    throw new ApiError(400, 'TIME_TOO_FAR', 'You can book up to 90 days ahead');
  const endAt = new Date(startAt.getTime() + input.durationMin * 60000);

  const maxKm = env.MAX_SEARCH_KM;
  const rows = await findNearestCandidates({
    lat: origin.lat, lng: origin.lng, serviceId: input.serviceId,
    startAt, endAt, isEmergency: input.isEmergency, sort: input.sort,
    gender: input.gender, minRating: input.minRating,
    maxPricePaise: input.maxPricePaise, minExperience: input.minExperience, language: input.language,
  });

  const total = rows.length;
  const pageRows = rows.slice((input.page - 1) * input.limit, input.page * input.limit);

  const langs = pageRows.length
    ? await query<{ carer_id: number; language_code: string }>(
      'SELECT carer_id, language_code FROM carer_languages WHERE carer_id IN (:ids)', { ids: pageRows.map((r) => r.carerId) })
    : [];

  const data = pageRows.map((r) => {
    const km = Math.round(r.distanceKm * 10) / 10;       // never expose exact coordinates
    // Explicit allow-list for public search cards (never includes full name, phone, email, DOB, or exact address).
    return {
      carerId: r.uuid,
      slug: r.slug,
      name: shortName(r.fullName),
      headline: r.headline,
      photo: publicPhotoUrl(r.uuid, 'approved', r.photoStatus, r.photoFileKey, true),
      verified: true,
      verifiedBadges: r.verifiedBadges,
      level: r.level,
      gender: r.gender,
      rating: r.ratingAvg,
      reviewCount: r.ratingCount,
      experienceYears: r.experienceYears,
      languages: langs.filter((l) => l.carer_id === r.carerId).map((l) => l.language_code).slice(0, 3),
      serviceArea: r.serviceArea,
      ratePaise: r.hourlyRatePaise,
      estimatedTotalPaise: Math.round((r.hourlyRatePaise * input.durationMin) / 60),
      distanceKm: km,
      travelMinutes: estimateTravelMinutes(r.distanceKm),
      matchScore: null as number | null,   // smart matching score arrives in Phase 2
    };
  });

  return {
    data,
    meta: {
      page: input.page, limit: input.limit, total, sort: input.sort,
      searchedRadiusKm: maxKm, serviceable: await isServiceable(origin.lat, origin.lng),
      startAt: startAt.toISOString(), endAt: endAt.toISOString(),
    },
  };
}

export function shortName(n: string | null): string {
  if (!n) return 'Caregiver';
  const [f, l] = n.trim().split(/\s+/);
  return l ? `${f} ${l[0]}.` : f;
}

export async function getPublicCarerProfile(carerUuid: string) {
  const c = await one<any>(
    `SELECT cp.user_id, u.uuid, u.full_name, u.gender, u.created_at AS member_since,
            cp.headline, cp.bio, cp.experience_years, cp.level,
            cp.rating_avg, cp.rating_count, cp.jobs_completed, cp.service_radius_km,
            cp.verified_at, cp.verification_status, cp.photo_status, cp.photo_file_key,
            cp.service_area_name, cp.verified_badges_json
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     WHERE u.uuid = :uuid AND cp.verification_status = 'approved'`,
    { uuid: carerUuid },
  );
  if (!c) throw new ApiError(404, 'CARER_NOT_FOUND', 'Caregiver not found');

  const [langs, services, slots, skills, pastRoles, qualifications, reviews] = await Promise.all([
    query<{ language_code: string }>('SELECT language_code FROM carer_languages WHERE carer_id = :id', { id: c.user_id }),
    query<any>(
      `SELECT s.id, s.code, s.name_en, s.name_hi, s.name_gu, cs.hourly_rate_paise
       FROM carer_services cs JOIN services s ON s.id = cs.service_id AND s.is_active = 1
       WHERE cs.carer_id = :id ORDER BY s.id`,
      { id: c.user_id },
    ),
    query<{ weekday: number; start_time: string; end_time: string }>(
      'SELECT weekday, start_time, end_time FROM availability_slots WHERE carer_id = :id ORDER BY weekday, start_time',
      { id: c.user_id },
    ),
    query<any>(
      `SELECT sk.id, sk.code, sk.name_en, sk.name_hi, sk.name_gu
       FROM carer_skills ck JOIN skills sk ON sk.id = ck.skill_id AND sk.is_active = 1
       WHERE ck.carer_id = :id ORDER BY sk.id`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT title, place_type, years FROM carer_past_roles WHERE carer_id = :id ORDER BY id ASC LIMIT 3`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT id, name, institute, year, verified FROM carer_qualifications WHERE carer_id = :id ORDER BY id ASC LIMIT 3`,
      { id: c.user_id },
    ),
    query<any>(
      `SELECT r.rating, r.comment, r.created_at, u.full_name AS reviewer_name
       FROM booking_reviews r JOIN users u ON u.id = r.customer_user_id
       WHERE r.carer_id = :id ORDER BY r.created_at DESC LIMIT 10`,
      { id: c.user_id },
    ),
  ]);

  // Explicit allow-list of public profile fields (DPDP):
  // NEVER returns fullName, phone, email, exact address, homeLat/homeLng, DOB, ID numbers, references, or bank details.
  return {
    carerId: c.uuid,
    name: shortName(c.full_name),
    photo: publicPhotoUrl(c.uuid, c.verification_status, c.photo_status, c.photo_file_key, false),
    photoThumb: publicPhotoUrl(c.uuid, c.verification_status, c.photo_status, c.photo_file_key, true),
    gender: c.gender,
    headline: c.headline ?? null,
    bio: c.bio ?? null,
    verified: true,
    verifiedAt: c.verified_at,
    verifiedBadges: parseJsonArray(c.verified_badges_json),
    level: c.level,
    experienceYears: Number(c.experience_years ?? 0),
    rating: Number(c.rating_avg ?? 0),
    reviewCount: Number(c.rating_count ?? 0),
    jobsCompleted: Number(c.jobs_completed ?? 0),
    memberSince: c.member_since,
    serviceArea: c.service_area_name ?? null,
    serviceRadiusKm: Number(c.service_radius_km ?? 10),
    languages: langs.map((l) => l.language_code),
    skills: skills.map((sk) => ({
      id: sk.id,
      code: sk.code,
      name: { en: sk.name_en, hi: sk.name_hi, gu: sk.name_gu },
    })),
    pastRoles: pastRoles.map((pr) => ({
      title: pr.title,
      placeType: pr.place_type,
      years: Number(pr.years),
    })),
    qualifications: qualifications.map((q) => ({
      id: q.id,
      name: q.name,
      institute: q.institute,
      year: q.year,
      verified: Boolean(q.verified),
    })),
    services: services.map((s: any) => ({
      id: s.id, code: s.code, name: { en: s.name_en, hi: s.name_hi, gu: s.name_gu }, ratePaise: Number(s.hourly_rate_paise),
    })),
    availability: slots.map((s) => ({ weekday: s.weekday, startTime: s.start_time, endTime: s.end_time })),
    availabilitySummary: buildAvailabilitySummary(slots),
    reviews: reviews.map((rv) => ({
      rating: Number(rv.rating),
      comment: rv.comment,
      reviewerName: shortName(rv.reviewer_name),
      createdAt: rv.created_at,
    })),
  };
}

export async function getPublicCarerPhotoPath(carerUuid: string, size: 'full' | 'thumb'): Promise<string> {
  const c = await one<any>(
    `SELECT cp.verification_status, cp.photo_status, cp.photo_file_key, cp.photo_thumb_key
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     WHERE u.uuid = :uuid`,
    { uuid: carerUuid },
  );
  if (!c || c.verification_status !== 'approved' || c.photo_status !== 'approved') {
    throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Caregiver photo not available');
  }
  const key = size === 'thumb' ? (c.photo_thumb_key || c.photo_file_key) : c.photo_file_key;
  if (!key) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Caregiver photo not available');
  return resolvePhotoPath(key);
}
