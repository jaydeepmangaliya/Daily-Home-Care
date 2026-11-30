import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../../common/errors';
import { haversineKm, isValidLatLng, isWithinIndia } from '../../common/geo';
import { env } from '../../config/env';
import { one, query } from '../../db/pool';

export const locationRouter = Router();

// Reference Indian cities/towns used for instant search matches and offline reverse-geocode fallback (within 15 km only).
const REFERENCE_PLACES: [string, string, number, number][] = [
  ['Porbandar', 'Gujarat', 21.6417, 69.6293],
  ['Bhanvad', 'Gujarat', 21.9298, 69.7807],
  ['Khambhalia', 'Gujarat', 22.2016, 69.6542],
  ['Dwarka', 'Gujarat', 22.2442, 68.9685],
  ['Jamnagar', 'Gujarat', 22.4707, 70.0577],
  ['Junagadh', 'Gujarat', 21.5222, 70.4579],
  ['Veraval', 'Gujarat', 20.9077, 70.3679],
  ['Rajkot', 'Gujarat', 22.3039, 70.8022],
  ['Gondal', 'Gujarat', 21.9619, 70.7923],
  ['Jetpur', 'Gujarat', 21.7548, 70.6235],
  ['Morbi', 'Gujarat', 22.8173, 70.8377],
  ['Amreli', 'Gujarat', 21.6015, 71.2204],
  ['Bhavnagar', 'Gujarat', 21.7645, 72.1519],
  ['Mahuva', 'Gujarat', 21.0922, 71.7705],
  ['Botad', 'Gujarat', 22.1704, 71.6664],
  ['Surendranagar', 'Gujarat', 22.7284, 71.637],
  ['Ahmedabad', 'Gujarat', 23.0225, 72.5714],
  ['Gandhinagar', 'Gujarat', 23.2156, 72.6369],
  ['Vadodara', 'Gujarat', 22.3072, 73.1812],
  ['Surat', 'Gujarat', 21.1702, 72.8311],
  ['Anand', 'Gujarat', 22.5645, 72.9289],
  ['Nadiad', 'Gujarat', 22.6916, 72.8634],
  ['Bharuch', 'Gujarat', 21.7051, 72.9959],
  ['Navsari', 'Gujarat', 20.9467, 72.952],
  ['Valsad', 'Gujarat', 20.5992, 72.9342],
  ['Vapi', 'Gujarat', 20.3893, 72.9106],
  ['Bhuj', 'Gujarat', 23.242, 69.6669],
  ['Gandhidham', 'Gujarat', 23.0753, 70.1337],
  ['Mehsana', 'Gujarat', 23.588, 72.3693],
  ['Patan', 'Gujarat', 23.8493, 72.1266],
  ['Palanpur', 'Gujarat', 24.1724, 72.4346],
  ['Mumbai', 'Maharashtra', 19.076, 72.8777],
  ['Pune', 'Maharashtra', 18.5204, 73.8567],
  ['Bengaluru', 'Karnataka', 12.9716, 77.5946],
  ['Delhi', 'Delhi', 28.6139, 77.209],
  ['Hyderabad', 'Telangana', 17.385, 78.4867],
  ['Chennai', 'Tamil Nadu', 13.0827, 80.2707],
  ['Jaipur', 'Rajasthan', 26.9124, 75.7873],
  ['Indore', 'Madhya Pradesh', 22.7196, 75.8577],
];

interface GeoResult {
  area: string | null;
  street?: string | null;
  city: string;
  state: string;
  pincode: string | null;
  displayName: string;
  lat: number;
  lng: number;
  manualFallback?: boolean;
}

const reverseCache = new Map<string, { exp: number; val: GeoResult }>();
const searchCache = new Map<string, { exp: number; val: GeoResult[] }>();
const geocodeCache = new Map<string, { exp: number; val: { lat: number; lng: number; city: string; state: string } }>();
const CACHE_TTL_MS = 60 * 60 * 1000;

