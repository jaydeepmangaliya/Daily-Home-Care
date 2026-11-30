import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowUp, CheckCircle2, CornerUpLeft, CornerUpRight, Crosshair, Flag,
  Radio, RefreshCw, RotateCcw, Volume2, VolumeX, X,
} from 'lucide-react';
import { useI18n, type Lang } from '../i18n';
import { GOOGLE_MAPS_DARK_STYLE, loadGoogleMapsApi, MAP_PROVIDER } from '../config/maps';
import { useCompassHeading } from '../utils/useCompassHeading';
import {
  advanceNavigationStep,
  haversineMeters,
  OffRouteTracker,
  trimRoutePolyline,
  type NavStep,
} from '../utils/navigationEngine';

export interface NavigationSnapshot {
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
  steps?: NavStep[];
  source: 'google' | 'osrm' | 'fallback';
  languageCode?: 'en-IN' | 'hi-IN' | 'gu-IN';
  arriving: boolean;
}

interface CarerNavigationModalProps {
  snapshot: NavigationSnapshot;
  patientLabel: string;
  sharingActive: boolean;
  wakeLockActive: boolean;
  onReroute: (lat: number, lng: number) => Promise<void>;
  onClose: () => void;
  onCheckIn?: () => void;
}

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ARRIVAL_RADIUS_M = 150;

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

function TurnArrowIcon({ maneuverType, modifier, className = 'h-10 w-10' }: { maneuverType?: string; modifier?: string | null; className?: string }) {
  const combined = `${maneuverType || ''} ${modifier || ''}`.toLowerCase();
  if (combined.includes('arrive')) return <Flag className={className} />;
  if (combined.includes('uturn') || combined.includes('u-turn')) return <RotateCcw className={className} />;
  if (combined.includes('left')) return <CornerUpLeft className={className} />;
  if (combined.includes('right')) return <CornerUpRight className={className} />;
  return <ArrowUp className={className} />;
}

/** Blue rotating navigation arrow marker for Leaflet fallback. */
function makeBlueArrowIcon(headingDeg: number) {
  return L.divIcon({
    className: '',
    iconSize: [52, 52],
    iconAnchor: [26, 26],
    html: `
      <div style="width:52px;height:52px;display:flex;align-items:center;justify-content:center;transform:rotate(${Math.round(headingDeg)}deg);transition:transform 300ms ease-out;">
        <svg width="42" height="42" viewBox="0 0 42 42" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 4px 10px rgba(37,99,235,0.75));">
          <circle cx="21" cy="21" r="19" fill="rgba(59,130,246,0.22)" />
          <path d="M21 5 L33 33 L21 27 L9 33 Z" fill="#3B82F6" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>
      </div>
    `,
  });
}

function makeDarkDestPin() {
  return L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `
      <div style="width:24px;height:24px;border-radius:9999px;background:#ef4444;border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(239,68,68,0.28);"></div>
    `,
  });
}

function formatArrivalClock(etaMinutes: number): string {
  const arrival = new Date(Date.now() + Math.max(1, etaMinutes) * 60_000);
  return arrival.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function speakInstruction(text: string, lang: Lang, routeLanguageCode?: 'en-IN' | 'hi-IN' | 'gu-IN') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const targetCode = routeLanguageCode ?? (lang === 'hi' ? 'hi-IN' : lang === 'gu' ? 'gu-IN' : 'en-IN');
    const targetPrefix = targetCode.split('-')[0].toLowerCase();
    const voices = synth.getVoices();
    const match =
      voices.find((v) => v.lang.toLowerCase() === targetCode.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(targetPrefix));
    if (match) {
      utter.voice = match;
      utter.lang = match.lang;
    } else {
      utter.lang = targetCode;
    }
    utter.rate = 0.98;
    synth.speak(utter);
  } catch {
    // Speech synthesis unavailable or blocked
  }
}

