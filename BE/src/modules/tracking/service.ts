import { randomUUID } from 'crypto';
import { exec, one } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { AuthUser } from '../../common/auth';
import { haversineKm, isValidLatLng } from '../../common/geo';
import { reverseGeocode } from '../location/routes';
import { clearBookingRouteCache, getOrComputeBookingRoute, requestBookingReroute, type RouteResult } from './routing';

export interface LiveLocationPoint {
  lat: number;
  lng: number;
  heading: number | null;
  speed: number | null;     // km/h
  accuracy: number | null;  // meters
  updatedAt: string;
}

export interface CarerLocationEmit {
  bookingId: string;
  lat: number;
  lng: number;
  heading?: number | null;
  speed?: number | null;
  accuracy: number;
  ts: number | string;
  isMocked?: boolean;
  lang?: string;
}

const RATE_LIMIT_MS = 3_000;          // Max 1 location update per 3 seconds
const MAX_ACCURACY_M = 100;           // Reject GPS fixes with accuracy >= 100 m
const MAX_TS_DRIFT_MS = 120_000;      // Reject stale or future timestamps (> 2 min drift)
const DB_LOG_INTERVAL_MS = 30_000;    // Write to carer_location_log every 30 s
const ARRIVAL_RADIUS_KM = 0.15;       // 150 m arrival trigger
const SUSPICIOUS_SPEED_KMH = 150;     // Fraud flag threshold (> 150 km/h jump)

// In-memory live tracking state (swappable for Redis when REDIS_URL is configured).
const latestPoints = new Map<string, LiveLocationPoint>();
const lastEmitAt = new Map<string, number>();
const lastLogAt = new Map<string, number>();

type RoomEmitter = (bookingUuid: string, event: string, payload: unknown) => void;
let roomEmitter: RoomEmitter | null = null;

export function registerTrackingRoomEmitter(fn: RoomEmitter) {
  roomEmitter = fn;
}

export async function canUserTrackBooking(
  booking: { id: number; customer_user_id: number; carer_id: number | null },
  user: AuthUser,
): Promise<boolean> {
  if (user.roles.includes('ADMIN') || user.roles.includes('SUPPORT')) return true;
  if (Number(booking.customer_user_id) === user.id) return true;
  if (booking.carer_id !== null && Number(booking.carer_id) === user.id) return true;
  // Check explicit family tracking permission row
  const perm = await one<{ can_track: number }>(
    'SELECT can_track FROM booking_tracking_permissions WHERE booking_id = :bid AND user_id = :uid AND can_track = 1 LIMIT 1',
    { bid: booking.id, uid: user.id },
  );
  return !!perm;
}