export async function checkServiceable(lat: number, lng: number) {
  const [carerRow, activeCities] = await Promise.all([
    one<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM carer_profiles cp
       JOIN users u ON u.id = cp.user_id AND u.status = 'active'
       WHERE cp.verification_status = 'approved'
         AND ST_Distance_Sphere(POINT(cp.home_lng, cp.home_lat), POINT(:lng, :lat)) / 1000 <= LEAST(cp.service_radius_km, :maxKm)`,
      { lat, lng, maxKm: env.MAX_SEARCH_KM },
    ),
    query<{ id: number; name: string; center_lat: number; center_lng: number; default_radius_km: number }>(
      'SELECT id, name, center_lat, center_lng, default_radius_km FROM cities WHERE is_active = 1',
    ),
  ]);
  const nearbyCarersCount = Number(carerRow?.n ?? 0);
  const inActiveCity = activeCities.some(
    (c) => haversineKm(lat, lng, Number(c.center_lat), Number(c.center_lng)) <= Math.max(Number(c.default_radius_km), 15),
  );
  return {
    serviceable: nearbyCarersCount > 0 || inActiveCity,
    nearbyCarersCount,
    inActiveCity,
  };
}

/** Curated Indian states and major cities (merged with active DB cities for State -> City dropdowns). */
export const INDIAN_STATES_CITIES: Record<string, string[]> = {
  'Gujarat': ['Rajkot', 'Ahmedabad', 'Surat', 'Vadodara', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Gandhinagar', 'Porbandar', 'Bhanvad', 'Morbi', 'Anand', 'Nadiad', 'Bhuj', 'Gandhidham', 'Bharuch', 'Navsari', 'Valsad', 'Vapi', 'Mehsana', 'Gondal', 'Jetpur', 'Amreli', 'Surendranagar', 'Veraval', 'Dwarka', 'Khambhalia'],
  'Maharashtra': ['Mumbai', 'Pune', 'Nagpur', 'Nashik', 'Thane', 'Aurangabad', 'Solapur', 'Kolhapur'],
  'Rajasthan': ['Jaipur', 'Udaipur', 'Jodhpur', 'Kota', 'Ajmer', 'Bikaner'],
  'Karnataka': ['Bengaluru', 'Mysuru', 'Mangaluru', 'Hubballi', 'Belagavi'],
  'Delhi': ['New Delhi', 'Delhi'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem'],
  'Telangana': ['Hyderabad', 'Warangal', 'Nizamabad'],
  'Andhra Pradesh': ['Visakhapatnam', 'Vijayawada', 'Guntur', 'Tirupati'],
  'Madhya Pradesh': ['Indore', 'Bhopal', 'Jabalpur', 'Gwalior', 'Ujjain'],
  'Uttar Pradesh': ['Lucknow', 'Noida', 'Ghaziabad', 'Kanpur', 'Agra', 'Varanasi', 'Prayagraj'],
  'West Bengal': ['Kolkata', 'Howrah', 'Siliguri', 'Durgapur'],
  'Kerala': ['Kochi', 'Thiruvananthapuram', 'Kozhikode', 'Thrissur'],
  'Punjab': ['Chandigarh', 'Ludhiana', 'Amritsar', 'Jalandhar'],
  'Haryana': ['Gurugram', 'Faridabad', 'Panipat', 'Ambala'],
  'Bihar': ['Patna', 'Gaya', 'Muzaffarpur'],
  'Odisha': ['Bhubaneswar', 'Cuttack', 'Puri'],
  'Assam': ['Guwahati', 'Dibrugarh', 'Silchar'],
  'Goa': ['Panaji', 'Margao', 'Vasco da Gama'],
};

function fallbackByCoords(lat: number, lng: number): GeoResult {
  const nearest = REFERENCE_PLACES
    .map(([city, state, clat, clng]) => ({ city, state, d: haversineKm(lat, lng, clat, clng) }))
    .sort((a, b) => a.d - b.d)[0];
  if (nearest && nearest.d <= 15) {
    return {
      area: nearest.city,
      street: null,
      city: nearest.city,
      state: nearest.state,
      pincode: null,
      displayName: `${nearest.city}, ${nearest.state}`,
      lat,
      lng,
      manualFallback: true,
    };
  }
  return {
    area: null,
    street: null,
    city: `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
    state: '',
    pincode: null,
    displayName: `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
    lat,
    lng,
    manualFallback: true,
  };
}

async function lookupGoogleReverse(lat: number, lng: number): Promise<GeoResult | null> {
  if (!env.GOOGLE_MAPS_KEY || env.NODE_ENV === 'test') return null;
  const j: any = await fetchJson(
    `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(env.GOOGLE_MAPS_KEY)}`,
  );
  if (j?.status !== 'OK' || !Array.isArray(j.results) || j.results.length === 0) return null;
  const comps: any[] = j.results[0].address_components ?? [];
  const get = (...types: string[]) =>
    comps.find((c) => types.some((t) => Array.isArray(c.types) && c.types.includes(t)))?.long_name?.trim() || '';
  const route = get('route');
  const sublocality = get('sublocality_level_1', 'sublocality', 'neighborhood');
  const city = get('locality', 'administrative_area_level_2');
  const state = get('administrative_area_level_1');
  const rawPin = get('postal_code');
  const pincode = /^\d{6}$/.test(rawPin) ? rawPin : null;
  const street = [route, sublocality].filter(Boolean).join(', ') || null;
  const area = sublocality || route || city || null;
  if (!city && !area) return null;
  const cleanCity = city || area!;
  return {
    area,
    street,
    city: cleanCity,
    state,
    pincode,
    displayName: state ? `${cleanCity}, ${state}` : cleanCity,
    lat,
    lng,
    manualFallback: false,
  };
}

async function fetchJson(url: string, headers: Record<string, string> = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupBigDataCloud(lat: number, lng: number): Promise<GeoResult | null> {
  const j: any = await fetchJson(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`,
  );
  if (!j) return null;
  const city = (j.city || j.locality || '').trim();
  const area = (j.locality || city || '').trim() || null;
  const state = (j.principalSubdivision || '').trim();
  const pincode = typeof j.postcode === 'string' && /^\d{6}$/.test(j.postcode.trim()) ? j.postcode.trim() : null;
  if (!city) return null;
  return {
    area,
    city,
    state,
    pincode,
    displayName: state ? `${city}, ${state}` : city,
    lat,
    lng,
  };
}