export function CarerNavigationModal({
  snapshot,
  patientLabel,
  sharingActive,
  wakeLockActive,
  onReroute,
  onClose,
  onCheckIn,
}: CarerNavigationModalProps) {
  const { lang, t } = useI18n();

  const mapRef = useRef<HTMLDivElement | null>(null);
  // Google Maps refs
  const gMapRef = useRef<any>(null);
  const gCarerRef = useRef<any>(null);
  const gDestRef = useRef<any>(null);
  const gRouteRef = useRef<any>(null);
  const gRouteCasingRef = useRef<any>(null);
  // Leaflet refs
  const lMapRef = useRef<L.Map | null>(null);
  const lCarerRef = useRef<L.Marker | null>(null);
  const lDestRef = useRef<L.Marker | null>(null);
  const lRouteRef = useRef<L.Polyline | null>(null);
  const lRouteCasingRef = useRef<L.Polyline | null>(null);

  const prevPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const headingRef = useRef<number>(0);
  const gmapsRef = useRef<any>(null);
  const speedRef = useRef<number>(0);
  speedRef.current = typeof snapshot.carer.speed === 'number' && !Number.isNaN(snapshot.carer.speed) ? snapshot.carer.speed : 0;

  // Live phone compass rotation when standing, turning in place, or walking slowly (< 2 m/s)
  const compassRef = useCompassHeading(true, (compassDeg) => {
    // When driving fast (>= 2 m/s) and GPS supplies heading, prefer GPS travel direction
    if (speedRef.current >= 2 && typeof snapshot.carer.heading === 'number' && !Number.isNaN(snapshot.carer.heading)) {
      return;
    }
    headingRef.current = compassDeg;
    if (MAP_PROVIDER === 'google' && gCarerRef.current && gmapsRef.current) {
      gCarerRef.current.setIcon({
        path: gmapsRef.current.SymbolPath.FORWARD_CLOSED_ARROW,
        scale: 8,
        anchor: new gmapsRef.current.Point(0, 2.5),
        fillColor: '#3b82f6',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2.5,
        rotation: compassDeg,
      });
    } else if (lCarerRef.current) {
      lCarerRef.current.setIcon(makeBlueArrowIcon(compassDeg));
    }
  });
  const animRef = useRef<number | null>(null);
  const offRouteRef = useRef(new OffRouteTracker(50, 10_000, 30_000));
  const spokenKeysRef = useRef<Set<string>>(new Set());
  const routeKeyRef = useRef<string>(snapshot.routePolyline);

  const [stepIndex, setStepIndex] = useState(0);
  const [followCarer, setFollowCarer] = useState(true);
  const [rerouting, setRerouting] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false); // Default OFF
  const [confirmStop, setConfirmStop] = useState(false);

  // Reset step index when a brand-new route polyline arrives (e.g. after reroute)
  useEffect(() => {
    if (snapshot.routePolyline && snapshot.routePolyline !== routeKeyRef.current) {
      routeKeyRef.current = snapshot.routePolyline;
      setStepIndex(0);
      spokenKeysRef.current.clear();
      offRouteRef.current.reset();
    }
  }, [snapshot.routePolyline]);

  const steps = snapshot.steps ?? [];

  // Advance step cleanly based on live carer position (within 30 m of endLocation or passed)
  const stepProgress = useMemo(
    () => advanceNavigationStep(steps, stepIndex, snapshot.carer.lat, snapshot.carer.lng, 30),
    [steps, stepIndex, snapshot.carer.lat, snapshot.carer.lng],
  );

  useEffect(() => {
    if (stepProgress.stepIndex !== stepIndex) {
      setStepIndex(stepProgress.stepIndex);
    }
  }, [stepProgress.stepIndex, stepIndex]);

  // Distance to patient destination for 150 m arrival detection
  const destDistMeters = useMemo(
    () => haversineMeters(snapshot.carer.lat, snapshot.carer.lng, snapshot.destination.lat, snapshot.destination.lng),
    [snapshot.carer.lat, snapshot.carer.lng, snapshot.destination.lat, snapshot.destination.lng],
  );
  const hasArrived = snapshot.arriving || destDistMeters <= ARRIVAL_RADIUS_M;

  // Trim driven portion of the route so only the remaining path is drawn
  const remainingCoords = useMemo(
    () =>
      trimRoutePolyline(
        snapshot.coordinates.length >= 2
          ? snapshot.coordinates
          : [
              [snapshot.carer.lat, snapshot.carer.lng],
              [snapshot.destination.lat, snapshot.destination.lng],
            ],
        snapshot.carer.lat,
        snapshot.carer.lng,
      ),
    [snapshot.coordinates, snapshot.carer.lat, snapshot.carer.lng, snapshot.destination.lat, snapshot.destination.lng],
  );

  // Voice guidance (optional, default OFF, reads each step once)
  useEffect(() => {
    if (!voiceEnabled) return;
    if (hasArrived) {
      const arrivalKey = 'arrived';
      if (!spokenKeysRef.current.has(arrivalKey)) {
        spokenKeysRef.current.add(arrivalKey);
        speakInstruction(t('navArrivedTitle'), lang, snapshot.languageCode);
      }
      return;
    }
    const cur = stepProgress.currentStep;
    if (!cur) return;
    const key = `${stepProgress.stepIndex}:${cur.instruction}`;
    if (!spokenKeysRef.current.has(key)) {
      spokenKeysRef.current.add(key);
      const phrase = stepProgress.distanceToTurnText
        ? `${stepProgress.distanceToTurnText}, ${cur.instruction}`
        : cur.instruction;
      speakInstruction(phrase, lang, snapshot.languageCode);
    }
  }, [voiceEnabled, hasArrived, stepProgress.stepIndex, stepProgress.currentStep, stepProgress.distanceToTurnText, lang, snapshot.languageCode, t]);

  // Cancel speech on unmount or mute
  useEffect(() => {
    if (!voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [voiceEnabled]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Off-route detection (>50 m for 10 s, rate-limited to 1 per 30 s)
  const triggerReroute = useCallback(async (lat: number, lng: number) => {
    setRerouting(true);
    try {
      await onReroute(lat, lng);
    } finally {
      setRerouting(false);
    }
  }, [onReroute]);

  useEffect(() => {
    if (hasArrived || snapshot.coordinates.length < 2) return;
    const evalRes = offRouteRef.current.evaluate(
      snapshot.carer.lat,
      snapshot.carer.lng,
      snapshot.coordinates,
      Date.now(),
    );
    if (evalRes.shouldReroute) {
      triggerReroute(snapshot.carer.lat, snapshot.carer.lng);
    }
  }, [snapshot.carer.lat, snapshot.carer.lng, snapshot.coordinates, hasArrived, triggerReroute]);

  // Render & update full-screen dark map
  useEffect(() => {
    if (!mapRef.current) return;

    const carerLatLng: [number, number] = [snapshot.carer.lat, snapshot.carer.lng];
    const destLatLng: [number, number] = [snapshot.destination.lat, snapshot.destination.lng];

    // Smooth heading computation (GPS heading while driving, live phone compass when standing/walking, else movement delta)
    let heading = headingRef.current;
    const isDriving = typeof snapshot.carer.speed === 'number' && !Number.isNaN(snapshot.carer.speed) && snapshot.carer.speed >= 2;
    if (isDriving && typeof snapshot.carer.heading === 'number' && !Number.isNaN(snapshot.carer.heading)) {
      heading = snapshot.carer.heading;
    } else if (compassRef.current !== null) {
      heading = compassRef.current;
    } else if (typeof snapshot.carer.heading === 'number' && !Number.isNaN(snapshot.carer.heading)) {
      heading = snapshot.carer.heading;
    } else if (prevPosRef.current) {
      if (haversineMeters(prevPosRef.current.lat, prevPosRef.current.lng, carerLatLng[0], carerLatLng[1]) > 1.5) {
        heading = computeBearing(prevPosRef.current.lat, prevPosRef.current.lng, carerLatLng[0], carerLatLng[1]);
      }
    } else if (remainingCoords.length >= 2) {
      heading = computeBearing(remainingCoords[0][0], remainingCoords[0][1], remainingCoords[1][0], remainingCoords[1][1]);
    }
    headingRef.current = heading;

    if (MAP_PROVIDER === 'google') {
      let cancelled = false;
      loadGoogleMapsApi()
        .then((gmaps) => {
          if (cancelled || !mapRef.current) return;
          gmapsRef.current = gmaps;
          if (!gMapRef.current) {
            const map = new gmaps.Map(mapRef.current, {
              center: { lat: carerLatLng[0], lng: carerLatLng[1] },
              zoom: 17,
              tilt: 45,
              heading,
              styles: GOOGLE_MAPS_DARK_STYLE,
              disableDefaultUI: true,
              gestureHandling: 'greedy',
            });
            map.addListener('dragstart', () => setFollowCarer(false));
            gMapRef.current = map;
          }

          const map = gMapRef.current;
          const path = remainingCoords.map(([lat, lng]) => ({ lat, lng }));

          if (!gRouteCasingRef.current) {
            gRouteCasingRef.current = new gmaps.Polyline({
              path,
              map,
              strokeColor: '#1e3a8a',
              strokeOpacity: 0.9,
              strokeWeight: 12,
              zIndex: 1,
            });
          } else {
            gRouteCasingRef.current.setPath(path);
          }

          if (!gRouteRef.current) {
            gRouteRef.current = new gmaps.Polyline({
              path,
              map,
              strokeColor: '#3b82f6',
              strokeOpacity: 1,
              strokeWeight: 8,
              zIndex: 2,
            });
          } else {
            gRouteRef.current.setPath(path);
          }

          if (!gDestRef.current) {
            gDestRef.current = new gmaps.Marker({
              position: { lat: destLatLng[0], lng: destLatLng[1] },
              map,
              title: patientLabel,
            });
          } else {
            gDestRef.current.setPosition({ lat: destLatLng[0], lng: destLatLng[1] });
          }

          const blueArrowIcon = {
            path: gmaps.SymbolPath.FORWARD_CLOSED_ARROW,
            scale: 8,
            anchor: new gmaps.Point(0, 2.5),
            fillColor: '#3b82f6',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2.5,
            rotation: heading,
          };

          if (!gCarerRef.current) {
            gCarerRef.current = new gmaps.Marker({
              position: { lat: carerLatLng[0], lng: carerLatLng[1] },
              map,
              icon: blueArrowIcon,
              zIndex: 10,
            });
          } else {
            gCarerRef.current.setPosition({ lat: carerLatLng[0], lng: carerLatLng[1] });
            gCarerRef.current.setIcon(blueArrowIcon);
          }

          if (followCarer) {
            map.panTo({ lat: carerLatLng[0], lng: carerLatLng[1] });
            if (typeof map.setHeading === 'function') map.setHeading(heading);
            if (typeof map.setTilt === 'function') map.setTilt(45);
          }
        })
        .catch(() => {});
      prevPosRef.current = { lat: carerLatLng[0], lng: carerLatLng[1] };
      return () => {
        cancelled = true;
      };
    }

    // Dark Leaflet + OpenStreetMap fallback
    if (!lMapRef.current) {
      const map = L.map(mapRef.current, { zoomControl: false, attributionControl: false });
      L.tileLayer(OSM_TILE_URL, { maxZoom: 19 }).addTo(map);
      // Apply high-contrast dark navigation filter to tile pane
      const tilePane = map.getPane('tilePane');
      if (tilePane) {
        tilePane.style.filter = 'invert(100%) hue-rotate(180deg) brightness(92%) contrast(92%)';
      }
      map.on('dragstart', () => setFollowCarer(false));
      map.setView(carerLatLng, 17);
      lMapRef.current = map;
    }

    const map = lMapRef.current;

    if (!lRouteCasingRef.current) {
      lRouteCasingRef.current = L.polyline(remainingCoords, {
        color: '#1e3a8a',
        weight: 12,
        opacity: 0.9,
      }).addTo(map);
    } else {
      lRouteCasingRef.current.setLatLngs(remainingCoords);
    }

    if (!lRouteRef.current) {
      lRouteRef.current = L.polyline(remainingCoords, {
        color: '#3b82f6',
        weight: 7,
        opacity: 1,
      }).addTo(map);
    } else {
      lRouteRef.current.setLatLngs(remainingCoords);
    }

    if (!lDestRef.current) {
      lDestRef.current = L.marker(destLatLng, { icon: makeDarkDestPin(), zIndexOffset: 200 }).addTo(map);
    } else {
      lDestRef.current.setLatLng(destLatLng);
    }

    if (!lCarerRef.current) {
      lCarerRef.current = L.marker(carerLatLng, { icon: makeBlueArrowIcon(heading), zIndexOffset: 500 }).addTo(map);
    } else {
      const marker = lCarerRef.current;
      const from = prevPosRef.current ?? { lat: carerLatLng[0], lng: carerLatLng[1] };
      const to = { lat: carerLatLng[0], lng: carerLatLng[1] };
      marker.setIcon(makeBlueArrowIcon(heading));

      if (animRef.current) cancelAnimationFrame(animRef.current);
      const startTime = performance.now();
      const animate = (ts: number) => {
        const progress = Math.min(1, (ts - startTime) / 650);
        const eased = 1 - (1 - progress) ** 3;
        marker.setLatLng([from.lat + (to.lat - from.lat) * eased, from.lng + (to.lng - from.lng) * eased]);
        if (progress < 1) animRef.current = requestAnimationFrame(animate);
      };
      animRef.current = requestAnimationFrame(animate);
    }

    if (followCarer) {
      map.panTo(carerLatLng, { animate: true, duration: 0.5 });
    }
    prevPosRef.current = { lat: carerLatLng[0], lng: carerLatLng[1] };
  }, [snapshot.carer.lat, snapshot.carer.lng, snapshot.carer.heading, snapshot.destination.lat, snapshot.destination.lng, remainingCoords, followCarer, patientLabel]);

  useEffect(() => {
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      lMapRef.current?.remove();
      lMapRef.current = null;
    };
  }, []);

  const handleRecenter = () => {
    setFollowCarer(true);
    const pos = { lat: snapshot.carer.lat, lng: snapshot.carer.lng };
    if (gMapRef.current) {
      gMapRef.current.panTo(pos);
      gMapRef.current.setZoom(17);
      if (typeof gMapRef.current.setHeading === 'function') gMapRef.current.setHeading(headingRef.current);
      if (typeof gMapRef.current.setTilt === 'function') gMapRef.current.setTilt(45);
    }
    if (lMapRef.current) {
      lMapRef.current.setView([pos.lat, pos.lng], 17, { animate: true });
    }
  };

  const currentStep = stepProgress.currentStep;
  const nextStep = stepProgress.nextStep;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen turn-by-turn navigation"
      className="fixed inset-0 z-[1000] flex flex-col bg-slate-950 text-white"
    >
      {/* TOP GREEN NAVIGATION BANNER */}
      <div className="z-20 shrink-0 shadow-xl">
        <div className="bg-emerald-700 px-4 py-4 sm:px-6 sm:py-5">
          <div className="mx-auto flex max-w-2xl items-center gap-4">
            <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-emerald-800/80 text-white shadow-inner">
              <TurnArrowIcon
                maneuverType={hasArrived ? 'arrive' : currentStep?.maneuverType}
                modifier={currentStep?.modifier}
                className="h-10 w-10"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tnum text-3xl font-black tracking-tight text-white sm:text-4xl">
                  {hasArrived ? t('navArrivedTitle') : (stepProgress.distanceToTurnText || currentStep?.distanceText || `${snapshot.distanceKm.toFixed(1)} km`)}
                </span>
                {rerouting && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1 text-xs font-extrabold text-slate-950">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    {t('navRerouting')}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-lg font-extrabold text-emerald-50 sm:text-xl">
                {hasArrived ? patientLabel : (currentStep?.instruction || snapshot.nextStep || `Head toward ${patientLabel}`)}
              </p>
            </div>

            {/* Optional Voice Guidance Toggle (Default OFF) */}
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              aria-label={voiceEnabled ? t('navVoiceOn') : t('navVoiceOff')}
              title={voiceEnabled ? t('navVoiceOn') : t('navVoiceOff')}
              className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl border transition ${
                voiceEnabled
                  ? 'border-white bg-white text-emerald-800'
                  : 'border-emerald-500/70 bg-emerald-800/70 text-emerald-100 hover:bg-emerald-800'
              }`}
            >
              {voiceEnabled ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
            </button>
          </div>
        </div>

        {/* SMALLER "THEN" ROW */}
        {!hasArrived && nextStep && (
          <div className="bg-emerald-900/95 px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex max-w-2xl items-center gap-2.5 text-sm font-bold text-emerald-100">
              <span className="rounded-md bg-emerald-800 px-2 py-0.5 text-xs font-extrabold tracking-wide uppercase text-emerald-200">
                {t('navThen')}
              </span>
              <TurnArrowIcon maneuverType={nextStep.maneuverType} modifier={nextStep.modifier} className="h-4 w-4 shrink-0" />
              <span className="truncate">{nextStep.instruction}</span>
            </div>
          </div>
        )}
      </div>

      {/* FULL-SCREEN DARK MAP CANVAS */}
      <div className="relative flex-1 bg-slate-950">
        <div ref={mapRef} className="h-full w-full" />

        {/* Live sharing + Wake Lock pill */}
        <div className="pointer-events-none absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-lg ${
              sharingActive ? 'bg-slate-900/90 text-emerald-400 ring-1 ring-emerald-500/40' : 'bg-rose-900/90 text-rose-200'
            }`}
          >
            <Radio className={`h-3.5 w-3.5 ${sharingActive ? 'animate-pulse' : ''}`} />
            {sharingActive ? t('trackingSharingOn') : 'Paused'}
          </span>
          {wakeLockActive && (
            <span className="rounded-full bg-slate-900/85 px-2.5 py-1 text-[11px] font-bold text-slate-300">
              Screen awake
            </span>
          )}
        </div>

        {/* RE-CENTER BUTTON (appears when caregiver pans away) */}
        {!followCarer && (
          <button
            type="button"
            onClick={handleRecenter}
            className="absolute right-4 bottom-6 z-20 inline-flex min-h-13 items-center gap-2 rounded-2xl border border-slate-600 bg-slate-900/95 px-5 text-base font-extrabold text-white shadow-2xl hover:bg-slate-800"
          >
            <Crosshair className="h-5 w-5 text-blue-400" />
            {t('navRecenter')}
          </button>
        )}

        {/* ARRIVAL CARD (within 150 m of patient address) */}
        {hasArrived && (
          <div className="absolute right-4 bottom-4 left-4 z-30 mx-auto max-w-lg rounded-3xl border-2 border-emerald-400 bg-slate-900/95 p-5 shadow-2xl backdrop-blur">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-9 w-9 shrink-0 text-emerald-400" />
              <div>
                <div className="text-xl font-black text-white">{t('navArrivedTitle')}</div>
                <div className="text-sm font-semibold text-slate-300">{patientLabel}</div>
              </div>
            </div>
            {onCheckIn && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCheckIn();
                }}
                className="mt-4 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-lg font-black text-slate-950 shadow-lg hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-6 w-6" />
                {t('navCheckInNow')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM BAR: ETA, distance remaining, arrival clock time, and Close (X) */}
      <div className="z-20 shrink-0 border-t border-slate-800 bg-slate-900 px-4 py-4 sm:px-6">
        {confirmStop ? (
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3">
            <span className="text-lg font-extrabold text-white">{t('navStopPrompt')}</span>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmStop(false)}
                className="min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-4 text-sm font-extrabold text-white hover:bg-slate-700"
              >
                {t('navStopKeepGoing')}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-12 rounded-xl bg-rose-600 px-5 text-sm font-extrabold text-white hover:bg-rose-500"
              >
                {t('navStopConfirm')}
              </button>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
            <div>
              <div className="tnum text-3xl font-black text-emerald-400">
                {snapshot.etaMinutes} min
              </div>
              <div className="tnum mt-0.5 text-base font-bold text-slate-300">
                {snapshot.distanceKm.toFixed(1)} km · {formatArrivalClock(snapshot.etaMinutes)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setConfirmStop(true)}
              aria-label="Close navigation"
              className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-slate-600 bg-slate-800 text-white transition hover:border-rose-400 hover:bg-rose-600"
            >
              <X className="h-7 w-7" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
