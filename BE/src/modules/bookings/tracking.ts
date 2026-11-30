import { exec, one } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { AuthUser } from '../../common/auth';
import { haversineKm, isValidLatLng } from '../../common/geo';
import { emitToUsers } from '../../realtime/hub';
import { reverseGeocode } from '../location/routes';

export interface RouteStep {
  instruction: string;
  distanceText: string;
  maneuverType: string;
  modifier: string | null;
}

interface RouteCacheEntry {
  expiresAt: number;
  coordinates: [number, number][];
  distanceKm: number;
  durationMin: number;
  source: 'osrm' | 'fallback';
  nextStep: string | null;
  steps: RouteStep[];
}

// Short 8-second cache keyed by rounded coordinates (~11m grid) to avoid hammering OSRM.
const routeCache = new Map<string, RouteCacheEntry>();

function formatStepDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
}

function formatSingleStep(step: any): RouteStep {
  const road = step.name && String(step.name).trim() ? `onto ${String(step.name).trim()}` : '';
  const mod = step.maneuver?.modifier ? String(step.maneuver.modifier) : null;
  const type = step.maneuver?.type ? String(step.maneuver.type) : 'continue';
  const distanceText = typeof step.distance === 'number' ? formatStepDistance(step.distance) : '';

  let instruction = `Continue ${road}`.trim();
  if (type === 'arrive') instruction = 'Arrive at patient destination';
  else if (type === 'depart') instruction = `Head ${mod || 'forward'} ${road}`.replace(/\s+/g, ' ').trim();
  else if (type === 'turn') instruction = `Turn ${mod || 'ahead'} ${road}`.replace(/\s+/g, ' ').trim();
  else if (type === 'end of road') instruction = `At end of road, turn ${mod || ''} ${road}`.replace(/\s+/g, ' ').trim();
  else if (type === 'fork') instruction = `Keep ${mod || 'straight'} at fork ${road}`.replace(/\s+/g, ' ').trim();
  else if (type === 'roundabout' || type === 'rotary') instruction = `Take roundabout ${road}`.replace(/\s+/g, ' ').trim();
  else if (type === 'merge') instruction = `Merge ${mod || ''} ${road}`.replace(/\s+/g, ' ').trim();

  return { instruction, distanceText, maneuverType: type, modifier: mod };
}

function buildSteps(rawSteps: any[] | undefined): { nextStep: string | null; steps: RouteStep[] } {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return { nextStep: null, steps: [] };
  const steps = rawSteps
    .filter((s, idx) => idx === rawSteps.length - 1 || (s.distance ?? 0) >= 15)
    .slice(0, 12)
    .map(formatSingleStep);
  const first = steps[0];
  const nextStep = first
    ? `${first.instruction}${first.distanceText && first.maneuverType !== 'arrive' ? ` (${first.distanceText})` : ''}`
    : null;
  return { nextStep, steps };
}