async function lookupNominatim(lat: number, lng: number): Promise<GeoResult | null> {
  const j: any = await fetchJson(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=en&zoom=14`,
    { 'User-Agent': 'DailyHomeCare/1.0 (contact@dailyhomecare.in)' },
  );
  if (!j?.address) return null;
  const a = j.address;
  const city = (a.city || a.town || a.village || a.state_district || a.county || '').trim();
  const area = (a.suburb || a.neighbourhood || a.city_district || a.town || a.village || city || '').trim() || null;
  const state = (a.state || '').trim();
  const pincode = typeof a.postcode === 'string' && /^\d{6}$/.test(a.postcode.trim()) ? a.postcode.trim() : null;
  if (!city && !area) return null;
  const cleanCity = city || area!;
  return {
    area,
    city: cleanCity,
    state,
    pincode,
    displayName: state ? `${cleanCity}, ${state}` : cleanCity,
    lat,
    lng,
  };
}

export async function reverseGeocode(lat: number, lng: number): Promise<GeoResult> {
  // Cache by rounded coordinates (~11 m grid) to control geocoding cost
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = reverseCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;

  // Priority: Google Geocoding (if key set) -> BigDataCloud -> Nominatim -> manual fallback (never blocks user)
  const result =
    (await lookupGoogleReverse(lat, lng)) ??
    (await lookupBigDataCloud(lat, lng)) ??
    (await lookupNominatim(lat, lng));
  if (result) {
    reverseCache.set(key, { exp: Date.now() + CACHE_TTL_MS, val: { ...result, manualFallback: false } });
    return { ...result, manualFallback: false };
  }
  return fallbackByCoords(lat, lng);
}

/** Clear reverse/geocode caches (used in tests). */
export function clearLocationCaches() {
  reverseCache.clear();
  geocodeCache.clear();
  searchCache.clear();
}

// GET /api/v1/location/states-cities — Indian states + cities merged with active launch cities
locationRouter.get('/states-cities', asyncHandler(async (_req, res) => {
  const activeDbCities = await query<{ id: number; name: string; state: string; center_lat: number; center_lng: number; default_radius_km: number }>(
    'SELECT id, name, state, center_lat, center_lng, default_radius_km FROM cities WHERE is_active = 1 ORDER BY name ASC',
  );
  const activeByKey = new Map(activeDbCities.map((c) => [`${c.state.toLowerCase()}|${c.name.toLowerCase()}`, c]));

  const statesMap = new Map<string, Array<{ name: string; isActive: boolean; lat?: number; lng?: number }>>();
  for (const [state, cityNames] of Object.entries(INDIAN_STATES_CITIES)) {
    statesMap.set(
      state,
      cityNames.map((name) => {
        const db = activeByKey.get(`${state.toLowerCase()}|${name.toLowerCase()}`);
        return {
          name,
          isActive: !!db,
          ...(db ? { lat: Number(db.center_lat), lng: Number(db.center_lng) } : {}),
        };
      }),
    );
  }
  // Ensure any active DB city not already in the curated list is also included
  for (const c of activeDbCities) {
    const list = statesMap.get(c.state) ?? [];
    if (!list.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) {
      list.unshift({ name: c.name, isActive: true, lat: Number(c.center_lat), lng: Number(c.center_lng) });
    }
    statesMap.set(c.state, list);
  }

  const states = Array.from(statesMap.entries()).map(([state, cities]) => ({ state, cities }));
  res.json({ data: { states } });
}));

// GET /api/v1/location/geocode?city=Rajkot&state=Gujarat — center map on chosen City, State
locationRouter.get('/geocode', asyncHandler(async (req, res) => {
  const q = z.object({
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().min(2).max(80),
  }).parse(req.query);

  const cacheKey = `${q.city.toLowerCase()}|${q.state.toLowerCase()}`;
  let coords = geocodeCache.get(cacheKey)?.val ?? null;

  // 1. Check active cities table first
  if (!coords) {
    const dbCity = await one<any>(
      'SELECT name, state, center_lat, center_lng FROM cities WHERE LOWER(name) = LOWER(:city) AND LOWER(state) = LOWER(:state) LIMIT 1',
      { city: q.city, state: q.state },
    );
    if (dbCity) {
      coords = { lat: Number(dbCity.center_lat), lng: Number(dbCity.center_lng), city: dbCity.name, state: dbCity.state };
    }
  }

  // 2. Check curated reference coordinates (instant, zero cost)
  if (!coords) {
    const ref = REFERENCE_PLACES.find(
      ([c, s]) => c.toLowerCase() === q.city.toLowerCase() && s.toLowerCase() === q.state.toLowerCase(),
    );
    if (ref) {
      coords = { lat: ref[2], lng: ref[3], city: ref[0], state: ref[1] };
    }
  }

  // 3. Google Geocoding API (if configured)
  if (!coords && env.GOOGLE_MAPS_KEY && env.NODE_ENV !== 'test') {
    const g: any = await fetchJson(
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(`${q.city}, ${q.state}, India`)}&key=${encodeURIComponent(env.GOOGLE_MAPS_KEY)}`,
    );
    const loc = g?.results?.[0]?.geometry?.location;
    if (g?.status === 'OK' && loc && isWithinIndia(Number(loc.lat), Number(loc.lng))) {
      coords = { lat: Number(loc.lat), lng: Number(loc.lng), city: q.city, state: q.state };
    }
  }

  // 4. OpenStreetMap Nominatim fallback
  if (!coords) {
    const nom = await searchNominatim(`${q.city}, ${q.state}, India`);
    if (nom[0] && isWithinIndia(nom[0].lat, nom[0].lng)) {
      coords = { lat: nom[0].lat, lng: nom[0].lng, city: q.city, state: q.state };
    }
  }

  if (!coords) {
    throw new ApiError(404, 'CITY_NOT_FOUND', `Could not locate ${q.city}, ${q.state}`);
  }

  geocodeCache.set(cacheKey, { exp: Date.now() + CACHE_TTL_MS, val: coords });
  const svc = await checkServiceable(coords.lat, coords.lng);
  res.json({ data: { ...coords, ...svc } });
}));

