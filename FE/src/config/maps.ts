/**
 * Map provider configuration.
 *
 * Production: set VITE_MAP_PROVIDER=google and VITE_GOOGLE_MAPS_KEY=<restricted key>
 *   (restrict key by HTTP referrer in Google Cloud Console; never hard-code keys).
 * Development (default): uses Leaflet + OpenStreetMap tiles to avoid Google Maps cost.
 */
export type MapProvider = 'google' | 'leaflet';

export const GOOGLE_MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined)?.trim() || '';

const rawProvider = ((import.meta.env.VITE_MAP_PROVIDER as string | undefined)?.trim().toLowerCase() || '');

export const MAP_PROVIDER: MapProvider =
  rawProvider === 'google' && GOOGLE_MAPS_KEY.length > 0
    ? 'google'
    : 'leaflet';

let googleLoadPromise: Promise<any> | null = null;
let authFailed = false;
const authFailureListeners = new Set<() => void>();

export function hasGoogleMapsAuthFailed(): boolean {
  return authFailed;
}

export function onGoogleMapsAuthFailure(listener: () => void): () => void {
  authFailureListeners.add(listener);
  if (authFailed) listener();
  return () => authFailureListeners.delete(listener);
}

/** Register global Google Maps auth failure hook once (never logs the API key). */
function ensureAuthFailureHandler() {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (w.__dhcGmAuthHookInstalled) return;
  w.__dhcGmAuthHookInstalled = true;
  const prev = typeof w.gm_authFailure === 'function' ? w.gm_authFailure : null;
  w.gm_authFailure = () => {
    authFailed = true;
    console.error(
      `[DailyHomeCare Maps] Google Maps authentication failed (gm_authFailure) on origin ${window.location.origin}. ` +
      'Look at the "Google Maps JavaScript API error: ..." line immediately above in this Console ' +
      '(e.g. BillingNotEnabledMapError, RefererNotAllowedMapError, ApiNotActivatedMapError, or InvalidKeyMapError).',
    );
    authFailureListeners.forEach((fn) => fn());
    prev?.();
  };
}

/** Dynamically loads the Google Maps JavaScript API once when MAP_PROVIDER === 'google'. */
export function loadGoogleMapsApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  ensureAuthFailureHandler();

  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google.maps);
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error('VITE_GOOGLE_MAPS_KEY is not set'));
  if (googleLoadPromise) return googleLoadPromise;

  googleLoadPromise = new Promise((resolve, reject) => {
    const finish = async () => {
      try {
        const gmaps = (window as any).google?.maps;
        if (!gmaps) {
          reject(new Error('Google Maps unavailable after script load'));
          return;
        }
        if (!gmaps.Map && typeof gmaps.importLibrary === 'function') {
          await gmaps.importLibrary('maps');
        }
        resolve(gmaps);
      } catch (err) {
        reject(err);
      }
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-google-maps-loader="1"]');
    if (existing) {
      if ((window as any).google?.maps) {
        finish();
      } else {
        existing.addEventListener('load', finish, { once: true });
        existing.addEventListener('error', () => reject(new Error('Google Maps script failed to load')), { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.dataset.googleMapsLoader = '1';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}&v=weekly&loading=async`;
    script.onload = finish;
    script.onerror = () => reject(new Error('Failed to load Google Maps JavaScript API'));
    document.head.appendChild(script);
  });

  return googleLoadPromise;
}

/** High-contrast dark Google Maps style for Carer Navigation Mode. */
export const GOOGLE_MAPS_DARK_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#1d2432' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1d2432' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#94a3b8' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#e2e8f0' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#64748b' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#172a28' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#334155' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#1e293b' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#cbd5e1' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#475569' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1e293b' }] },
  { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#f8fafc' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0f172a' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#475569' }] },
];

