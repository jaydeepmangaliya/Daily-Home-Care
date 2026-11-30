import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { io, type Socket } from 'socket.io-client';
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, CornerUpRight, Crosshair, ExternalLink,
  MapPin, Maximize2, MessageCircle, Minimize2, MoreVertical, Navigation, Phone, Radio, ShieldAlert, Square, Sun, Wifi, WifiOff,
} from 'lucide-react';
import { api, tokens } from '../api';
import { useI18n } from '../i18n';
import { hasGoogleMapsAuthFailed, loadGoogleMapsApi, MAP_PROVIDER, onGoogleMapsAuthFailure } from '../config/maps';
import { requestCompassPermission, useCompassHeading } from '../utils/useCompassHeading';
import { CarerNavigationModal } from './CarerNavigationModal';
import type { NavStep } from '../utils/navigationEngine';

type RouteStep = NavStep;

interface TrackingSnapshot {
  status: string;
  carer: {
    lat: number;
    lng: number;
    heading: number | null;
    speed?: number | null;
    accuracy?: number | null;
    updatedAt: string;
  };
  destination: {
    lat: number;
    lng: number;
    label?: string;
    area?: string;
    line1?: string;
  };
  etaMinutes: number;
  distanceKm: number;
  routePolyline: string;
  coordinates: [number, number][];
  nextStep: string | null;
  steps?: RouteStep[];
  source: 'google' | 'osrm' | 'fallback';
  languageCode?: 'en-IN' | 'hi-IN' | 'gu-IN';
  arriving: boolean;
}

export interface LiveTrackingMapProps {
  bookingId: string;
  carerName: string;
  carerPhotoUrl?: string | null;
  carerPhone?: string | null;
  carerPhoneMasked?: string | null;
  patientLabel: string;
  isCarer: boolean;
  onOpenChat?: () => void;
  onTrackingStopped?: () => void;
  onRequestCheckIn?: () => void;
}

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const STALE_THRESHOLD_MS = 30_000;
const MOVING_INTERVAL_MS = 5_000;
const STILL_INTERVAL_MS = 10_000;
const REST_POLL_INTERVAL_MS = 10_000;

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Parse ISO or MySQL UTC timestamp ('YYYY-MM-DD HH:mm:ss') safely into epoch ms. */
function parseTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const trimmed = String(iso).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

