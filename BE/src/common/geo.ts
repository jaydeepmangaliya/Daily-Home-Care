const EARTH_KM_PER_DEG = 111.32;

export interface BoundingBox { minLat: number; maxLat: number; minLng: number; maxLng: number }

/** A square around a point. A cheap pre-filter before the exact distance is calculated. */
export function boundingBox(lat: number, lng: number, km: number): BoundingBox {
  const dLat = km / EARTH_KM_PER_DEG;
  const dLng = km / (EARTH_KM_PER_DEG * Math.cos((lat * Math.PI) / 180));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Haversine distance in km. Used for tests and as a reference for the SQL ST_Distance_Sphere result. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0088;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Rough travel time when no maps provider is configured: road factor 1.35, 22 km/h in-city, 48 km/h intercity (>25 km), min 5 min. */
export function estimateTravelMinutes(km: number): number {
  const speedKmh = km > 25 ? 48 : 20;
  const factor = km > 25 ? 1.25 : 1.4;
  return Math.max(5, Math.ceil(((km * factor) / speedKmh) * 60));
}

export const isValidLatLng = (lat: number, lng: number) =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/** Bounding box for India (mainland + islands). */
export const isWithinIndia = (lat: number, lng: number) =>
  isValidLatLng(lat, lng) && lat >= 6.5 && lat <= 37.6 && lng >= 68.0 && lng <= 97.5;