async function fetchRoadRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): Promise<{
  coordinates: [number, number][];
  distanceKm: number;
  durationMin: number;
  source: 'osrm' | 'fallback';
  nextStep: string | null;
  steps: RouteStep[];
}> {
  const key = `${fromLat.toFixed(4)},${fromLng.toFixed(4)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
  const cached = routeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      coordinates: cached.coordinates,
      distanceKm: cached.distanceKm,
      durationMin: cached.durationMin,
      source: cached.source,
      nextStep: cached.nextStep,
      steps: cached.steps,
    };
  }

  // Fallback straight-line calculation (always available even offline or in test mode)
  const straightKm = Math.max(0.05, Number(haversineKm(fromLat, fromLng, toLat, toLng).toFixed(2)));
  const fallback: Omit<RouteCacheEntry, 'expiresAt'> = {
    coordinates: [[fromLat, fromLng], [toLat, toLng]],
    distanceKm: straightKm,
    durationMin: Math.max(1, Math.round((straightKm / 22) * 60)),
    source: 'fallback',
    nextStep: `Head toward destination (${straightKm} km)`,
    steps: [{ instruction: 'Head toward patient destination', distanceText: `${straightKm} km`, maneuverType: 'depart', modifier: null }],
  };

  if (process.env.NODE_ENV === 'test') {
    return fallback;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'DailyHomeCare/1.0 (live-tracking)' },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return fallback;
    const json: any = await res.json();
    const route = json?.routes?.[0];
    const coords: [number, number][] = Array.isArray(route?.geometry?.coordinates)
      ? route.geometry.coordinates.map((pt: [number, number]) => [Number(pt[1]), Number(pt[0])])
      : [];
    if (coords.length < 2) return fallback;

    const distanceKm = Math.max(0.05, Number((Number(route.distance ?? 0) / 1000).toFixed(2)));
    const durationMin = Math.max(1, Math.round(Number(route.duration ?? 60) / 60));
    const { nextStep, steps } = buildSteps(route.legs?.[0]?.steps);

    const entry: RouteCacheEntry = {
      expiresAt: Date.now() + 8_000,
      coordinates: coords,
      distanceKm,
      durationMin,
      source: 'osrm',
      nextStep,
      steps,
    };
    if (routeCache.size > 200) routeCache.clear();
    routeCache.set(key, entry);
    return {
      coordinates: entry.coordinates,
      distanceKm: entry.distanceKm,
      durationMin: entry.durationMin,
      source: entry.source,
      nextStep: entry.nextStep,
      steps: entry.steps,
    };
  } catch {
    return fallback;
  }
}

/** Carer streams live GPS coordinates while on_the_way to the patient. */
export async function updateBookingCarerLocation(
  bookingUuid: string,
  carerUserId: number,
  input: { lat: number; lng: number; heading?: number | null; speedKmh?: number | null },
) {
  if (!isValidLatLng(input.lat, input.lng)) {
    throw new ApiError(400, 'LOCATION_INVALID', 'Invalid GPS coordinates');
  }

  const b = await one<any>(
    'SELECT id, uuid, status, customer_user_id, carer_id FROM bookings WHERE uuid = :u AND carer_id = :cid',
    { u: bookingUuid, cid: carerUserId },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status !== 'on_the_way') {
    throw new ApiError(409, 'NOT_TRACKING', 'Live route tracking is active only while the caregiver is on the way');
  }

  await exec(
    'UPDATE carer_profiles SET live_lat = :lat, live_lng = :lng, last_location_at = UTC_TIMESTAMP() WHERE user_id = :cid',
    { lat: input.lat, lng: input.lng, cid: carerUserId },
  );

  const updatedAt = new Date().toISOString();
  const payload = {
    lat: input.lat,
    lng: input.lng,
    heading: input.heading ?? null,
    speedKmh: input.speedKmh ?? null,
    updatedAt,
  };

  emitToUsers([Number(b.customer_user_id), carerUserId], {
    type: 'tracking.location',
    bookingId: b.uuid,
    status: 'on_the_way',
    location: payload,
  });

  return payload;
}

/** Returns live carer position, patient destination, exact OSRM road polyline, distance, and ETA. */
export async function getBookingRoute(bookingUuid: string, user: AuthUser) {
  const b = await one<any>(
    `SELECT b.id, b.uuid, b.status, b.customer_user_id, b.carer_id,
            cp.live_lat, cp.live_lng, cp.home_lat, cp.home_lng, cp.last_location_at,
            COALESCE(b.visit_lat, a.lat) AS dest_lat,
            COALESCE(b.visit_lng, a.lng) AS dest_lng,
            COALESCE(a.label, IF(b.visit_city IS NOT NULL, CONCAT('Visit in ', b.visit_city), 'Visit location')) AS dest_label,
            COALESCE(b.visit_area, a.area) AS dest_area,
            COALESCE(b.visit_line1, a.line1) AS dest_line1
     FROM bookings b
     LEFT JOIN carer_profiles cp ON cp.user_id = b.carer_id
     LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u`,
    { u: bookingUuid },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');

  const isAdmin = user.roles.includes('ADMIN') || user.roles.includes('SUPPORT');
  const isParticipant = Number(b.customer_user_id) === user.id || (b.carer_id !== null && Number(b.carer_id) === user.id);
  if (!isAdmin && !isParticipant) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this booking');
  }
  if (!b.carer_id || !['accepted', 'on_the_way', 'in_progress'].includes(b.status)) {
    throw new ApiError(409, 'ROUTE_UNAVAILABLE', 'Live route is available only while a caregiver is assigned and travelling');
  }

  const fromLat = Number(b.live_lat ?? b.home_lat);
  const fromLng = Number(b.live_lng ?? b.home_lng);
  const toLat = Number(b.dest_lat);
  const toLng = Number(b.dest_lng);

  const [route, carerGeo] = await Promise.all([
    fetchRoadRoute(fromLat, fromLng, toLat, toLng),
    process.env.NODE_ENV === 'test'
      ? Promise.resolve(null)
      : reverseGeocode(fromLat, fromLng).catch(() => null),
  ]);

  const carerLocationName = carerGeo
    ? (carerGeo.area && carerGeo.area !== carerGeo.city ? `${carerGeo.area}, ${carerGeo.city}` : carerGeo.displayName)
    : `${fromLat.toFixed(4)}, ${fromLng.toFixed(4)}`;

  return {
    bookingId: b.uuid,
    status: b.status,
    carer: {
      lat: fromLat,
      lng: fromLng,
      locationName: carerLocationName,
      updatedAt: b.last_location_at ? new Date(b.last_location_at).toISOString() : new Date().toISOString(),
    },
    destination: {
      lat: toLat,
      lng: toLng,
      label: b.dest_label || 'Home',
      area: b.dest_area || '',
      line1: b.dest_line1 || '',
    },
    distanceKm: route.distanceKm,
    durationMin: route.durationMin,
    source: route.source,
    nextStep: route.nextStep,
    steps: route.steps,
    coordinates: route.coordinates,
  };
}