function formatClockTime(iso: string | null): string {
  const ms = parseTimestampMs(iso);
  if (ms === null) return '—';
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Distinct rotating blue arrow marker for the carer (Leaflet). */
function makeCarerArrowIcon(bearingDeg: number) {
  return L.divIcon({
    className: '',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `
      <div style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;transform:rotate(${Math.round(bearingDeg)}deg);transition:transform 320ms ease-out;">
        <svg width="36" height="36" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 6px rgba(37,99,235,0.55));">
          <circle cx="20" cy="20" r="18" fill="rgba(59,130,246,0.20)" />
          <path d="M20 5 L31 32 L20 26.5 L9 32 Z" fill="#2563EB" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>
      </div>
    `,
  });
}

/** Distinct patient home pin with floating label (offsets higher when carer is <150 m away). */
function makeDestinationPinIcon(label: string, closeOffset = false) {
  const safe = label.replace(/[<>&"']/g, '').slice(0, 22);
  const offsetPx = closeOffset ? 18 : 4;
  return L.divIcon({
    className: '',
    iconSize: [164, 78 + offsetPx],
    iconAnchor: [82, 74 + offsetPx],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div style="background:#ffffff;color:#0f172a;font-size:12px;font-weight:800;padding:4px 12px;border-radius:10px;white-space:nowrap;box-shadow:0 4px 14px rgba(15,23,42,0.20);border:1.5px solid #cbd5e1;font-family:system-ui,sans-serif;margin-bottom:${offsetPx}px;">
          ${safe}
        </div>
        <div style="width:30px;height:30px;border-radius:9999px;background:#dc2626;border:3px solid #fff;box-shadow:0 3px 10px rgba(220,38,38,0.45);display:flex;align-items:center;justify-content:center;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>
          </svg>
        </div>
        <div style="width:2.5px;height:10px;background:#1e293b;border-radius:2px;"></div>
      </div>
    `,
  });
}

/** Inline SVG data URL for Google Maps patient home pin. */
const GOOGLE_HOME_PIN_SVG =
  'data:image/svg+xml;charset=UTF-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="38" height="46" viewBox="0 0 38 46">' +
      '<path d="M19 2C10.2 2 3 9.2 3 18c0 11.2 16 26 16 26s16-14.8 16-26C35 9.2 27.8 2 19 2z" fill="#DC2626" stroke="#FFFFFF" stroke-width="2.5"/>' +
      '<path d="M11.5 18.5L19 12l7.5 6.5M14 17.5V24h10v-6.5" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>',
  );

export function LiveTrackingMap({
  bookingId,
  carerName,
  carerPhotoUrl,
  carerPhone,
  carerPhoneMasked,
  patientLabel,
  isCarer,
  onOpenChat,
  onTrackingStopped,
  onRequestCheckIn,
}: LiveTrackingMapProps) {
  const { lang, t } = useI18n();

  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  // Leaflet refs
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletCarerMarkerRef = useRef<L.Marker | null>(null);
  const leafletDestMarkerRef = useRef<L.Marker | null>(null);
  const leafletRouteRef = useRef<L.Polyline | null>(null);
  const leafletRouteOutlineRef = useRef<L.Polyline | null>(null);
  // Google Maps refs (used when VITE_MAP_PROVIDER=google)
  const gMapRef = useRef<any>(null);
  const gCarerMarkerRef = useRef<any>(null);
  const gDestMarkerRef = useRef<any>(null);
  const gRouteRef = useRef<any>(null);

  const socketRef = useRef<Socket | null>(null);
  const fittedRouteKeyRef = useRef<string | null>(null);
  const prevPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const headingRef = useRef<number>(0);
  const gmapsRef = useRef<any>(null);
  const animFrameRef = useRef<number | null>(null);
  const wakeLockRef = useRef<any>(null);

  const [snapshot, setSnapshot] = useState<TrackingSnapshot | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [arriving, setArriving] = useState(false);
  const [stoppedReason, setStoppedReason] = useState<string | null>(null);
  const [pausedBanner, setPausedBanner] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Carer-only sharing state
  const [sharingActive, setSharingActive] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<'ok' | 'lost' | 'denied'>('ok');
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [navModeOpen, setNavModeOpen] = useState(false);
  const [mapsAuthFailed, setMapsAuthFailed] = useState(() => hasGoogleMapsAuthFailed());
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmStopSharing, setConfirmStopSharing] = useState(false);
  const [showAllTurns, setShowAllTurns] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => onGoogleMapsAuthFailure(() => setMapsAuthFailed(true)), []);

  // Live phone compass for Care Partner so the blue arrow rotates immediately when turning
  const compassRef = useCompassHeading(isCarer && sharingActive && !stoppedReason, (compassDeg) => {
    headingRef.current = compassDeg;
    if (MAP_PROVIDER === 'google' && gCarerMarkerRef.current && gmapsRef.current) {
      gCarerMarkerRef.current.setIcon({
        path: gmapsRef.current.SymbolPath.FORWARD_CLOSED_ARROW,
        scale: 7,
        anchor: new gmapsRef.current.Point(0, 2.5),
        fillColor: '#2563eb',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2.5,
        rotation: compassDeg,
      });
    } else if (leafletCarerMarkerRef.current) {
      leafletCarerMarkerRef.current.setIcon(makeCarerArrowIcon(compassDeg));
    }
  });

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === mapWrapperRef.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleReroute = useCallback(async (lat: number, lng: number) => {
    try {
      const { data } = await api<{ data: TrackingSnapshot }>(`/bookings/${bookingId}/tracking/reroute`, {
        method: 'POST',
        body: { lat, lng, lang },
      });
      if (data) setSnapshot(data);
    } catch {
      // Rate-limited (429) or transient failure — keep current route cleanly
    }
  }, [bookingId, lang]);

  // Tick every 5s to detect stale updates (>30 s) cleanly on the patient screen
  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(iv);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const { data } = await api<{ data: TrackingSnapshot }>(`/bookings/${bookingId}/tracking`, {
        query: isCarer ? { lang } : undefined,
      });
      setSnapshot(data);
      if (data.arriving) setArriving(true);
      setError('');
    } catch (e: any) {
      // If booking left on_the_way, server returns 403
      if (e?.status === 403) {
        setStoppedReason('ended');
      } else {
        setError(e?.message || 'Unable to load live tracking');
      }
    } finally {
      setLoading(false);
    }
  }, [bookingId, isCarer, lang]);

  // Initial REST snapshot load
  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  // Socket.io connection with JWT auth & room join
  useEffect(() => {
    const token = tokens.access;
    if (!token) return;

    const url = (import.meta.env.VITE_API_URL as string | undefined) || window.location.origin;
    const sock = io(url, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 10_000,
    });
    socketRef.current = sock;

    const joinRoom = () => {
      sock.emit('booking:join', { bookingId }, (ack?: { ok?: boolean; error?: string }) => {
        if (ack && !ack.ok && ack.error) {
          setError(ack.error);
        }
      });
    };

    sock.on('connect', () => {
      setSocketConnected(true);
      joinRoom();
    });

    sock.on('disconnect', () => {
      setSocketConnected(false);
    });

    sock.on('booking:location', (payload: any) => {
      if (payload.bookingId !== bookingId) return;
      setPausedBanner(null);
      setSnapshot((prev) => {
        const dest = payload.destination ?? prev?.destination;
        if (!dest) return prev;
        return {
          status: 'on_the_way',
          carer: {
            lat: payload.carer.lat,
            lng: payload.carer.lng,
            heading: payload.carer.heading ?? null,
            speed: payload.carer.speed ?? null,
            accuracy: payload.carer.accuracy ?? null,
            updatedAt: payload.carer.updatedAt || new Date().toISOString(),
          },
          destination: {
            ...prev?.destination,
            lat: dest.lat,
            lng: dest.lng,
          },
          etaMinutes: payload.etaMinutes ?? prev?.etaMinutes ?? 1,
          distanceKm: payload.distanceKm ?? prev?.distanceKm ?? 0,
          routePolyline: payload.routePolyline ?? prev?.routePolyline ?? '',
          coordinates:
            Array.isArray(payload.coordinates) && payload.coordinates.length >= 2
              ? payload.coordinates
              : prev?.coordinates ?? [
                  [payload.carer.lat, payload.carer.lng],
                  [dest.lat, dest.lng],
                ],
          nextStep: payload.nextStep ?? prev?.nextStep ?? null,
          steps: Array.isArray(payload.steps) ? payload.steps : prev?.steps ?? [],
          source: payload.source ?? prev?.source ?? 'fallback',
          languageCode: payload.languageCode ?? prev?.languageCode,
          arriving: !!payload.arriving,
        };
      });
      if (payload.arriving) setArriving(true);
    });

    sock.on('booking:arriving', (payload: any) => {
      if (payload.bookingId !== bookingId) return;
      setArriving(true);
    });

    sock.on('booking:tracking_paused', (payload: any) => {
      if (payload.bookingId !== bookingId) return;
      setPausedBanner(
        payload.reason === 'carer_stopped'
          ? `${carerName} temporarily paused location sharing.`
          : `${carerName}'s GPS signal was interrupted.`,
      );
    });

    sock.on('booking:tracking_stopped', (payload: any) => {
      if (payload.bookingId !== bookingId) return;
      setStoppedReason(payload.reason || 'checked_in');
      onTrackingStopped?.();
    });

    return () => {
      sock.emit('booking:leave', { bookingId });
      sock.disconnect();
      socketRef.current = null;
    };
  }, [bookingId, carerName, onTrackingStopped]);

  // 10-second REST polling fallback whenever Socket.io is disconnected
  useEffect(() => {
    if (socketConnected || stoppedReason) return;
    const iv = setInterval(fetchSnapshot, REST_POLL_INTERVAL_MS);
    return () => clearInterval(iv);
  }, [socketConnected, stoppedReason, fetchSnapshot]);

  // Carer-only: Screen Wake Lock + visibility warning
  useEffect(() => {
    if (!isCarer || !sharingActive || stoppedReason) {
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }

    let cancelled = false;
    const requestWakeLock = async () => {
      try {
        const wl = await (navigator as any).wakeLock?.request?.('screen');
        if (!cancelled && wl) {
          wakeLockRef.current = wl;
          setWakeLockActive(true);
          wl.addEventListener?.('release', () => setWakeLockActive(false));
        }
      } catch {
        setWakeLockActive(false);
      }
    };
    requestWakeLock();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setPausedBanner(t('trackingPausedWarning'));
        socketRef.current?.emit('carer:tracking_paused', { bookingId, reason: 'tab_hidden' });
      } else if (document.visibilityState === 'visible') {
        setPausedBanner(null);
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
    };
  }, [isCarer, sharingActive, stoppedReason, bookingId, t]);

  // Carer-only: Adaptive GPS watcher (5s while moving, 10s when nearly still)
  useEffect(() => {
    if (!isCarer || !sharingActive || stoppedReason) return;
    if (!('geolocation' in navigator)) {
      setGpsStatus('lost');
      return;
    }

    let lastSentAt = 0;
    let lastValidFixAt = Date.now();
    let consecutiveErrors = 0;
    let lastSentPos: { lat: number; lng: number } | null = null;
    let latestReading: GeolocationPosition | null = null;

    const emitPosition = (pos: GeolocationPosition) => {
      const { latitude: lat, longitude: lng, heading, speed, accuracy } = pos.coords;
      const now = Date.now();
      lastValidFixAt = now;
      consecutiveErrors = 0;
      setGpsStatus('ok');
      setPausedBanner(null);

      const speedKmh = typeof speed === 'number' && !Number.isNaN(speed) ? speed * 3.6 : 0;
      const movedM = lastSentPos ? haversineMeters(lastSentPos.lat, lastSentPos.lng, lat, lng) : 999;
      const isMoving = speedKmh >= 2 || movedM >= 10;
      const minInterval = isMoving ? MOVING_INTERVAL_MS : STILL_INTERVAL_MS;

      if (now - lastSentAt < minInterval) return;

      lastSentAt = now;
      lastSentPos = { lat, lng };

      const resolvedHeading =
        typeof heading === 'number' && !Number.isNaN(heading)
          ? heading
          : compassRef.current;

      // Use current wall-clock time for heartbeats / cached GPS fixes so BE never rejects with STALE_TIMESTAMP
      const freshTs =
        pos.timestamp && Math.abs(now - pos.timestamp) <= 15_000
          ? pos.timestamp
          : now;

      socketRef.current?.emit('carer:location', {
        bookingId,
        lat,
        lng,
        heading: resolvedHeading,
        speed: typeof speed === 'number' && !Number.isNaN(speed) ? speed : null,
        accuracy: typeof accuracy === 'number' && !Number.isNaN(accuracy) ? accuracy : 25,
        ts: freshTs,
        lang,
      });
    };

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        latestReading = pos;
        emitPosition(pos);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          socketRef.current?.emit('carer:tracking_paused', { bookingId, reason: 'gps_lost' });
          return;
        }
        // Ignore single transient indoor/laptop timeouts when we had a recent valid fix
        consecutiveErrors += 1;
        const staleForMs = Date.now() - lastValidFixAt;
        if (consecutiveErrors >= 2 && staleForMs > 30_000) {
          setGpsStatus('lost');
          socketRef.current?.emit('carer:tracking_paused', { bookingId, reason: 'gps_lost' });
        }
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 25_000 },
    );

    // Heartbeat so still carers still send every 10s
    const iv = setInterval(() => {
      if (latestReading) emitPosition(latestReading);
    }, STILL_INTERVAL_MS);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      clearInterval(iv);
    };
  }, [isCarer, sharingActive, stoppedReason, bookingId]);

  const handleToggleSharing = () => {
    if (sharingActive) {
      setSharingActive(false);
      setPausedBanner(t('trackingPausedWarning'));
      socketRef.current?.emit('carer:tracking_paused', { bookingId, reason: 'carer_stopped' });
    } else {
      setSharingActive(true);
      setPausedBanner(null);
    }
  };

  // Initialize & update map (Google Maps JS API when configured, Leaflet + OSM in dev)
  useEffect(() => {
    if (!snapshot || !mapContainerRef.current) return;

    const carerLatLng: [number, number] = [snapshot.carer.lat, snapshot.carer.lng];
    const destLatLng: [number, number] = [snapshot.destination.lat, snapshot.destination.lng];
    const routeCoords: [number, number][] =
      snapshot.coordinates.length >= 2 ? snapshot.coordinates : [carerLatLng, destLatLng];

    // Compute heading from payload or movement delta
    let nextHeading = headingRef.current;
    if (typeof snapshot.carer.heading === 'number' && !Number.isNaN(snapshot.carer.heading)) {
      nextHeading = snapshot.carer.heading;
    } else if (prevPosRef.current) {
      const moved = haversineMeters(
        prevPosRef.current.lat,
        prevPosRef.current.lng,
        carerLatLng[0],
        carerLatLng[1],
      );
      if (moved > 3) {
        nextHeading = computeBearing(
          prevPosRef.current.lat,
          prevPosRef.current.lng,
          carerLatLng[0],
          carerLatLng[1],
        );
      }
    } else if (routeCoords.length >= 2) {
      nextHeading = computeBearing(
        routeCoords[0][0],
        routeCoords[0][1],
        routeCoords[1][0],
        routeCoords[1][1],
      );
    }
    headingRef.current = nextHeading;

    const distBetweenM = haversineMeters(carerLatLng[0], carerLatLng[1], destLatLng[0], destLatLng[1]);
    const isVeryClose = distBetweenM < 150;
    const routeKey = snapshot.routePolyline || `${routeCoords.length}:${destLatLng[0]}:${destLatLng[1]}`;
    const shouldFitBounds = fittedRouteKeyRef.current !== routeKey;

    if (MAP_PROVIDER === 'google') {
      let cancelled = false;
      loadGoogleMapsApi()
        .then((gmaps) => {
          if (cancelled || !mapContainerRef.current) return;
          gmapsRef.current = gmaps;
          if (!gMapRef.current) {
            gMapRef.current = new gmaps.Map(mapContainerRef.current, {
              center: { lat: carerLatLng[0], lng: carerLatLng[1] },
              zoom: 15,
              disableDefaultUI: true,
              gestureHandling: 'greedy',
            });
          }
          const map = gMapRef.current;

          const homePinIcon = {
            url: GOOGLE_HOME_PIN_SVG,
            scaledSize: new gmaps.Size(38, 46),
            anchor: new gmaps.Point(19, 44),
            labelOrigin: new gmaps.Point(19, isVeryClose ? -22 : -10),
          };
          const homeLabel = {
            text: patientLabel.slice(0, 22),
            color: '#0f172a',
            fontSize: '12px',
            fontWeight: '700',
            className: 'bg-white px-2 py-0.5 rounded-md shadow border border-slate-200',
          };

          if (!gDestMarkerRef.current) {
            gDestMarkerRef.current = new gmaps.Marker({
              position: { lat: destLatLng[0], lng: destLatLng[1] },
              map,
              icon: homePinIcon,
              label: homeLabel,
              title: patientLabel,
              zIndex: 200,
            });
          } else {
            gDestMarkerRef.current.setPosition({ lat: destLatLng[0], lng: destLatLng[1] });
            gDestMarkerRef.current.setIcon(homePinIcon);
            gDestMarkerRef.current.setLabel(homeLabel);
          }

          const arrowIcon = {
            path: gmaps.SymbolPath.FORWARD_CLOSED_ARROW,
            scale: 7,
            anchor: new gmaps.Point(0, 2.5),
            fillColor: '#2563eb',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2.5,
            rotation: nextHeading,
          };

          if (!gCarerMarkerRef.current) {
            gCarerMarkerRef.current = new gmaps.Marker({
              position: { lat: carerLatLng[0], lng: carerLatLng[1] },
              map,
              icon: arrowIcon,
              title: carerName,
              zIndex: 500,
            });
          } else {
            gCarerMarkerRef.current.setPosition({ lat: carerLatLng[0], lng: carerLatLng[1] });
            gCarerMarkerRef.current.setIcon(arrowIcon);
          }

          const path = routeCoords.map(([lat, lng]) => ({ lat, lng }));
          if (!gRouteRef.current) {
            gRouteRef.current = new gmaps.Polyline({
              path,
              map,
              strokeColor: '#2563eb',
              strokeOpacity: 0.92,
              strokeWeight: 6,
            });
          } else {
            gRouteRef.current.setPath(path);
          }

          if (shouldFitBounds) {
            if (isVeryClose) {
              map.setCenter({
                lat: (carerLatLng[0] + destLatLng[0]) / 2,
                lng: (carerLatLng[1] + destLatLng[1]) / 2,
              });
              map.setZoom(16);
            } else {
              const bounds = new gmaps.LatLngBounds();
              path.forEach((p) => bounds.extend(p));
              bounds.extend({ lat: carerLatLng[0], lng: carerLatLng[1] });
              bounds.extend({ lat: destLatLng[0], lng: destLatLng[1] });
              map.fitBounds(bounds, { top: 64, right: 56, bottom: 76, left: 48 });
              gmaps.event.addListenerOnce(map, 'idle', () => {
                if ((map.getZoom() ?? 15) > 16) map.setZoom(16);
              });
            }
            fittedRouteKeyRef.current = routeKey;
          }
        })
        .catch(() => {
          // Google Maps failed to load — user can switch VITE_MAP_PROVIDER=leaflet
        });
      prevPosRef.current = { lat: carerLatLng[0], lng: carerLatLng[1] };
      return () => {
        cancelled = true;
      };
    }

    // Leaflet + OpenStreetMap (development default)
    if (!leafletMapRef.current) {
      const map = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: true,
      });
      L.tileLayer(OSM_TILE_URL, {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
      leafletMapRef.current = map;
    }

    const map = leafletMapRef.current;

    if (!leafletRouteOutlineRef.current) {
      leafletRouteOutlineRef.current = L.polyline(routeCoords, {
        color: '#1e3a8a',
        weight: 8,
        opacity: 0.35,
      }).addTo(map);
    } else {
      leafletRouteOutlineRef.current.setLatLngs(routeCoords);
    }

    if (!leafletRouteRef.current) {
      leafletRouteRef.current = L.polyline(routeCoords, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.95,
      }).addTo(map);
    } else {
      leafletRouteRef.current.setLatLngs(routeCoords);
    }

    const destIcon = makeDestinationPinIcon(patientLabel, isVeryClose);
    if (!leafletDestMarkerRef.current) {
      leafletDestMarkerRef.current = L.marker(destLatLng, {
        icon: destIcon,
        zIndexOffset: 200,
      }).addTo(map);
    } else {
      leafletDestMarkerRef.current.setLatLng(destLatLng);
      leafletDestMarkerRef.current.setIcon(destIcon);
    }

    // Smooth animated transition of carer blue arrow between previous and new GPS points
    if (!leafletCarerMarkerRef.current) {
      leafletCarerMarkerRef.current = L.marker(carerLatLng, {
        icon: makeCarerArrowIcon(nextHeading),
        zIndexOffset: 500,
      }).addTo(map);
    } else {
      const marker = leafletCarerMarkerRef.current;
      const from = prevPosRef.current ?? { lat: carerLatLng[0], lng: carerLatLng[1] };
      const to = { lat: carerLatLng[0], lng: carerLatLng[1] };
      marker.setIcon(makeCarerArrowIcon(nextHeading));

      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      const startTime = performance.now();
      const durationMs = 700;
      const animate = (ts: number) => {
        const progress = Math.min(1, (ts - startTime) / durationMs);
        const eased = 1 - (1 - progress) ** 3;
        const lat = from.lat + (to.lat - from.lat) * eased;
        const lng = from.lng + (to.lng - from.lng) * eased;
        marker.setLatLng([lat, lng]);
        if (progress < 1) {
          animFrameRef.current = requestAnimationFrame(animate);
        }
      };
      animFrameRef.current = requestAnimationFrame(animate);
    }

    prevPosRef.current = { lat: carerLatLng[0], lng: carerLatLng[1] };

    if (shouldFitBounds) {
      if (isVeryClose) {
        map.setView(
          [(carerLatLng[0] + destLatLng[0]) / 2, (carerLatLng[1] + destLatLng[1]) / 2],
          16,
        );
      } else {
        const bounds = L.latLngBounds([...routeCoords, carerLatLng, destLatLng]);
        map.fitBounds(bounds, { padding: [56, 56], maxZoom: 16 });
      }
      fittedRouteKeyRef.current = routeKey;
    }
  }, [snapshot, carerName, patientLabel]);

  // Cleanup map on unmount
  useEffect(() => {
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      leafletMapRef.current?.remove();
      leafletMapRef.current = null;
    };
  }, []);

  const recenter = () => {
    if (!snapshot) return;
    const carerPt: [number, number] = [snapshot.carer.lat, snapshot.carer.lng];
    const destPt: [number, number] = [snapshot.destination.lat, snapshot.destination.lng];
    const coords = snapshot.coordinates.length >= 2 ? snapshot.coordinates : [carerPt, destPt];
    const isVeryClose = haversineMeters(carerPt[0], carerPt[1], destPt[0], destPt[1]) < 150;

    if (gMapRef.current && (window as any).google?.maps) {
      const gmaps = (window as any).google.maps;
      const map = gMapRef.current;
      if (isVeryClose) {
        map.setCenter({ lat: (carerPt[0] + destPt[0]) / 2, lng: (carerPt[1] + destPt[1]) / 2 });
        map.setZoom(16);
      } else {
        const bounds = new gmaps.LatLngBounds();
        coords.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
        bounds.extend({ lat: carerPt[0], lng: carerPt[1] });
        bounds.extend({ lat: destPt[0], lng: destPt[1] });
        map.fitBounds(bounds, { top: 64, right: 56, bottom: 76, left: 48 });
        gmaps.event.addListenerOnce(map, 'idle', () => {
          if ((map.getZoom() ?? 15) > 16) map.setZoom(16);
        });
      }
    }
    if (leafletMapRef.current) {
      if (isVeryClose) {
        leafletMapRef.current.setView(
          [(carerPt[0] + destPt[0]) / 2, (carerPt[1] + destPt[1]) / 2],
          16,
        );
      } else {
        leafletMapRef.current.fitBounds(L.latLngBounds([...coords, carerPt, destPt]), {
          padding: [56, 56],
          maxZoom: 16,
        });
      }
    }
  };

  const toggleFullscreen = async () => {
    const el = mapWrapperRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen API unavailable on some mobile browsers
    }
  };

  // Compute live state (timezone-safe timestamp parsing so stale >30s always triggers accurately)
  const lastUpdatedMs = parseTimestampMs(snapshot?.carer.updatedAt);
  const isStale = lastUpdatedMs !== null && nowMs - lastUpdatedMs > STALE_THRESHOLD_MS;

  const statusBadge = stoppedReason === 'checked_in'
    ? { label: t('trackingStateArrived'), tone: 'bg-emerald-600 text-white' }
    : isStale
      ? { label: t('trackingStateStale'), tone: 'bg-amber-500 text-slate-950' }
      : arriving
        ? { label: t('trackingStateArriving'), tone: 'bg-emerald-500 text-white animate-pulse' }
        : { label: t('trackingStateOnTheWay'), tone: 'bg-brand-600 text-white' };

  const googleMapsNavUrl = snapshot
    ? `https://www.google.com/maps/dir/?api=1&destination=${snapshot.destination.lat},${snapshot.destination.lng}&travelmode=driving`
    : '#';

  const allSteps = snapshot?.steps ?? [];
  const visibleSteps = showAllTurns ? allSteps : allSteps.slice(0, 1);

  return (
    <section
      aria-label="Live caregiver tracking"
      className="max-w-full overflow-hidden rounded-3xl border-2 border-slate-200 bg-white shadow-sm"
    >
      {/* TOP BAR — Different tailored header for Caregiver vs Elderly-friendly Patient/Family */}
      {isCarer ? (
        <div className="space-y-3 border-b border-slate-200 bg-slate-900 p-4 text-white sm:p-5">
          {/* Small status row: Sharing location chip + Wake Lock icon on left; Chat + 3-dot menu on right */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-extrabold ${
                  sharingActive
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                    : 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40'
                }`}
              >
                <Radio className={`h-4 w-4 shrink-0 ${sharingActive ? 'animate-pulse' : ''}`} />
                <span className="truncate">{sharingActive ? t('trackingSharingOn') : 'Sharing paused'}</span>
              </span>
              {wakeLockActive && (
                <span
                  title={t('trackingScreenAwakeTooltip')}
                  aria-label={t('trackingScreenAwakeTooltip')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-amber-300"
                >
                  <Sun className="h-4 w-4" />
                </span>
              )}
            </div>

            <div className="relative flex shrink-0 items-center gap-1">
              {onOpenChat && (
                <button
                  type="button"
                  onClick={onOpenChat}
                  aria-label="Open chat"
                  title="Chat"
                  className="grid h-12 w-12 place-items-center rounded-xl text-slate-200 transition hover:bg-white/10 hover:text-white"
                >
                  <MessageCircle className="h-5 w-5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen((v) => !v);
                  setConfirmStopSharing(false);
                }}
                aria-label="Tracking options"
                aria-expanded={menuOpen}
                className="grid h-12 w-12 place-items-center rounded-xl text-slate-200 transition hover:bg-white/10 hover:text-white"
              >
                <MoreVertical className="h-5 w-5" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute top-13 right-0 z-50 min-w-[210px] rounded-2xl border border-slate-700 bg-slate-800 p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      if (sharingActive) {
                        setConfirmStopSharing(true);
                      } else {
                        handleToggleSharing();
                      }
                    }}
                    className={`flex min-h-12 w-full items-center gap-2.5 rounded-xl px-4 py-2.5 text-left text-base font-bold transition ${
                      sharingActive
                        ? 'text-rose-300 hover:bg-rose-500/20'
                        : 'text-emerald-300 hover:bg-emerald-500/20'
                    }`}
                  >
                    <Square className="h-4 w-4 shrink-0" />
                    <span>{sharingActive ? t('trackingStopSharing') : t('trackingResumeSharing')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Inline confirmation before stopping location sharing */}
          {confirmStopSharing && (
            <div
              role="alertdialog"
              className="space-y-3 rounded-2xl border border-rose-400/50 bg-rose-950/80 p-4 text-white"
            >
              <p className="text-base font-bold leading-snug">{t('trackingStopConfirmPrompt')}</p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmStopSharing(false);
                    handleToggleSharing();
                  }}
                  className="min-h-12 flex-1 rounded-xl bg-rose-600 px-4 text-base font-extrabold text-white hover:bg-rose-500"
                >
                  {t('trackingStopConfirmYes')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStopSharing(false)}
                  className="min-h-12 flex-1 rounded-xl border border-slate-500 bg-slate-800 px-4 text-base font-bold text-white hover:bg-slate-700"
                >
                  {t('trackingStopConfirmCancel')}
                </button>
              </div>
            </div>
          )}

          {/* Driving to {name} + Large ETA */}
          <div className="min-w-0">
            <div className="truncate text-base font-semibold text-slate-300">
              {t('trackingDrivingTo')} {patientLabel}
            </div>
            <div className="tnum mt-1 text-3xl font-black tracking-tight text-white">
              {snapshot ? `${snapshot.etaMinutes} min · ${snapshot.distanceKm.toFixed(1)} km` : 'Calculating route…'}
            </div>
          </div>
        </div>
      ) : (
        /* PATIENT / FAMILY TOP CARD — Elderly-friendly: large text, big buttons, no clutter */
        <div className="space-y-4 border-b border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-extrabold ${statusBadge.tone}`}>
              {stoppedReason === 'checked_in' ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : isStale ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <Clock className="h-4 w-4" />
              )}
              {statusBadge.label}
            </span>

            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500">
              {socketConnected ? (
                <><Wifi className="h-3.5 w-3.5 text-emerald-600" /> Live</>
              ) : (
                <><WifiOff className="h-3.5 w-3.5 text-amber-600" /> Polling every 10s</>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {carerPhotoUrl ? (
                <img
                  src={carerPhotoUrl}
                  alt={carerName}
                  className="h-16 w-16 rounded-2xl object-cover ring-2 ring-brand-200"
                />
              ) : (
                <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand-600 text-2xl font-extrabold text-white">
                  {carerName[0]}
                </div>
              )}
              <div>
                <div className="text-xl font-extrabold text-slate-900">{carerName}</div>
                <div className="tnum mt-0.5 text-lg font-extrabold text-brand-700">
                  {stoppedReason === 'checked_in'
                    ? t('trackingStateArrived')
                    : arriving
                      ? t('trackingStateArriving')
                      : snapshot
                        ? `Arriving in ${snapshot.etaMinutes} min (${snapshot.distanceKm.toFixed(1)} km)`
                        : 'Loading arrival time…'}
                </div>
                {isStale && snapshot?.carer.updatedAt && (
                  <div className="mt-1 text-sm font-bold text-amber-800">
                    Last updated at {formatClockTime(snapshot.carer.updatedAt)}
                  </div>
                )}
              </div>
            </div>

            {/* Big elderly-friendly Call + Chat buttons */}
            <div className="flex w-full flex-wrap gap-3 sm:w-auto">
              {carerPhone && (
                <a
                  href={`tel:${carerPhone}`}
                  className="inline-flex min-h-13 flex-1 items-center justify-center gap-2 rounded-2xl bg-brand-600 px-6 text-base font-extrabold text-white shadow-sm transition hover:bg-brand-700 sm:flex-initial"
                >
                  <Phone className="h-5 w-5" />
                  Call {carerPhoneMasked || ''}
                </a>
              )}
              {onOpenChat && (
                <button
                  type="button"
                  onClick={onOpenChat}
                  className="inline-flex min-h-13 flex-1 items-center justify-center gap-2 rounded-2xl border-2 border-brand-600 bg-white px-6 text-base font-extrabold text-brand-700 transition hover:bg-brand-50 sm:flex-initial"
                >
                  <MessageCircle className="h-5 w-5" />
                  Chat
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Dev-only Google Maps auth failure warning banner (triggered by window.gm_authFailure) */}
      {import.meta.env.DEV && mapsAuthFailed && (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs font-bold text-rose-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>
            Google Maps auth failed (gm_authFailure). Open DevTools Console to see the exact Google error (e.g. RefererNotAllowedMapError, BillingNotEnabledMapError, ApiNotActivatedMapError).
          </span>
        </div>
      )}

      {/* Stale-data amber banner (shown for BOTH caregiver & patient when last update > 30 s) */}
      {isStale && snapshot?.carer.updatedAt && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border-b border-amber-300 bg-amber-50 px-4 py-3 text-base font-bold text-amber-950 sm:px-5"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <span>
            {t('trackingStaleBanner')} {formatClockTime(snapshot.carer.updatedAt)}
          </span>
        </div>
      )}

      {/* Warnings: GPS lost / tab hidden / paused */}
      {(pausedBanner || (isCarer && gpsStatus !== 'ok') || error) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-3 text-base font-bold text-amber-950 sm:px-5"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <span>
            {error ||
              (isCarer && gpsStatus === 'denied'
                ? 'Location permission was denied. Enable GPS in your browser settings to share your arrival.'
                : isCarer && gpsStatus === 'lost'
                  ? 'GPS signal lost — trying to reconnect automatically.'
                  : pausedBanner)}
          </span>
        </div>
      )}

      {/* LIVE MAP CANVAS (taller ~58% viewport on phones; single clean bottom-right control group) */}
      <div
        ref={mapWrapperRef}
        className="relative h-[58vh] min-h-[360px] max-h-[560px] w-full bg-slate-100"
      >
        <div ref={mapContainerRef} className="h-full w-full" />

        {loading && !snapshot && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-slate-100/90 text-base font-bold text-slate-700">
            Loading live map…
          </div>
        )}

        {/* Single control group at bottom right: Re-center + Fullscreen (12 px gap, 48 px targets, no overlap) */}
        <div className="absolute right-3 bottom-3 z-[400] flex flex-col gap-3">
          <button
            type="button"
            onClick={recenter}
            aria-label={t('navRecenter')}
            title={t('navRecenter')}
            className="grid h-12 w-12 place-items-center rounded-2xl border border-slate-300 bg-white text-slate-900 shadow-lg transition hover:bg-slate-50"
          >
            <Crosshair className="h-5 w-5 text-brand-700" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map'}
            className="grid h-12 w-12 place-items-center rounded-2xl border border-slate-300 bg-white text-slate-900 shadow-lg transition hover:bg-slate-50"
          >
            {isFullscreen ? <Minimize2 className="h-5 w-5 text-slate-800" /> : <Maximize2 className="h-5 w-5 text-slate-800" />}
          </button>
        </div>
      </div>

      {/* CARER PRIMARY ACTION: One full-width "Start navigation" button + small text link under it */}
      {isCarer && (
        <div className="border-t border-slate-200 bg-white px-4 pt-4 pb-3 sm:px-5">
          <button
            type="button"
            disabled={!snapshot}
            onClick={() => {
              requestCompassPermission().catch(() => {});
              setNavModeOpen(true);
            }}
            className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-brand-600 px-5 py-3 text-lg font-extrabold text-white shadow-md transition hover:bg-brand-700 disabled:opacity-50"
          >
            <Navigation className="h-5 w-5 shrink-0" />
            <span>{t('navStartNavigation')}</span>
          </button>

          <div className="mt-1.5 text-center">
            <a
              href={googleMapsNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center justify-center gap-1.5 px-3 text-base font-bold text-brand-700 underline-offset-4 hover:underline"
            >
              <span>{t('trackingOpenGoogleMaps')}</span>
              <ExternalLink className="h-4 w-4 shrink-0" />
            </a>
          </div>
        </div>
      )}

      {/* CARER NEXT TURN (shows "You have arrived" within 150 m; otherwise next turn + "See all turns" expander) */}
      {isCarer && (arriving || allSteps.length > 0) && (
        <div className="border-t border-slate-200 bg-slate-50 p-4 sm:p-5">
          {arriving ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-base font-extrabold text-emerald-900">
              <span className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <span>{t('navArrivedTitle')}</span>
              </span>
              {onRequestCheckIn && (
                <button
                  type="button"
                  onClick={onRequestCheckIn}
                  className="min-h-10 shrink-0 rounded-xl bg-emerald-600 px-3.5 text-sm font-extrabold text-white hover:bg-emerald-700"
                >
                  {t('navCheckInNow')}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="mb-2.5 flex items-center gap-1.5 text-sm font-extrabold tracking-wide text-slate-700 uppercase">
                <CornerUpRight className="h-4 w-4 text-brand-600" />
                {t('trackingNextTurns')}
              </div>
              <ol className="space-y-2.5">
                {visibleSteps.map((step, idx) => (
                  <li
                    key={`${step.instruction}-${idx}`}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base font-semibold text-slate-900"
                  >
                    <span className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-100 text-sm font-extrabold text-brand-800">
                        {idx + 1}
                      </span>
                      <span className="break-words leading-snug">{step.instruction}</span>
                    </span>
                    {step.distanceText && (
                      <span className="tnum shrink-0 pt-0.5 text-sm font-extrabold text-slate-600">
                        {step.distanceText}
                      </span>
                    )}
                  </li>
                ))}
              </ol>

              {allSteps.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowAllTurns((v) => !v)}
                  className="mt-2.5 inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-base font-bold text-slate-800 hover:bg-slate-100"
                >
                  {showAllTurns ? (
                    <>
                      <ChevronUp className="h-5 w-5" />
                      <span>{t('trackingHideTurns')}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-5 w-5" />
                      <span>{t('trackingSeeAllTurns')} ({allSteps.length})</span>
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* FOOTER META */}
      {snapshot && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-600 sm:px-5">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <MapPin className="h-4 w-4 shrink-0 text-brand-600" />
            <span className="truncate">{snapshot.destination.area || snapshot.destination.label || 'Patient destination'}</span>
          </span>
          <span className="tnum shrink-0">
            Updated {formatClockTime(snapshot.carer.updatedAt)} · {MAP_PROVIDER === 'google' ? 'Google Maps' : 'OpenStreetMap'}
          </span>
        </div>
      )}
      {/* FULL-SCREEN CARER NAVIGATION MODE OVERLAY */}
      {isCarer && navModeOpen && snapshot && !stoppedReason && (
        <CarerNavigationModal
          snapshot={snapshot}
          patientLabel={patientLabel}
          sharingActive={sharingActive}
          wakeLockActive={wakeLockActive}
          onReroute={handleReroute}
          onClose={() => setNavModeOpen(false)}
          onCheckIn={onRequestCheckIn}
        />
      )}
    </section>
  );
}
