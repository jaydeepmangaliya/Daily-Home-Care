import { exec, one, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { haversineKm } from '../../common/geo';
import { buildAvailabilitySummary, publicPhotoUrl, shortName } from '../search/service';

const CACHE_TTL_MS = 60_000;

interface CachedPortfolio {
  expiresAt: number;
  carerDbId: number;
  homeLat: number | null;
  homeLng: number | null;
  payload: PublicCaregiverPortfolioBase;
}

export interface PublicCaregiverPortfolioBase {
  slug: string;
  carerId: string;
  name: string;
  firstName: string;
  photo: string | null;
  photoThumb: string | null;
  headline: string | null;
  bio: string | null;
  verified: boolean;
  verifiedBadges: string[];
  rating: number;
  reviewCount: number;
  starBreakdown: Record<'5' | '4' | '3' | '2' | '1', number>;
  jobsCompleted: number;
  memberSince: string | null;
  experienceYears: number;
  languages: string[];
  gender: string | null;
  serviceArea: string | null;
  responseMinutes: number | null;
  services: Array<{
    id: number;
    code: string;
    name: { en: string; hi: string; gu: string };
    ratePaise: number;
  }>;
  priceFromPaise: number | null;
  skills: Array<{
    id: number;
    code: string;
    name: { en: string; hi: string; gu: string };
  }>;
  pastRoles: Array<{ title: string; placeType: string; years: number }>;
  qualifications: Array<{ id: number; name: string; institute: string; year: number; verified: boolean }>;
  availabilitySummary: string | null;
  availability: Array<{ weekday: number; startTime: string; endTime: string }>;
  nextAvailableAt: string | null;
  reviews: Array<{
    rating: number;
    comment: string | null;
    reviewerName: string;
    createdAt: string;
    reply: string | null;
    repliedAt: string | null;
  }>;
  totalReviews: number;
  cancellationPolicy: string;
  allowIndexing: boolean;
}

const portfolioCache = new Map<string, CachedPortfolio>();

export function invalidatePublicCaregiverCache(slug?: string | null) {
  if (slug) portfolioCache.delete(slug.toLowerCase());
  else portfolioCache.clear();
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

/** Computes the next upcoming available IST slot ISO string within the next 14 days. */
function computeNextAvailableAt(slots: Array<{ weekday: number; start_time: string; end_time: string }>): string | null {
  if (!slots.length) return null;
  const IST_OFFSET_MS = 330 * 60_000;
  const nowUtc = Date.now();
  const nowIst = new Date(nowUtc + IST_OFFSET_MS);

  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    const candidateIst = new Date(nowIst.getTime() + dayOffset * 86400_000);
    const wd = candidateIst.getUTCDay();
    const daySlots = slots
      .filter((s) => Number(s.weekday) === wd)
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));

    for (const s of daySlots) {
      const [sh, sm] = String(s.start_time).split(':').map(Number);
      const [eh, em] = String(s.end_time).split(':').map(Number);
      const slotStartIst = Date.UTC(
        candidateIst.getUTCFullYear(),
        candidateIst.getUTCMonth(),
        candidateIst.getUTCDate(),
        sh,
        sm || 0,
        0,
      );
      const slotEndIst = Date.UTC(
        candidateIst.getUTCFullYear(),
        candidateIst.getUTCMonth(),
        candidateIst.getUTCDate(),
        eh,
        em || 0,
        0,
      );
      const slotStartUtc = slotStartIst - IST_OFFSET_MS;
      const slotEndUtc = slotEndIst - IST_OFFSET_MS;

      if (dayOffset === 0) {
        // Must have at least 60 minutes remaining today; round up to next half hour
        const earliestUtc = Math.ceil((nowUtc + 45 * 60_000) / (30 * 60_000)) * (30 * 60_000);
        const start = Math.max(slotStartUtc, earliestUtc);
        if (start + 60 * 60_000 <= slotEndUtc) {
          return new Date(start).toISOString();
        }
      } else if (slotStartUtc > nowUtc) {
        return new Date(slotStartUtc).toISOString();
      }
    }
  }
  return null;
}

