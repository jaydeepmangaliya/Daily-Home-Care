import { env } from '../../config/env';
import { haversineKm } from '../../common/geo';

export interface RouteStep {
  instruction: string;
  distanceText: string;
  distanceMeters: number;
  maneuverType: string;
  modifier: string | null;
  startLocation: { lat: number; lng: number };
  endLocation: { lat: number; lng: number };
  polyline: string;
}

export type RoutesLanguageCode = 'en-IN' | 'hi-IN' | 'gu-IN';

/** Strict whitelist: app language -> Google Routes API languageCode (anything else -> 'en-IN'). */
export function mapAppLangToRoutesLanguageCode(lang?: string | null): RoutesLanguageCode {
  const norm = String(lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (norm === 'hi') return 'hi-IN';
  if (norm === 'gu') return 'gu-IN';
  return 'en-IN';
}

/** Localized fallback when Google/OSRM returns a step with empty instruction text. */
export function localizeManeuverFallback(maneuverRaw: string | null | undefined, languageCode: RoutesLanguageCode): string {
  const m = String(maneuverRaw ?? '').toLowerCase();
  const lang = languageCode === 'hi-IN' ? 'hi' : languageCode === 'gu-IN' ? 'gu' : 'en';
  const dict = {
    arrive: { en: 'Arrive at destination', hi: 'गंतव्य पर पहुँचें', gu: 'ગંતવ્ય પર પહોંચો' },
    depart: { en: 'Start driving', hi: 'चलना शुरू करें', gu: 'ડ્રાઇવિંગ શરૂ કરો' },
    uturn: { en: 'Make a U-turn', hi: 'यू-टर्न लें', gu: 'યુ-ટર્ન લો' },
    roundabout: { en: 'Take the roundabout', hi: 'गोलचक्कर से निकलें', gu: 'સર્કલ પરથી જાઓ' },
    left: { en: 'Turn left', hi: 'बाएँ मुड़ें', gu: 'ડાબે વળો' },
    right: { en: 'Turn right', hi: 'दाएँ मुड़ें', gu: 'જમણે વળો' },
    continue: { en: 'Continue straight', hi: 'सीधे चलते रहें', gu: 'સીધા આગળ વધો' },
  };
  if (m.includes('arrive')) return dict.arrive[lang];
  if (m.includes('depart')) return dict.depart[lang];
  if (m.includes('uturn') || m.includes('u-turn')) return dict.uturn[lang];
  if (m.includes('roundabout') || m.includes('rotary')) return dict.roundabout[lang];
  if (m.includes('left')) return dict.left[lang];
  if (m.includes('right')) return dict.right[lang];
  return dict.continue[lang];
}

export interface RouteResult {
  distanceKm: number;
  etaMinutes: number;
  routePolyline: string;
  coordinates: [number, number][];
  nextStep: string | null;
  steps: RouteStep[];
  source: 'google' | 'osrm' | 'fallback';
  languageCode: RoutesLanguageCode;
  computedAt: number;
}

export type RoutingProviderName = 'google' | 'osrm' | 'fallback';

const RECOMPUTE_INTERVAL_MS = 45_000; // Recompute at most every 45 s (within 30-60 s window)
const OFF_ROUTE_THRESHOLD_KM = 0.2;   // Recompute immediately if > 200 m off cached route
export const REROUTE_COOLDOWN_MS = 30_000; // Limit explicit reroutes to 1 per 30 s

const bookingRouteCache = new Map<string, RouteResult>();
const lastRerouteAt = new Map<string, number>();

/** Encode [lat, lng][] into a standard Google Encoded Polyline string. */
export function encodePolyline(coords: [number, number][]): string {
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  for (const [lat, lng] of coords) {
    const ilat = Math.round(lat * 1e5);
    const ilng = Math.round(lng * 1e5);
    out += encodeSigned(ilat - prevLat) + encodeSigned(ilng - prevLng);
    prevLat = ilat;
    prevLng = ilng;
  }
  return out;
}

function encodeSigned(val: number): string {
  let s = val < 0 ? ~(val << 1) : val << 1;
  let str = '';
  while (s >= 0x20) {
    str += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
    s >>= 5;
  }
  str += String.fromCharCode(s + 63);
  return str;
}

/** Decode a standard Google Encoded Polyline string into [lat, lng][]. */
export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b = 0;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    coords.push([lat / 1e5, lng / 1e5]);
  }
  return coords;
}

