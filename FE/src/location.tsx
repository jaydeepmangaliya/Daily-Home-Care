import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';

export interface LiveLocation {
  area: string | null;
  city: string;
  state: string;
  pincode: string | null;
  displayName: string;
  lat: number;
  lng: number;
  source: 'gps' | 'ip' | 'manual';
  serviceable: boolean;
  nearbyCarersCount?: number;
}

interface LocationCtx {
  location: LiveLocation | null;
  status: 'detecting' | 'ready' | 'denied' | 'unavailable';
  error: string;
  detectLiveGps: () => Promise<LiveLocation | null>;
  setManualLocation: (loc: Omit<LiveLocation, 'source'>) => void;
}

const Ctx = createContext<LocationCtx | null>(null);
const CACHE_KEY = 'dhc_live_location_v1';

function readCachedLocation(): LiveLocation | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveLocation;
    if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number' && parsed?.displayName) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedLocation(loc: LiveLocation) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(loc));
  } catch {
    // ignore storage quota errors
  }
}

export function LocationProvider({ children }: { children: ReactNode }) {
  const cached = readCachedLocation();
  const [location, setLocation] = useState<LiveLocation | null>(cached);
  const [status, setStatus] = useState<LocationCtx['status']>(cached ? 'ready' : 'detecting');
  const [error, setError] = useState('');
  const gpsLockedRef = useRef(cached?.source === 'gps' || cached?.source === 'manual');
  const lastCoordsRef = useRef<{ lat: number; lng: number } | null>(cached ? { lat: cached.lat, lng: cached.lng } : null);

  const setManualLocation = useCallback((loc: Omit<LiveLocation, 'source'>) => {
    const next: LiveLocation = { ...loc, source: 'manual' };
    gpsLockedRef.current = true;
    lastCoordsRef.current = { lat: next.lat, lng: next.lng };
    setLocation(next);
    setStatus('ready');
    setError('');
    writeCachedLocation(next);
  }, []);

  const reverseCoords = useCallback(async (lat: number, lng: number): Promise<LiveLocation> => {
    const { data } = await api<{ data: LiveLocation }>('/location/reverse', {
      query: { lat, lng },
      auth: false,
    });
    const next: LiveLocation = { ...data, source: 'gps' };
    gpsLockedRef.current = true;
    lastCoordsRef.current = { lat, lng };
    setLocation(next);
    setStatus('ready');
    setError('');
    writeCachedLocation(next);
    return next;
  }, []);

  /** Explicit user-initiated live GPS detection (only prompts browser permission when clicked). */
  const detectLiveGps = useCallback((): Promise<LiveLocation | null> => {
    setError('');
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setError('Location is not supported in this browser.');
      return Promise.resolve(null);
    }
    setStatus('detecting');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const loc = await reverseCoords(pos.coords.latitude, pos.coords.longitude);
            resolve(loc);
          } catch {
            setStatus(location ? 'ready' : 'unavailable');
            setError('Could not look up your location name.');
            resolve(null);
          }
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setStatus(location ? 'ready' : 'denied');
            setError('Location permission was denied. Allow GPS in your browser to use exact live location.');
          } else {
            setStatus(location ? 'ready' : 'unavailable');
            setError('Could not read GPS signal right now.');
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60_000 },
      );
    });
  }, [location, reverseCoords]);

  useEffect(() => {
    let cancelled = false;
    let watchId: number | null = null;

    // 1. Instant IP fallback while GPS resolves (never overwrites a real GPS or manual fix).
    if (!gpsLockedRef.current) {
      api('/location/detect', { auth: false })
        .then((res) => {
          if (cancelled || gpsLockedRef.current) return;
          if (res.data?.detected) {
            setLocation(res.data);
            setStatus('ready');
          }
        })
        .catch(() => {});
    }

    // 2. Real browser live GPS + live watch (updates automatically if user moves > 500 m).
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          reverseCoords(pos.coords.latitude, pos.coords.longitude).catch(() => {});
          watchId = navigator.geolocation.watchPosition(
            (next) => {
              if (cancelled) return;
              const prev = lastCoordsRef.current;
              const dLat = prev ? (next.coords.latitude - prev.lat) * 111.32 : 999;
              const dLng = prev ? (next.coords.longitude - prev.lng) * 111.32 * Math.cos((prev.lat * Math.PI) / 180) : 999;
              if (!prev || Math.hypot(dLat, dLng) >= 0.5) {
                reverseCoords(next.coords.latitude, next.coords.longitude).catch(() => {});
              }
            },
            () => {},
            { enableHighAccuracy: false, maximumAge: 60_000 },
          );
        },
        (err) => {
          if (cancelled) return;
          if (!gpsLockedRef.current) {
            setStatus((cur) => (cur === 'ready' ? 'ready' : err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'));
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30_000 },
      );
    } else {
      setStatus((cur) => (cur === 'ready' ? 'ready' : 'unavailable'));
    }

    return () => {
      cancelled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  }, [reverseCoords]);

  return (
    <Ctx.Provider value={{ location, status, error, detectLiveGps, setManualLocation }}>
      {children}
    </Ctx.Provider>
  );
}

export function useLiveLocation() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('LocationProvider missing');
  return ctx;
}