export async function auditAdminTrackingRead(adminUserId: number, bookingUuid: string, note: string, ip?: string) {
  await exec(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, note, ip)
     VALUES (:actor, 'TRACKING_VIEWED', 'booking', :eid, :note, :ip)`,
    { actor: adminUserId, eid: bookingUuid, note, ip: ip ?? null },
  ).catch(() => {});
}

export async function authorizeTrackingJoin(bookingUuid: string, user: AuthUser, ip?: string) {
  const b = await one<any>(
    'SELECT id, uuid, status, customer_user_id, carer_id FROM bookings WHERE uuid = :u',
    { u: bookingUuid },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const allowed = await canUserTrackBooking(b, user);
  if (!allowed) throw new ApiError(403, 'FORBIDDEN', 'You are not authorized to track this booking');
  if (user.roles.includes('ADMIN') || user.roles.includes('SUPPORT')) {
    await auditAdminTrackingRead(user.id, bookingUuid, 'Joined live tracking socket room', ip);
  }
  return b;
}

export async function ingestCarerLocation(carerUserId: number, input: CarerLocationEmit) {
  if (!isValidLatLng(input.lat, input.lng)) {
    throw new ApiError(400, 'LOCATION_INVALID', 'Invalid GPS coordinates');
  }
  if (typeof input.accuracy !== 'number' || Number.isNaN(input.accuracy) || input.accuracy < 0 || input.accuracy >= MAX_ACCURACY_M) {
    throw new ApiError(400, 'BAD_ACCURACY', `GPS accuracy must be under ${MAX_ACCURACY_M} meters`);
  }

  const tsMs = typeof input.ts === 'number' ? input.ts : Date.parse(String(input.ts));
  if (Number.isNaN(tsMs) || Math.abs(Date.now() - tsMs) > MAX_TS_DRIFT_MS) {
    throw new ApiError(400, 'STALE_TIMESTAMP', 'Location timestamp is stale or invalid');
  }

  const b = await one<any>(
    `SELECT b.id, b.uuid, b.status, b.customer_user_id, b.carer_id, b.arriving_notified_at,
            cu.language AS carer_language,
            COALESCE(b.visit_lat, a.lat) AS dest_lat,
            COALESCE(b.visit_lng, a.lng) AS dest_lng,
            COALESCE(a.label, IF(b.visit_city IS NOT NULL, CONCAT('Visit in ', b.visit_city), 'Visit location')) AS dest_label,
            COALESCE(b.visit_area, a.area) AS dest_area,
            COALESCE(b.visit_line1, a.line1) AS dest_line1
     FROM bookings b
     LEFT JOIN users cu ON cu.id = b.carer_id
     LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u`,
    { u: input.bookingId },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (b.carer_id === null || Number(b.carer_id) !== carerUserId) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the assigned caregiver can emit location for this booking');
  }
  if (b.status !== 'on_the_way') {
    throw new ApiError(409, 'NOT_ON_THE_WAY', 'Live tracking is active only while booking status is on_the_way');
  }

  // Rate limit: 1 update per 3 seconds per (booking, carer)
  const rlKey = `${b.uuid}:${carerUserId}`;
  const now = Date.now();
  const prevEmit = lastEmitAt.get(rlKey);
  if (prevEmit !== undefined && now - prevEmit < RATE_LIMIT_MS) {
    throw new ApiError(429, 'RATE_LIMITED', 'Location updates are limited to once every 3 seconds');
  }
  lastEmitAt.set(rlKey, now);

  // Fraud checks (non-blocking: writes to fraud_flags)
  const prevPt = latestPoints.get(b.uuid);
  if (input.isMocked) {
    await exec(
      `INSERT INTO fraud_flags (uuid, booking_id, carer_id, flag_type, details_json)
       VALUES (:uuid, :bid, :cid, 'mock_location', :det)`,
      { uuid: randomUUID(), bid: b.id, cid: carerUserId, det: JSON.stringify({ lat: input.lat, lng: input.lng, ts: new Date(tsMs).toISOString() }) },
    ).catch(() => {});
  }
  if (prevPt) {
    const dtHours = (now - Date.parse(prevPt.updatedAt)) / 3_600_000;
    if (dtHours > 0.0001) {
      const jumpKm = haversineKm(prevPt.lat, prevPt.lng, input.lat, input.lng);
      const impliedKmh = jumpKm / dtHours;
      if (impliedKmh > SUSPICIOUS_SPEED_KMH && jumpKm > 0.3) {
        await exec(
          `INSERT INTO fraud_flags (uuid, booking_id, carer_id, flag_type, details_json)
           VALUES (:uuid, :bid, :cid, 'speed_jump', :det)`,
          {
            uuid: randomUUID(),
            bid: b.id,
            cid: carerUserId,
            det: JSON.stringify({
              from: { lat: prevPt.lat, lng: prevPt.lng },
              to: { lat: input.lat, lng: input.lng },
              jumpKm: Number(jumpKm.toFixed(2)),
              impliedKmh: Math.round(impliedKmh),
            }),
          },
        ).catch(() => {});
      }
    }
  }

  const updatedAt = new Date(now).toISOString();
  const point: LiveLocationPoint = {
    lat: input.lat,
    lng: input.lng,
    heading: typeof input.heading === 'number' && !Number.isNaN(input.heading) ? input.heading : null,
    speed: typeof input.speed === 'number' && !Number.isNaN(input.speed) ? input.speed : null,
    accuracy: input.accuracy,
    updatedAt,
  };
  latestPoints.set(b.uuid, point);

  // Keep carer_profiles live_lat/live_lng fresh while on_the_way
  await exec(
    'UPDATE carer_profiles SET live_lat = :lat, live_lng = :lng, last_location_at = UTC_TIMESTAMP() WHERE user_id = :cid',
    { lat: input.lat, lng: input.lng, cid: carerUserId },
  );

  // Persist a row to carer_location_log every 30 s (90-day retention)
  const prevLog = lastLogAt.get(b.uuid) ?? 0;
  if (now - prevLog >= DB_LOG_INTERVAL_MS) {
    lastLogAt.set(b.uuid, now);
    await exec(
      `INSERT INTO carer_location_log (booking_id, carer_id, lat, lng, heading, speed_kmh, accuracy_m, recorded_at)
       VALUES (:bid, :cid, :lat, :lng, :heading, :speed, :acc, :rec)`,
      {
        bid: b.id,
        cid: carerUserId,
        lat: input.lat,
        lng: input.lng,
        heading: point.heading,
        speed: point.speed,
        acc: point.accuracy,
        rec: new Date(tsMs),
      },
    );
  }

  const destLat = Number(b.dest_lat);
  const destLng = Number(b.dest_lng);

  // Arrival detection: within 150 m of patient address -> fire ONCE
  let arrivingTriggered = false;
  const straightDistKm = haversineKm(input.lat, input.lng, destLat, destLng);
  if (straightDistKm <= ARRIVAL_RADIUS_KM && !b.arriving_notified_at) {
    const upd = await exec(
      'UPDATE bookings SET arriving_notified_at = UTC_TIMESTAMP() WHERE id = :id AND arriving_notified_at IS NULL',
      { id: b.id },
    );
    if (upd.affectedRows === 1) {
      arrivingTriggered = true;
      await exec(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_user_id, actor_role, note)
         VALUES (:bid, 'on_the_way', 'on_the_way', :cid, 'CARER', 'Caregiver is arriving (within 150 m)')`,
        { bid: b.id, cid: carerUserId },
      ).catch(() => {});
    }
  }

  const carerLang = input.lang || b.carer_language || 'en';
  const route: RouteResult = await getOrComputeBookingRoute(b.uuid, input.lat, input.lng, destLat, destLng, {
    language: carerLang,
  });

  const broadcastPayload = {
    bookingId: b.uuid,
    status: 'on_the_way' as const,
    carer: point,
    destination: {
      lat: destLat,
      lng: destLng,
      label: b.dest_label || 'Home',
      area: b.dest_area || '',
      line1: b.dest_line1 || '',
    },
    etaMinutes: route.etaMinutes,
    distanceKm: route.distanceKm,
    routePolyline: route.routePolyline,
    coordinates: route.coordinates,
    nextStep: route.nextStep,
    steps: route.steps,
    source: route.source,
    languageCode: route.languageCode,
    arriving: arrivingTriggered || !!b.arriving_notified_at || straightDistKm <= ARRIVAL_RADIUS_KM,
  };

  return {
    bookingId: b.uuid,
    customerUserId: Number(b.customer_user_id),
    broadcastPayload,
    arrivingTriggered,
  };
}