/** Minimum distance in km from point (lat, lng) to any segment of a polyline. */
export function distanceFromPolylineKm(lat: number, lng: number, polyline: [number, number][]): number {
  if (polyline.length === 0) return Infinity;
  if (polyline.length === 1) return haversineKm(lat, lng, polyline[0][0], polyline[0][1]);
  let minKm = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const [aLat, aLng] = polyline[i];
    const [bLat, bLng] = polyline[i + 1];
    const dx = bLat - aLat;
    const dy = bLng - aLng;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((lat - aLat) * dx + (lng - aLng) * dy) / lenSq));
    const projLat = aLat + t * dx;
    const projLng = aLng + t * dy;
    const d = haversineKm(lat, lng, projLat, projLng);
    if (d < minKm) minKm = d;
  }
  return minKm;
}

/**
 * Deterministic ETA & route fallback when external API fails or no key is configured:
 * straight-line distance × 1.4 / 20 km/h.
 */
export function computeFallbackRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  languageCode: RoutesLanguageCode = 'en-IN',
): RouteResult {
  const straightKm = haversineKm(fromLat, fromLng, toLat, toLng);
  const roadEstimateKm = Math.max(0.05, Number((straightKm * 1.4).toFixed(2)));
  const etaMinutes = Math.max(1, Math.round((roadEstimateKm / 20) * 60));
  const coordinates: [number, number][] = [[fromLat, fromLng], [toLat, toLng]];
  const poly = encodePolyline(coordinates);
  const distMeters = Math.max(50, Math.round(roadEstimateKm * 1000));
  const instr = localizeManeuverFallback('depart', languageCode);
  return {
    distanceKm: roadEstimateKm,
    etaMinutes,
    routePolyline: poly,
    coordinates,
    nextStep: `${instr} (${formatStepDist(distMeters)})`,
    steps: [{
      instruction: instr,
      distanceText: formatStepDist(distMeters),
      distanceMeters: distMeters,
      maneuverType: 'depart',
      modifier: null,
      startLocation: { lat: fromLat, lng: fromLng },
      endLocation: { lat: toLat, lng: toLng },
      polyline: poly,
    }],
    source: 'fallback',
    languageCode,
    computedAt: Date.now(),
  };
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatStepDist(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
}

async function fetchGoogleDirections(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  apiKey: string,
  languageCode: RoutesLanguageCode,
): Promise<RouteResult | null> {
  // Use Google Routes API v2 with explicit languageCode, regionCode 'IN', and METRIC units
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,' +
        'routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction,' +
        'routes.legs.steps.startLocation,routes.legs.steps.endLocation,routes.legs.steps.polyline.encodedPolyline',
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: fromLat, longitude: fromLng } } },
      destination: { location: { latLng: { latitude: toLat, longitude: toLng } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
      languageCode,
      regionCode: 'IN',
      units: 'METRIC',
    }),
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  const route = json?.routes?.[0];
  if (!route) return null;

  const leg = route.legs?.[0];
  const poly: string = route.polyline?.encodedPolyline ?? '';
  const coordinates = poly ? decodePolyline(poly) : [[fromLat, fromLng], [toLat, toLng]] as [number, number][];
  const distMetersTotal = Number(route.distanceMeters ?? 0);
  const durationSec = Number(String(route.duration ?? '60s').replace(/s$/, '')) || 60;
  const distanceKm = Math.max(0.05, Number((distMetersTotal / 1000).toFixed(2)));
  const etaMinutes = Math.max(1, Math.round(durationSec / 60));

  const steps: RouteStep[] = (leg?.steps ?? []).slice(0, 25).map((s: any) => {
    const startLat = Number(s.startLocation?.latLng?.latitude ?? fromLat);
    const startLng = Number(s.startLocation?.latLng?.longitude ?? fromLng);
    const endLat = Number(s.endLocation?.latLng?.latitude ?? toLat);
    const endLng = Number(s.endLocation?.latLng?.longitude ?? toLng);
    const dMeters = Math.max(0, Math.round(Number(s.distanceMeters ?? 0)));
    const maneuverRaw = String(s.navigationInstruction?.maneuver ?? 'STRAIGHT').toLowerCase();
    const rawInstr = stripHtml(String(s.navigationInstruction?.instructions ?? ''));
    const instruction = rawInstr || localizeManeuverFallback(maneuverRaw, languageCode);
    const stepPoly =
      String(s.polyline?.encodedPolyline ?? '') || encodePolyline([[startLat, startLng], [endLat, endLng]]);
    return {
      instruction,
      distanceText: formatStepDist(dMeters),
      distanceMeters: dMeters,
      maneuverType: maneuverRaw,
      modifier: maneuverRaw.includes('left') ? 'left' : maneuverRaw.includes('right') ? 'right' : null,
      startLocation: { lat: startLat, lng: startLng },
      endLocation: { lat: endLat, lng: endLng },
      polyline: stepPoly,
    };
  });

  const first = steps[0];
  return {
    distanceKm,
    etaMinutes,
    routePolyline: poly || encodePolyline(coordinates),
    coordinates,
    nextStep: first ? `${first.instruction}${first.distanceText ? ` (${first.distanceText})` : ''}` : null,
    steps,
    source: 'google',
    languageCode,
    computedAt: Date.now(),
  };
}

