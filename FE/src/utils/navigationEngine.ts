/**
 * Pure turn-by-turn navigation geometry & state helpers for Carer Navigation Mode.
 * Framework-agnostic so it can be unit-tested directly and reused cleanly.
 */

export interface NavStep {
  instruction: string;
  distanceText: string;
  distanceMeters?: number;
  maneuverType: string;
  modifier: string | null;
  startLocation?: { lat: number; lng: number };
  endLocation?: { lat: number; lng: number };
  polyline?: string;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatNavDistance(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  if (m >= 20) return `${Math.round(m / 5) * 5} m`;
  return `${m} m`;
}

interface SegmentProjection {
  segmentIndex: number;
  t: number;
  projLat: number;
  projLng: number;
  distanceMeters: number;
}

/** Projects a GPS point onto the nearest segment of a route polyline. */
export function projectOntoPolyline(
  lat: number,
  lng: number,
  coords: [number, number][],
): SegmentProjection | null {
  if (coords.length === 0) return null;
  if (coords.length === 1) {
    return {
      segmentIndex: 0,
      t: 0,
      projLat: coords[0][0],
      projLng: coords[0][1],
      distanceMeters: haversineMeters(lat, lng, coords[0][0], coords[0][1]),
    };
  }

  let best: SegmentProjection | null = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const [aLat, aLng] = coords[i];
    const [bLat, bLng] = coords[i + 1];
    const dx = bLat - aLat;
    const dy = bLng - aLng;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((lat - aLat) * dx + (lng - aLng) * dy) / lenSq));
    const projLat = aLat + t * dx;
    const projLng = aLng + t * dy;
    const distanceMeters = haversineMeters(lat, lng, projLat, projLng);
    if (!best || distanceMeters < best.distanceMeters) {
      best = { segmentIndex: i, t, projLat, projLng, distanceMeters };
    }
  }
  return best;
}

export function distanceFromPolylineMeters(
  lat: number,
  lng: number,
  coords: [number, number][],
): number {
  return projectOntoPolyline(lat, lng, coords)?.distanceMeters ?? Infinity;
}

/**
 * Trims the portion of the route already driven behind the carer,
 * returning only the remaining polyline starting from the carer's projected position.
 */
export function trimRoutePolyline(
  coords: [number, number][],
  carerLat: number,
  carerLng: number,
): [number, number][] {
  if (coords.length < 2) return coords;
  const proj = projectOntoPolyline(carerLat, carerLng, coords);
  if (!proj) return coords;

  const remaining: [number, number][] = [[proj.projLat, proj.projLng]];
  for (let i = proj.segmentIndex + 1; i < coords.length; i++) {
    const pt = coords[i];
    const prev = remaining[remaining.length - 1];
    if (haversineMeters(prev[0], prev[1], pt[0], pt[1]) > 1) {
      remaining.push(pt);
    }
  }
  if (remaining.length === 1) {
    remaining.push(coords[coords.length - 1]);
  }
  return remaining;
}

export interface StepProgressResult {
  stepIndex: number;
  currentStep: NavStep | null;
  nextStep: NavStep | null;
  distanceToTurnMeters: number;
  distanceToTurnText: string;
}

/**
 * Advances to the next navigation step when the carer is within `advanceRadiusMeters` (default 30 m)
 * of the current step's endLocation OR has clearly passed it along the step vector.
 */