// GET /api/v1/location/reverse?lat=21.9250&lng=69.7719
locationRouter.get('/reverse', asyncHandler(async (req, res) => {
  const q = z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  }).parse(req.query);
  if (!isValidLatLng(q.lat, q.lng)) throw new ApiError(400, 'LOCATION_INVALID', 'Invalid coordinates');

  const geo = await reverseGeocode(q.lat, q.lng);
  const svc = await checkServiceable(q.lat, q.lng);
  res.json({ data: { ...geo, source: 'gps', ...svc } });
}));

function isPrivateIp(ip: string | undefined): boolean {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/, '');
  return (
    clean === '::1' ||
    clean === '127.0.0.1' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(clean)
  );
}

// GET /api/v1/location/detect — approximate IP fallback when GPS is not yet granted.
locationRouter.get('/detect', asyncHandler(async (req, res) => {
  const clientIp = (req.ip || '').replace(/^::ffff:/, '');
  const lookupUrl = isPrivateIp(clientIp) ? 'https://ipwho.is/' : `https://ipwho.is/${encodeURIComponent(clientIp)}`;
  const j: any = await fetchJson(lookupUrl, {}, 3500);
  if (j?.success && j.city && typeof j.latitude === 'number' && typeof j.longitude === 'number') {
    const svc = await checkServiceable(j.latitude, j.longitude);
    return res.json({
      data: {
        detected: true,
        area: j.city,
        city: j.city,
        state: j.region || '',
        pincode: j.postal || null,
        displayName: j.region ? `${j.city}, ${j.region}` : j.city,
        lat: j.latitude,
        lng: j.longitude,
        source: 'ip',
        ...svc,
      },
    });
  }

  res.json({ data: { detected: false, serviceable: false, nearbyCarersCount: 0 } });
}));