async function fetchOsrmDirections(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  languageCode: RoutesLanguageCode,
): Promise<RouteResult | null> {
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'DailyHomeCare/1.0 (live-tracking)' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  const route = json?.routes?.[0];
  const coords: [number, number][] = Array.isArray(route?.geometry?.coordinates)
    ? route.geometry.coordinates.map((pt: [number, number]) => [Number(pt[1]), Number(pt[0])])
    : [];
  if (coords.length < 2) return null;

  const distanceKm = Math.max(0.05, Number(((route.distance ?? 0) / 1000).toFixed(2)));
  const etaMinutes = Math.max(1, Math.round((route.duration ?? 60) / 60));
  const rawSteps: any[] = route.legs?.[0]?.steps ?? [];
  const steps: RouteStep[] = rawSteps
    .filter((s, idx) => idx === rawSteps.length - 1 || (s.distance ?? 0) >= 15)
    .slice(0, 25)
    .map((step: any) => {
      const road = step.name && String(step.name).trim() ? `onto ${String(step.name).trim()}` : '';
      const mod = step.maneuver?.modifier ? String(step.maneuver.modifier) : null;
      const type = step.maneuver?.type ? String(step.maneuver.type) : 'continue';
      const distMeters = Math.max(0, Math.round(Number(step.distance ?? 0)));
      const distanceText = typeof step.distance === 'number' ? formatStepDist(step.distance) : '';
      let instruction = `Continue ${road}`.trim();
      if (type === 'arrive') instruction = 'Arrive at patient destination';
      else if (type === 'depart') instruction = `Head ${mod || 'forward'} ${road}`.replace(/\s+/g, ' ').trim();
      else if (type === 'turn') instruction = `Turn ${mod || 'ahead'} ${road}`.replace(/\s+/g, ' ').trim();
      else if (type === 'roundabout' || type === 'rotary') instruction = `Take roundabout ${road}`.replace(/\s+/g, ' ').trim();

      const stepCoords: [number, number][] = Array.isArray(step.geometry?.coordinates) && step.geometry.coordinates.length > 0
        ? step.geometry.coordinates.map((pt: [number, number]) => [Number(pt[1]), Number(pt[0])])
        : Array.isArray(step.maneuver?.location)
          ? [[Number(step.maneuver.location[1]), Number(step.maneuver.location[0])]]
          : [[fromLat, fromLng]];
      const startPt = stepCoords[0];
      const endPt = stepCoords[stepCoords.length - 1];

      return {
        instruction,
        distanceText,
        distanceMeters: distMeters,
        maneuverType: type,
        modifier: mod,
        startLocation: { lat: startPt[0], lng: startPt[1] },
        endLocation: { lat: endPt[0], lng: endPt[1] },
        polyline: encodePolyline(stepCoords.length >= 2 ? stepCoords : [startPt, endPt]),
      };
    });
  const first = steps[0];
  return {
    distanceKm,
    etaMinutes,
    routePolyline: encodePolyline(coords),
    coordinates: coords,
    nextStep: first ? `${first.instruction}${first.distanceText && first.maneuverType !== 'arrive' ? ` (${first.distanceText})` : ''}` : null,
    steps,
    source: 'osrm',
    languageCode,
    computedAt: Date.now(),
  };
}