/** REST fallback: GET /api/v1/bookings/:id/tracking (403 unless status === 'on_the_way' AND caller allowed). */
export async function getBookingTrackingSnapshot(
  bookingUuid: string,
  user: AuthUser,
  ip?: string,
  requestedCarerLang?: string,
) {
  const b = await one<any>(
    `SELECT b.id, b.uuid, b.status, b.customer_user_id, b.carer_id, b.arriving_notified_at,
            cu.language AS carer_language,
            cp.live_lat, cp.live_lng, cp.home_lat, cp.home_lng, cp.last_location_at,
            COALESCE(b.visit_lat, a.lat) AS dest_lat,
            COALESCE(b.visit_lng, a.lng) AS dest_lng,
            COALESCE(a.label, IF(b.visit_city IS NOT NULL, CONCAT('Visit in ', b.visit_city), 'Visit location')) AS dest_label,
            COALESCE(b.visit_area, a.area) AS dest_area,
            COALESCE(b.visit_line1, a.line1) AS dest_line1
     FROM bookings b
     LEFT JOIN users cu ON cu.id = b.carer_id
     LEFT JOIN carer_profiles cp ON cp.user_id = b.carer_id
     LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u`,
    { u: bookingUuid },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');

  const allowed = await canUserTrackBooking(b, user);
  if (!allowed) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to view tracking for this booking');
  if (b.status !== 'on_the_way' || !b.carer_id) {
    throw new ApiError(403, 'TRACKING_INACTIVE', 'Live tracking is available only while the caregiver is on the way');
  }

  if (user.roles.includes('ADMIN') || user.roles.includes('SUPPORT')) {
    await auditAdminTrackingRead(user.id, bookingUuid, 'Viewed GET /bookings/:id/tracking', ip);
  }

  const mem = latestPoints.get(b.uuid);
  const fromLat = mem ? mem.lat : Number(b.live_lat ?? b.home_lat);
  const fromLng = mem ? mem.lng : Number(b.live_lng ?? b.home_lng);
  const updatedAt = mem
    ? mem.updatedAt
    : (b.last_location_at ? new Date(b.last_location_at).toISOString() : new Date().toISOString());
  const destLat = Number(b.dest_lat);
  const destLng = Number(b.dest_lng);

  // Use ONLY the carer's selected app language (or carer's stored users.language), never the patient's or browser's
  const isAssignedCarer = b.carer_id !== null && Number(b.carer_id) === user.id;
  const carerLang = (isAssignedCarer && requestedCarerLang) ? requestedCarerLang : (b.carer_language || 'en');

  const [route, carerGeo] = await Promise.all([
    getOrComputeBookingRoute(b.uuid, fromLat, fromLng, destLat, destLng, { language: carerLang }),
    process.env.NODE_ENV === 'test' ? Promise.resolve(null) : reverseGeocode(fromLat, fromLng).catch(() => null),
  ]);

  const locationName = carerGeo
    ? (carerGeo.area && carerGeo.area !== carerGeo.city ? `${carerGeo.area}, ${carerGeo.city}` : carerGeo.displayName)
    : `${fromLat.toFixed(4)}, ${fromLng.toFixed(4)}`;

  const straightDistKm = haversineKm(fromLat, fromLng, destLat, destLng);

  return {
    bookingId: b.uuid,
    status: b.status,
    carer: {
      lat: fromLat,
      lng: fromLng,
      heading: mem?.heading ?? null,
      speed: mem?.speed ?? null,
      accuracy: mem?.accuracy ?? null,
      updatedAt,
      locationName,
    },
    destination: {
      lat: destLat,
      lng: destLng,
      label: b.dest_label || 'Home',
      area: b.dest_area || '',
      line1: b.dest_line1 || '',
    },
    etaMinutes: route.etaMinutes,
    distanceKm: route.distanceKm,
    routePolyline: route.routePolyline,
    coordinates: route.coordinates,
    nextStep: route.nextStep,
    steps: route.steps,
    source: route.source,
    languageCode: route.languageCode,
    arriving: !!b.arriving_notified_at || straightDistKm <= ARRIVAL_RADIUS_KM,
  };
}

/** Carer-triggered reroute when >50 m off route for 10 s (rate-limited to 1 per 30 s per booking). */
export async function rerouteBookingTracking(
  bookingUuid: string,
  carerUserId: number,
  coords: { lat: number; lng: number; lang?: string },
) {
  if (!isValidLatLng(coords.lat, coords.lng)) {
    throw new ApiError(400, 'INVALID_COORDS', 'Invalid GPS coordinates');
  }
  const b = await one<any>(
    `SELECT b.id, b.uuid, b.status, b.carer_id, b.arriving_notified_at,
            cu.language AS carer_language,
            COALESCE(b.visit_lat, a.lat) AS dest_lat,
            COALESCE(b.visit_lng, a.lng) AS dest_lng,
            COALESCE(a.label, IF(b.visit_city IS NOT NULL, CONCAT('Visit in ', b.visit_city), 'Visit location')) AS dest_label,
            COALESCE(b.visit_area, a.area) AS dest_area,
            COALESCE(b.visit_line1, a.line1) AS dest_line1
     FROM bookings b
     LEFT JOIN users cu ON cu.id = b.carer_id
     LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u`,
    { u: bookingUuid },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (Number(b.carer_id) !== carerUserId) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the assigned caregiver can request a reroute');
  }
  if (b.status !== 'on_the_way') {
    throw new ApiError(409, 'NOT_ON_THE_WAY', 'Rerouting is only active while booking is on_the_way');
  }

  const carerLang = coords.lang || b.carer_language || 'en';
  const res = await requestBookingReroute(bookingUuid, coords.lat, coords.lng, Number(b.dest_lat), Number(b.dest_lng), {
    language: carerLang,
  });
  if (!res.ok) {
    throw new ApiError(429, 'REROUTE_RATE_LIMITED', `Reroute rate limited; try again in ${res.retryAfterSec}s`);
  }

  const route = res.route;
  const nowIso = new Date().toISOString();
  const prev = latestPoints.get(bookingUuid);
  const point: LiveLocationPoint = {
    lat: coords.lat,
    lng: coords.lng,
    heading: prev?.heading ?? null,
    speed: prev?.speed ?? null,
    accuracy: prev?.accuracy ?? null,
    updatedAt: nowIso,
  };
  latestPoints.set(bookingUuid, point);

  const straightDistKm = haversineKm(coords.lat, coords.lng, Number(b.dest_lat), Number(b.dest_lng));
  const payload = {
    bookingId: bookingUuid,
    status: b.status,
    carer: point,
    destination: {
      lat: Number(b.dest_lat),
      lng: Number(b.dest_lng),
      label: b.dest_label,
      area: b.dest_area,
      line1: b.dest_line1,
    },
    etaMinutes: route.etaMinutes,
    distanceKm: route.distanceKm,
    routePolyline: route.routePolyline,
    coordinates: route.coordinates,
    nextStep: route.nextStep,
    steps: route.steps,
    source: route.source,
    languageCode: route.languageCode,
    arriving: !!b.arriving_notified_at || straightDistKm <= ARRIVAL_RADIUS_KM,
    rerouted: true,
  };

  roomEmitter?.(bookingUuid, 'booking:location', payload);
  return payload;
}

/** Called when booking leaves 'on_the_way' (check-in, cancel, complete, expiry) — stops tracking & clears live location. */
export async function stopTrackingForBooking(
  bookingUuid: string,
  carerUserId: number | null,
  reason: 'checked_in' | 'cancelled' | 'completed' | 'expired' = 'checked_in',
) {
  latestPoints.delete(bookingUuid);
  lastLogAt.delete(bookingUuid);
  clearBookingRouteCache(bookingUuid);
  if (carerUserId !== null) {
    lastEmitAt.delete(`${bookingUuid}:${carerUserId}`);
    // DPDP privacy: clear carer live coordinates when tracking stops
    await exec(
      'UPDATE carer_profiles SET live_lat = NULL, live_lng = NULL, last_location_at = NULL WHERE user_id = :cid',
      { cid: carerUserId },
    ).catch(() => {});
  }
  roomEmitter?.(bookingUuid, 'booking:tracking_stopped', {
    bookingId: bookingUuid,
    reason,
    at: new Date().toISOString(),
  });
}

/** 90-day retention purge for carer_location_log. */
export async function purgeExpiredLocationLogs(retentionDays = 90): Promise<{ deleted: number }> {
  const res = await exec(
    'DELETE FROM carer_location_log WHERE created_at < UTC_TIMESTAMP() - INTERVAL :days DAY',
    { days: retentionDays },
  );
  return { deleted: res.affectedRows };
}

/** Test helper to clear in-memory tracking caches cleanly between tests. */
export function resetTrackingMemoryState() {
  latestPoints.clear();
  lastEmitAt.clear();
  lastLogAt.clear();
}