async function loadPortfolioBase(slug: string): Promise<CachedPortfolio> {
  const cleanSlug = slug.trim().toLowerCase();
  const now = Date.now();
  const cached = portfolioCache.get(cleanSlug);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  // Strict visibility gate: only approved & active caregivers are visible.
  // Never reveal whether a slug is missing, pending, rejected, suspended, or deleted.
  const c = await one<any>(
    `SELECT cp.user_id, cp.slug, u.uuid, u.full_name, u.gender, u.created_at AS member_since,
            cp.headline, cp.bio, cp.experience_years, cp.rating_avg, cp.rating_count,
            cp.jobs_completed, cp.avg_response_min, cp.verification_status, cp.photo_status,
            cp.photo_file_key, cp.service_area_name, cp.verified_badges_json, cp.home_lat, cp.home_lng
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     WHERE cp.slug = :slug AND cp.verification_status = 'approved'`,
    { slug: cleanSlug },
  );
  if (!c) {
    throw new ApiError(404, 'PROFILE_NOT_AVAILABLE', 'Profile not available');
  }

  const [langs, services, slots, skills, pastRoles, qualifications, reviews, starRows, indexSetting] = await Promise.all([
    query<{ language_code: string }>('SELECT language_code FROM carer_languages WHERE carer_id = :id', { id: c.user_id }),
    query<any>(
      `SELECT s.id, s.code, s.name_en, s.name_hi, s.name_gu, cs.hourly_rate_paise
       FROM carer_services cs JOIN services s ON s.id = cs.service_id AND s.is_active = 1
       WHERE cs.carer_id = :id ORDER BY cs.hourly_rate_paise ASC, s.id ASC`,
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
      'SELECT title, place_type, years FROM carer_past_roles WHERE carer_id = :id ORDER BY id ASC LIMIT 3',
      { id: c.user_id },
    ),
    query<any>(
      'SELECT id, name, institute, year, verified FROM carer_qualifications WHERE carer_id = :id ORDER BY id ASC LIMIT 3',
      { id: c.user_id },
    ),
    query<any>(
      `SELECT r.rating, r.comment, r.carer_reply, r.carer_replied_at, r.created_at, u.full_name AS reviewer_name
       FROM booking_reviews r JOIN users u ON u.id = r.customer_user_id
       WHERE r.carer_id = :id ORDER BY r.created_at DESC LIMIT 5`,
      { id: c.user_id },
    ),
    query<{ rating: number; cnt: number }>(
      'SELECT rating, COUNT(*) AS cnt FROM booking_reviews WHERE carer_id = :id GROUP BY rating',
      { id: c.user_id },
    ),
    one<{ setting_value: string }>(
      "SELECT setting_value FROM platform_settings WHERE setting_key = 'public_profiles_indexable' LIMIT 1",
    ).catch(() => null),
  ]);

  const starBreakdown: Record<'5' | '4' | '3' | '2' | '1', number> = { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 };
  let totalReviews = 0;
  for (const row of starRows) {
    const key = String(row.rating) as '5' | '4' | '3' | '2' | '1';
    if (key in starBreakdown) {
      starBreakdown[key] = Number(row.cnt);
      totalReviews += Number(row.cnt);
    }
  }

  const displayName = shortName(c.full_name);
  const firstName = (c.full_name ?? 'Caregiver').trim().split(/\s+/)[0] || 'Caregiver';
  const mappedServices = services.map((s) => ({
    id: s.id,
    code: s.code,
    name: { en: s.name_en, hi: s.name_hi, gu: s.name_gu },
    ratePaise: Number(s.hourly_rate_paise),
  }));
  const priceFromPaise = mappedServices.length
    ? Math.min(...mappedServices.map((s) => s.ratePaise))
    : null;

  // Explicit allow-list of public portfolio fields (DPDP):
  // NEVER returns fullName, phone, email, exact address, DOB, ID numbers, bank details, or coordinates.
  const payload: PublicCaregiverPortfolioBase = {
    slug: c.slug,
    carerId: c.uuid,
    name: displayName,
    firstName,
    photo: publicPhotoUrl(c.uuid, c.verification_status, c.photo_status, c.photo_file_key, false),
    photoThumb: publicPhotoUrl(c.uuid, c.verification_status, c.photo_status, c.photo_file_key, true),
    headline: c.headline ?? null,
    bio: c.bio ?? null,
    verified: true,
    verifiedBadges: parseJsonArray(c.verified_badges_json),
    rating: Number(c.rating_avg ?? 0),
    reviewCount: Number(c.rating_count ?? 0),
    starBreakdown,
    jobsCompleted: Number(c.jobs_completed ?? 0),
    memberSince: c.member_since ? new Date(c.member_since).toISOString() : null,
    experienceYears: Number(c.experience_years ?? 0),
    languages: langs.map((l) => l.language_code),
    gender: c.gender ?? null,
    serviceArea: c.service_area_name ?? null,
    responseMinutes: c.avg_response_min != null ? Number(c.avg_response_min) : null,
    services: mappedServices,
    priceFromPaise,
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
    availabilitySummary: buildAvailabilitySummary(slots),
    availability: slots.map((s) => ({
      weekday: s.weekday,
      startTime: String(s.start_time).slice(0, 5),
      endTime: String(s.end_time).slice(0, 5),
    })),
    nextAvailableAt: computeNextAvailableAt(slots),
    reviews: reviews.map((rv) => ({
      rating: Number(rv.rating),
      comment: rv.comment ?? null,
      reviewerName: shortName(rv.reviewer_name),
      createdAt: rv.created_at ? new Date(rv.created_at).toISOString() : new Date().toISOString(),
      reply: rv.carer_reply ?? null,
      repliedAt: rv.carer_replied_at ? new Date(rv.carer_replied_at).toISOString() : null,
    })),
    totalReviews: Math.max(totalReviews, Number(c.rating_count ?? 0)),
    cancellationPolicy: 'Free cancellation up to 4 hours before start; 50% within 4 hours; 100% once caregiver is on the way.',
    allowIndexing: indexSetting?.setting_value === 'true',
  };

  const entry: CachedPortfolio = {
    expiresAt: now + CACHE_TTL_MS,
    carerDbId: Number(c.user_id),
    homeLat: c.home_lat != null ? Number(c.home_lat) : null,
    homeLng: c.home_lng != null ? Number(c.home_lng) : null,
    payload,
  };
  portfolioCache.set(cleanSlug, entry);
  return entry;
}