export function advanceNavigationStep(
  steps: NavStep[],
  currentIndex: number,
  carerLat: number,
  carerLng: number,
  advanceRadiusMeters = 30,
): StepProgressResult {
  if (steps.length === 0) {
    return {
      stepIndex: 0,
      currentStep: null,
      nextStep: null,
      distanceToTurnMeters: 0,
      distanceToTurnText: '',
    };
  }

  let idx = Math.max(0, Math.min(currentIndex, steps.length - 1));

  while (idx < steps.length - 1) {
    const step = steps[idx];
    const end = step.endLocation;
    if (!end) break;

    const distToEnd = haversineMeters(carerLat, carerLng, end.lat, end.lng);
    if (distToEnd <= advanceRadiusMeters) {
      idx += 1;
      continue;
    }

    // Check if carer has already turned onto the next step or passed the current step's end point
    const nextStep = steps[idx + 1];
    if (nextStep?.startLocation && nextStep?.endLocation) {
      const distToNextSeg = distanceFromPolylineMeters(carerLat, carerLng, [
        [nextStep.startLocation.lat, nextStep.startLocation.lng],
        [nextStep.endLocation.lat, nextStep.endLocation.lng],
      ]);
      const distToNextEnd = haversineMeters(carerLat, carerLng, nextStep.endLocation.lat, nextStep.endLocation.lng);
      const nextStepLen = haversineMeters(
        nextStep.startLocation.lat,
        nextStep.startLocation.lng,
        nextStep.endLocation.lat,
        nextStep.endLocation.lng,
      );
      if (distToNextSeg <= 35 && distToNextEnd < nextStepLen - 15) {
        idx += 1;
        continue;
      }
    }

    if (step.startLocation) {
      const sLat = step.startLocation.lat;
      const sLng = step.startLocation.lng;
      const vx = end.lat - sLat;
      const vy = end.lng - sLng;
      const lenSq = vx * vx + vy * vy;
      if (lenSq > 0) {
        const projT = ((carerLat - sLat) * vx + (carerLng - sLng) * vy) / lenSq;
        const nextEnd = nextStep?.endLocation;
        const distToNextEnd = nextEnd ? haversineMeters(carerLat, carerLng, nextEnd.lat, nextEnd.lng) : Infinity;
        const stepEndToNextEnd = nextEnd ? haversineMeters(end.lat, end.lng, nextEnd.lat, nextEnd.lng) : Infinity;
        // Passed past end (projT > 1.02) and moving toward the next step's end
        if (projT > 1.02 && distToNextEnd < stepEndToNextEnd) {
          idx += 1;
          continue;
        }
      }
    }
    break;
  }

  const currentStep = steps[idx];
  const nextStep = idx + 1 < steps.length ? steps[idx + 1] : null;
  const distanceToTurnMeters = currentStep.endLocation
    ? Math.round(haversineMeters(carerLat, carerLng, currentStep.endLocation.lat, currentStep.endLocation.lng))
    : Math.round(currentStep.distanceMeters ?? 0);

  return {
    stepIndex: idx,
    currentStep,
    nextStep,
    distanceToTurnMeters,
    distanceToTurnText: formatNavDistance(distanceToTurnMeters),
  };
}

export interface OffRouteEvaluation {
  isOffRoute: boolean;
  shouldReroute: boolean;
  distanceMeters: number;
}

/**
 * Tracks continuous off-route drift (>50 m for >=10 s) and rate-limits reroutes to 1 per 30 s.
 */
export class OffRouteTracker {
  private offRouteSinceMs: number | null = null;
  private lastRerouteMs: number | null = null;

  constructor(
    private readonly offRouteMeters = 50,
    private readonly sustainedMs = 10_000,
    private readonly cooldownMs = 30_000,
  ) {}

  evaluate(
    carerLat: number,
    carerLng: number,
    routeCoords: [number, number][],
    nowMs = Date.now(),
  ): OffRouteEvaluation {
    if (routeCoords.length < 2) {
      return { isOffRoute: false, shouldReroute: false, distanceMeters: 0 };
    }
    const distanceMeters = distanceFromPolylineMeters(carerLat, carerLng, routeCoords);
    if (distanceMeters <= this.offRouteMeters) {
      this.offRouteSinceMs = null;
      return { isOffRoute: false, shouldReroute: false, distanceMeters };
    }

    if (this.offRouteSinceMs === null) {
      this.offRouteSinceMs = nowMs;
      return { isOffRoute: true, shouldReroute: false, distanceMeters };
    }

    const offDuration = nowMs - this.offRouteSinceMs;
    const sinceLastReroute = this.lastRerouteMs === null ? Infinity : nowMs - this.lastRerouteMs;
    if (offDuration >= this.sustainedMs && sinceLastReroute >= this.cooldownMs) {
      this.lastRerouteMs = nowMs;
      this.offRouteSinceMs = null;
      return { isOffRoute: true, shouldReroute: true, distanceMeters };
    }

    return { isOffRoute: true, shouldReroute: false, distanceMeters };
  }

  reset() {
    this.offRouteSinceMs = null;
  }
}