async function searchPhoton(q: string): Promise<GeoResult[]> {
  const j: any = await fetchJson(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en&bbox=68.0,6.5,97.5,37.2`,
    {},
    3500,
  );
  if (!Array.isArray(j?.features)) return [];
  const out: GeoResult[] = [];
  for (const f of j.features) {
    const coords = f?.geometry?.coordinates;
    const p = f?.properties;
    if (!Array.isArray(coords) || coords.length < 2 || !p) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!isValidLatLng(lat, lng)) continue;
    if (p.countrycode && String(p.countrycode).toUpperCase() !== 'IN') continue;
    const name = String(p.name || p.city || p.locality || '').trim();
    const city = String(p.city || p.county || p.district || name || '').trim();
    const state = String(p.state || '').trim();
    const pincode = typeof p.postcode === 'string' && /^\d{6}$/.test(p.postcode.trim()) ? p.postcode.trim() : null;
    if (!city && !name) continue;
    const area = name && name.toLowerCase() !== city.toLowerCase() ? name : city;
    const parts = [area, area.toLowerCase() !== city.toLowerCase() ? city : '', state].filter(Boolean);
    out.push({
      area,
      city: city || name,
      state,
      pincode,
      displayName: parts.join(', '),
      lat,
      lng,
    });
  }
  return out;
}

async function searchNominatim(q: string): Promise<GeoResult[]> {
  const j: any = await fetchJson(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&addressdetails=1&limit=6&accept-language=en&q=${encodeURIComponent(q)}`,
    { 'User-Agent': 'DailyHomeCare/1.0 (contact@dailyhomecare.in)' },
    3500,
  );
  if (!Array.isArray(j)) return [];
  const out: GeoResult[] = [];
  for (const item of j) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!isValidLatLng(lat, lng)) continue;
    const a = item.address || {};
    const city = String(a.city || a.town || a.village || a.state_district || a.county || item.name || '').trim();
    const area = String(a.suburb || a.neighbourhood || a.road || a.town || a.village || item.name || city || '').trim();
    const state = String(a.state || '').trim();
    const pincode = typeof a.postcode === 'string' && /^\d{6}$/.test(a.postcode.trim()) ? a.postcode.trim() : null;
    if (!city && !area) continue;
    const cleanCity = city || area;
    const parts = [area, area.toLowerCase() !== cleanCity.toLowerCase() ? cleanCity : '', state].filter(Boolean);
    out.push({
      area: area || cleanCity,
      city: cleanCity,
      state,
      pincode,
      displayName: parts.join(', '),
      lat,
      lng,
    });
  }
  return out;
}