export async function getPublicCaregiverBySlug(slug: string, viewerUserId?: number) {
  const entry = await loadPortfolioBase(slug);

  // Anonymous view counter only (no personal data, no IP/user stored).
  exec('UPDATE carer_profiles SET public_views_count = public_views_count + 1 WHERE user_id = :id', {
    id: entry.carerDbId,
  }).catch(() => {});

  // Distance is shown ONLY for logged-in users with a saved primary location, rounded to 0.1 km.
  let distanceKm: number | null = null;
  if (viewerUserId && entry.homeLat != null && entry.homeLng != null) {
    const addr = await one<{ lat: number; lng: number }>(
      'SELECT lat, lng FROM addresses WHERE user_id = :u AND deleted_at IS NULL ORDER BY is_primary DESC, id DESC LIMIT 1',
      { u: viewerUserId },
    );
    if (addr && addr.lat != null && addr.lng != null) {
      const km = haversineKm(Number(addr.lat), Number(addr.lng), entry.homeLat, entry.homeLng);
      distanceKm = Math.round(km * 10) / 10;
    }
  }

  return {
    ...entry.payload,
    distanceKm,
  };
}

export async function getPublicCaregiverReviews(slug: string) {
  const entry = await loadPortfolioBase(slug);
  const rows = await query<any>(
    `SELECT r.rating, r.comment, r.carer_reply, r.carer_replied_at, r.created_at, u.full_name AS reviewer_name
     FROM booking_reviews r JOIN users u ON u.id = r.customer_user_id
     WHERE r.carer_id = :id ORDER BY r.created_at DESC LIMIT 50`,
    { id: entry.carerDbId },
  );
  return rows.map((rv) => ({
    rating: Number(rv.rating),
    comment: rv.comment ?? null,
    reviewerName: shortName(rv.reviewer_name),
    createdAt: rv.created_at ? new Date(rv.created_at).toISOString() : new Date().toISOString(),
    reply: rv.carer_reply ?? null,
    repliedAt: rv.carer_replied_at ? new Date(rv.carer_replied_at).toISOString() : null,
  }));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function renderCaregiverOgHtml(slug: string, originUrl: string): Promise<{ status: number; html: string }> {
  try {
    const entry = await loadPortfolioBase(slug);
    const p = entry.payload;
    const cityLabel = p.serviceArea ? p.serviceArea.split(',').pop()?.trim() || p.serviceArea : 'India';
    const title = `${p.name} - Caregiver in ${cityLabel}`;
    const desc = p.headline || p.bio || `Verified caregiver on DailyHomeCare with ${p.experienceYears} years of experience.`;
    const canonical = `${originUrl.replace(/\/$/, '')}/c/${encodeURIComponent(p.slug)}`;
    const image = p.photo ? `${originUrl.replace(/\/$/, '')}${p.photo}` : '';
    const robots = p.allowIndexing ? 'index, follow' : 'noindex, nofollow';

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} | DailyHomeCare</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  <meta name="robots" content="${robots}" />
  <meta property="og:type" content="profile" />
  <meta property="og:site_name" content="DailyHomeCare" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(desc)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : ''}
  <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(desc)}" />
  ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
  <link rel="canonical" href="${escapeHtml(canonical)}" />
</head>
<body>
  <main style="font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:16px">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(desc)}</p>
    <p><a href="${escapeHtml(canonical)}">View Caregiver Portfolio on DailyHomeCare</a></p>
  </main>
</body>
</html>`;
    return { status: 200, html };
  } catch {
    return {
      status: 404,
      html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Profile not available | DailyHomeCare</title>
  <meta name="robots" content="noindex, nofollow" />
</head>
<body><h1>Profile not available</h1></body>
</html>`,
    };
  }
}