/**
 * Swappable routing provider (Google Routes API v2 -> OSRM -> straight-line × 1.4 / 20 km/h fallback).
 * Caches per (booking, languageCode) for 45 s unless the carer strays > 200 m off the cached route.
 */
export async function getOrComputeBookingRoute(
  bookingUuid: string,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  opts?: { provider?: RoutingProviderName; googleKey?: string; force?: boolean; language?: string | null },
): Promise<RouteResult> {
  const languageCode = mapAppLangToRoutesLanguageCode(opts?.language);
  const cacheKey = `${bookingUuid}:${languageCode}`;
  const cached = bookingRouteCache.get(cacheKey);
  if (cached && !opts?.force) {
    const ageMs = Date.now() - cached.computedAt;
    const offRouteKm = distanceFromPolylineKm(fromLat, fromLng, cached.coordinates);
    if (ageMs < RECOMPUTE_INTERVAL_MS && offRouteKm <= OFF_ROUTE_THRESHOLD_KM) {
      const remainingStraight = haversineKm(fromLat, fromLng, toLat, toLng);
      const remainingKm = Math.max(0.05, Number(Math.min(cached.distanceKm, remainingStraight * 1.4).toFixed(2)));
      const remainingMin = Math.max(1, Math.round((remainingKm / 20) * 60));
      return { ...cached, distanceKm: remainingKm, etaMinutes: Math.min(cached.etaMinutes, remainingMin) };
    }
  }

  const googleKey = opts?.googleKey ?? env.GOOGLE_MAPS_KEY;
  const provider: RoutingProviderName =
    opts?.provider ?? env.ROUTING_PROVIDER ?? (googleKey ? 'google' : (env.NODE_ENV === 'test' ? 'fallback' : 'osrm'));

  let result: RouteResult | null = null;
  try {
    if (provider === 'google' && googleKey) {
      result = await fetchGoogleDirections(fromLat, fromLng, toLat, toLng, googleKey, languageCode);
    } else if (provider === 'osrm' && env.NODE_ENV !== 'test') {
      result = await fetchOsrmDirections(fromLat, fromLng, toLat, toLng, languageCode);
    }
  } catch {
    result = null;
  }

  const finalResult = result ?? computeFallbackRoute(fromLat, fromLng, toLat, toLng, languageCode);
  bookingRouteCache.set(cacheKey, finalResult);
  return finalResult;
}

/**
 * Explicit reroute requested by navigation mode when the carer is >50 m off route for 10 s.
 * Rate-limited to 1 reroute per 30 s per booking to control API cost.
 */
export async function requestBookingReroute(
  bookingUuid: string,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  opts?: { provider?: RoutingProviderName; googleKey?: string; nowMs?: number; language?: string | null },
): Promise<{ ok: true; route: RouteResult } | { ok: false; retryAfterSec: number }> {
  const now = opts?.nowMs ?? Date.now();
  const prev = lastRerouteAt.get(bookingUuid) ?? 0;
  const elapsed = now - prev;
  if (prev > 0 && elapsed < REROUTE_COOLDOWN_MS) {
    return { ok: false, retryAfterSec: Math.ceil((REROUTE_COOLDOWN_MS - elapsed) / 1000) };
  }
  lastRerouteAt.set(bookingUuid, now);
  const route = await getOrComputeBookingRoute(bookingUuid, fromLat, fromLng, toLat, toLng, {
    provider: opts?.provider,
    googleKey: opts?.googleKey,
    language: opts?.language,
    force: true,
  });
  return { ok: true, route };
}

export function clearBookingRouteCache(bookingUuid: string) {
  for (const key of Array.from(bookingRouteCache.keys())) {
    if (key === bookingUuid || key.startsWith(`${bookingUuid}:`)) {
      bookingRouteCache.delete(key);
    }
  }
  lastRerouteAt.delete(bookingUuid);
}

export function clearAllRouteCaches() {
  bookingRouteCache.clear();
  lastRerouteAt.clear();
}