function matchReferencePlaces(q: string): GeoResult[] {
  const norm = q.trim().toLowerCase();
  if (!norm) return [];
  return REFERENCE_PLACES
    .filter(([city, state]) => city.toLowerCase().includes(norm) || `${city}, ${state}`.toLowerCase().includes(norm))
    .sort((a, b) => {
      const aStarts = a[0].toLowerCase().startsWith(norm) ? 0 : 1;
      const bStarts = b[0].toLowerCase().startsWith(norm) ? 0 : 1;
      return aStarts - bStarts;
    })
    .slice(0, 6)
    .map(([city, state, lat, lng]) => ({
      area: city,
      city,
      state,
      pincode: null,
      displayName: `${city}, ${state}`,
      lat,
      lng,
    }));
}

function dedupePlaces(list: GeoResult[]): GeoResult[] {
  const res: GeoResult[] = [];
  for (const p of list) {
    const dup = res.some(
      (e) =>
        e.displayName.toLowerCase() === p.displayName.toLowerCase() ||
        (e.city.toLowerCase() === p.city.toLowerCase() && (e.area || '').toLowerCase() === (p.area || '').toLowerCase() && haversineKm(e.lat, e.lng, p.lat, p.lng) < 4),
    );
    if (!dup) res.push(p);
    if (res.length >= 6) break;
  }
  return res;
}

// GET /api/v1/location/search?q=Porbandar — search any city, locality, or pincode in India (for booking for family/others).
locationRouter.get('/search', asyncHandler(async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2).max(100) }).parse(req.query);
  const key = q.toLowerCase();

  let places: GeoResult[] | undefined;
  const hit = searchCache.get(key);
  if (hit && hit.exp > Date.now()) {
    places = hit.val;
  } else {
    const local = matchReferencePlaces(q);
    let remote = await searchPhoton(q);
    if (remote.length === 0) remote = await searchNominatim(q);
    places = dedupePlaces([...local, ...remote]);
    if (remote.length > 0) {
      searchCache.set(key, { exp: Date.now() + CACHE_TTL_MS, val: places });
    }
  }

  const enriched = await Promise.all(
    places.map(async (p) => ({
      ...p,
      ...(await checkServiceable(p.lat, p.lng)),
    })),
  );
  res.json({ data: enriched });
}));
