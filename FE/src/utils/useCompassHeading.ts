import { useEffect, useRef } from 'react';

/** Normalize any angle to [0, 360). */
function normDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Shortest signed delta from `from` to `to` in [-180, 180]. */
function shortestDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

/** Account for landscape/portrait screen rotation on mobile browsers. */
function getScreenAngle(): number {
  if (typeof window === 'undefined') return 0;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === 'number') return angle;
  const legacy = (window as any).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

/**
 * Request iOS Safari DeviceOrientation permission inside a user gesture
 * (e.g., tapping "Start navigation"). No-op on Android Chrome / desktop.
 */
export async function requestCompassPermission(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const DOE = (window as any).DeviceOrientationEvent;
  if (DOE && typeof DOE.requestPermission === 'function') {
    try {
      const res = await DOE.requestPermission();
      return res === 'granted';
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Live phone compass heading (0 = North, 90 = East, 180 = South, 270 = West).
 * Uses `webkitCompassHeading` on iOS and `deviceorientationabsolute` (or `deviceorientation`) on Android.
 * Calls `onHeading(deg)` smoothly (~20 FPS, low-pass filtered) without triggering React re-renders.
 */
export function useCompassHeading(
  enabled: boolean,
  onHeading: (headingDeg: number) => void,
): React.MutableRefObject<number | null> {
  const headingRef = useRef<number | null>(null);
  const cbRef = useRef(onHeading);
  cbRef.current = onHeading;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let lastEmitAt = 0;
    let lastEmitted: number | null = null;
    let receivedAbsolute = false;
    const startedAt = Date.now();

    const handleOrientation = (ev: DeviceOrientationEvent, isAbsoluteEvent: boolean) => {
      let raw: number | null = null;
      const anyEv = ev as any;

      if (typeof anyEv.webkitCompassHeading === 'number' && !Number.isNaN(anyEv.webkitCompassHeading)) {
        // iOS Safari: 0 = magnetic North, clockwise
        receivedAbsolute = true;
        raw = normDeg(anyEv.webkitCompassHeading + getScreenAngle());
      } else if ((isAbsoluteEvent || ev.absolute === true) && typeof ev.alpha === 'number' && !Number.isNaN(ev.alpha)) {
        // Android Chrome: alpha is counter-clockwise from North -> clockwise compass = 360 - alpha
        receivedAbsolute = true;
        raw = normDeg(360 - ev.alpha + getScreenAngle());
      } else if (
        !receivedAbsolute &&
        !isAbsoluteEvent &&
        Date.now() - startedAt > 500 &&
        typeof ev.alpha === 'number' &&
        !Number.isNaN(ev.alpha)
      ) {
        // Fallback for devices that only fire relative deviceorientation
        raw = normDeg(360 - ev.alpha + getScreenAngle());
      }

      if (raw === null) return;

      // Smooth circular low-pass filter to remove magnetometer jitter
      const prev = headingRef.current;
      const smoothed = prev === null ? raw : normDeg(prev + shortestDelta(prev, raw) * 0.4);
      headingRef.current = smoothed;

      const now = Date.now();
      if (lastEmitted !== null) {
        if (now - lastEmitAt < 50) return;
        // Compare against the LAST EMITTED angle (not the previous 16ms frame!)
        if (Math.abs(shortestDelta(lastEmitted, smoothed)) < 1) return;
      }

      lastEmitAt = now;
      lastEmitted = smoothed;
      cbRef.current(smoothed);
    };

    const onAbs = (e: Event) => handleOrientation(e as DeviceOrientationEvent, true);
    const onRel = (e: Event) => handleOrientation(e as DeviceOrientationEvent, false);

    window.addEventListener('deviceorientationabsolute', onAbs as EventListener, true);
    window.addEventListener('deviceorientation', onRel as EventListener, true);

    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbs as EventListener, true);
      window.removeEventListener('deviceorientation', onRel as EventListener, true);
    };
  }, [enabled]);

  return headingRef;
}
