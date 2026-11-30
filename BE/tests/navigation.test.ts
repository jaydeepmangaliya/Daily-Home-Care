import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  advanceNavigationStep,
  haversineMeters,
  OffRouteTracker,
  trimRoutePolyline,
  type NavStep,
} from '../../FE/src/utils/navigationEngine';
import {
  clearAllRouteCaches,
  computeFallbackRoute,
  getOrComputeBookingRoute,
  localizeManeuverFallback,
  mapAppLangToRoutesLanguageCode,
  requestBookingReroute,
} from '../src/modules/tracking/routing';

// Multi-turn Rajkot test route (Race Course -> Yagnik Road -> Kalawad Road)
const SAMPLE_STEPS: NavStep[] = [
  {
    instruction: 'Head south on Race Course Ring Road',
    distanceText: '400 m',
    distanceMeters: 400,
    maneuverType: 'depart',
    modifier: 'straight',
    startLocation: { lat: 22.3039, lng: 70.7931 },
    endLocation: { lat: 22.3003, lng: 70.7931 },
  },
  {
    instruction: 'Turn right onto Dr. Yagnik Road',
    distanceText: '500 m',
    distanceMeters: 500,
    maneuverType: 'turn',
    modifier: 'right',
    startLocation: { lat: 22.3003, lng: 70.7931 },
    endLocation: { lat: 22.3003, lng: 70.7882 },
  },
  {
    instruction: 'Turn left onto Kalawad Road',
    distanceText: '350 m',
    distanceMeters: 350,
    maneuverType: 'turn',
    modifier: 'left',
    startLocation: { lat: 22.3003, lng: 70.7882 },
    endLocation: { lat: 22.2971, lng: 70.7882 },
  },
];

afterEach(() => {
  clearAllRouteCaches();
});

describe('Carer Navigation Mode engine & backend reroute rate limiting', () => {
  it('1. advances to the next step within 30 m of the step end point (or when passed) and tracks live distance', () => {
    // ~200 m before end of step 0 -> stays on step 0
    const mid = advanceNavigationStep(SAMPLE_STEPS, 0, 22.3021, 70.7931, 30);
    expect(mid.stepIndex).toBe(0);
    expect(mid.currentStep?.instruction).toBe(SAMPLE_STEPS[0].instruction);
    expect(mid.nextStep?.instruction).toBe(SAMPLE_STEPS[1].instruction);
    expect(mid.distanceToTurnMeters).toBeGreaterThan(150);
    expect(mid.distanceToTurnMeters).toBeLessThan(250);

    // ~15 m from end of step 0 -> advances to step 1 immediately
    const nearEnd = advanceNavigationStep(SAMPLE_STEPS, 0, 22.30042, 70.7931, 30);
    expect(nearEnd.stepIndex).toBe(1);
    expect(nearEnd.currentStep?.instruction).toBe(SAMPLE_STEPS[1].instruction);
    expect(nearEnd.nextStep?.instruction).toBe(SAMPLE_STEPS[2].instruction);

    // Already passed step 1 end and moving onto step 2 -> advances to step 2
    const passed = advanceNavigationStep(SAMPLE_STEPS, 1, 22.2995, 70.7882, 30);
    expect(passed.stepIndex).toBe(2);
    expect(passed.currentStep?.instruction).toBe(SAMPLE_STEPS[2].instruction);
    expect(passed.nextStep).toBeNull();
  });

  it('2. trims the driven portion of the route polyline ahead of the carer', () => {
    const route: [number, number][] = [
      [22.3039, 70.7931], // A
      [22.3020, 70.7931], // B
      [22.3000, 70.7931], // C
      [22.3000, 70.7882], // D
    ];

    // Carer is halfway between B and C
    const carerLat = 22.3010;
    const carerLng = 70.7931;
    const trimmed = trimRoutePolyline(route, carerLat, carerLng);

    // A and B must be trimmed away; trimmed starts at projected carer point and keeps C & D
    expect(trimmed.length).toBe(3);
    expect(haversineMeters(trimmed[0][0], trimmed[0][1], carerLat, carerLng)).toBeLessThan(2);
    expect(trimmed[1]).toEqual(route[2]);
    expect(trimmed[2]).toEqual(route[3]);
  });

  it('3. triggers off-route reroute only after >50 m off route for 10 s and enforces 30 s cooldown', () => {
    const route: [number, number][] = [
      [22.3039, 70.7931],
      [22.3000, 70.7931],
    ];
    const tracker = new OffRouteTracker(50, 10_000, 30_000);

    // On route -> no reroute
    expect(tracker.evaluate(22.3020, 70.7931, route, 0).shouldReroute).toBe(false);

    // ~150 m off route east at t = 1_000 -> starts timer, no reroute yet
    const t1 = tracker.evaluate(22.3020, 70.7946, route, 1_000);
    expect(t1.isOffRoute).toBe(true);
    expect(t1.distanceMeters).toBeGreaterThan(100);
    expect(t1.shouldReroute).toBe(false);

    // Still off route at t = 8_000 (7 s < 10 s) -> still no reroute
    expect(tracker.evaluate(22.3020, 70.7946, route, 8_000).shouldReroute).toBe(false);

    // Off route at t = 11_500 (10.5 s >= 10 s) -> triggers reroute!
    expect(tracker.evaluate(22.3020, 70.7946, route, 11_500).shouldReroute).toBe(true);

    // Immediately off route again for another 12 s within the 30 s cooldown (t = 12_000 -> t = 25_000) -> rate-limited!
    expect(tracker.evaluate(22.3020, 70.7946, route, 12_000).shouldReroute).toBe(false);
    expect(tracker.evaluate(22.3020, 70.7946, route, 25_000).shouldReroute).toBe(false);

    // After 30 s cooldown passes (t = 42_000, > 11_500 + 30_000) -> allowed to reroute again!
    expect(tracker.evaluate(22.3020, 70.7946, route, 42_000).shouldReroute).toBe(true);
  });

  it('4. enforces backend 1-per-30s reroute rate limit and includes rich step geometry', async () => {
    const bookingId = 'nav-reroute-test-booking';
    const r1 = await requestBookingReroute(bookingId, 22.3039, 70.7931, 22.2889, 70.7734, {
      provider: 'fallback',
      nowMs: 100_000,
    });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.route.steps.length).toBeGreaterThanOrEqual(1);
      const step = r1.route.steps[0];
      expect(step.instruction).toBeTruthy();
      expect(step.distanceMeters).toBeGreaterThan(0);
      expect(step.startLocation).toEqual({ lat: 22.3039, lng: 70.7931 });
      expect(step.endLocation).toEqual({ lat: 22.2889, lng: 70.7734 });
      expect(step.polyline.length).toBeGreaterThan(0);
    }

    // Immediate second reroute 10 s later -> rate-limited!
    const r2 = await requestBookingReroute(bookingId, 22.3030, 70.7920, 22.2889, 70.7734, {
      provider: 'fallback',
      nowMs: 110_000,
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.retryAfterSec).toBe(20);
    }

    // 31 s after first reroute -> succeeds again
    const r3 = await requestBookingReroute(bookingId, 22.3020, 70.7910, 22.2889, 70.7734, {
      provider: 'fallback',
      nowMs: 131_000,
    });
    expect(r3.ok).toBe(true);

    // Fallback route also populates complete step fields
    const fb = computeFallbackRoute(22.3039, 70.7931, 22.2889, 70.7734);
    expect(fb.steps[0].endLocation).toEqual({ lat: 22.2889, lng: 70.7734 });
  });

  it('5. maps app language strictly to en-IN, hi-IN, gu-IN and falls back to en-IN for unknown values like "as"', () => {
    expect(mapAppLangToRoutesLanguageCode('en')).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode('hi')).toBe('hi-IN');
    expect(mapAppLangToRoutesLanguageCode('gu')).toBe('gu-IN');
    expect(mapAppLangToRoutesLanguageCode('gu-IN')).toBe('gu-IN');
    // Unknown / Assamese / missing -> always en-IN
    expect(mapAppLangToRoutesLanguageCode('as')).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode('as-IN')).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode('fr')).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode('')).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode(null)).toBe('en-IN');
    expect(mapAppLangToRoutesLanguageCode(undefined)).toBe('en-IN');
  });

  it('6. sends mapped languageCode, regionCode "IN", and units "METRIC" to Google Routes API and localizes empty instructions', async () => {
    let sentBody: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      return {
        ok: true,
        json: async () => ({
          routes: [{
            distanceMeters: 1200,
            duration: '240s',
            polyline: { encodedPolyline: '' },
            legs: [{
              steps: [
                {
                  distanceMeters: 450,
                  navigationInstruction: { maneuver: 'TURN_LEFT', instructions: '' },
                  startLocation: { latLng: { latitude: 22.3039, longitude: 70.7931 } },
                  endLocation: { latLng: { latitude: 22.299, longitude: 70.79 } },
                },
              ],
            }],
          }],
        }),
      } as any;
    });

    try {
      const res = await getOrComputeBookingRoute('lang-body-booking', 22.3039, 70.7931, 22.2889, 70.7734, {
        provider: 'google',
        googleKey: 'test-key',
        language: 'gu',
        force: true,
      });
      expect(sentBody.languageCode).toBe('gu-IN');
      expect(sentBody.regionCode).toBe('IN');
      expect(sentBody.units).toBe('METRIC');
      expect(res.languageCode).toBe('gu-IN');
      // Empty instruction fell back to localized Gujarati maneuver text (not English or Assamese)
      expect(res.steps[0].instruction).toBe(localizeManeuverFallback('TURN_LEFT', 'gu-IN'));
      expect(res.steps[0].distanceText).toBe('450 m');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('7. keeps route cache strictly separated by languageCode so languages never mix', async () => {
    const requestedLangs: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      requestedLangs.push(body.languageCode);
      const instr = body.languageCode === 'hi-IN' ? 'बाएँ मुड़ें' : body.languageCode === 'gu-IN' ? 'ડાબે વળો' : 'Turn left';
      return {
        ok: true,
        json: async () => ({
          routes: [{
            distanceMeters: 900,
            duration: '180s',
            polyline: { encodedPolyline: '' },
            legs: [{
              steps: [{
                distanceMeters: 900,
                navigationInstruction: { maneuver: 'TURN_LEFT', instructions: instr },
                startLocation: { latLng: { latitude: 22.3039, longitude: 70.7931 } },
                endLocation: { latLng: { latitude: 22.2889, longitude: 70.7734 } },
              }],
            }],
          }],
        }),
      } as any;
    });

    try {
      const enRoute = await getOrComputeBookingRoute('cache-lang-booking', 22.3039, 70.7931, 22.2889, 70.7734, {
        provider: 'google',
        googleKey: 'test-key',
        language: 'en',
      });
      // Requesting Hindi for the SAME booking must NOT return the cached English route
      const hiRoute = await getOrComputeBookingRoute('cache-lang-booking', 22.3039, 70.7931, 22.2889, 70.7734, {
        provider: 'google',
        googleKey: 'test-key',
        language: 'hi',
      });
      // Requesting English again hits the English cache (no 3rd API call)
      const enCached = await getOrComputeBookingRoute('cache-lang-booking', 22.3039, 70.7931, 22.2889, 70.7734, {
        provider: 'google',
        googleKey: 'test-key',
        language: 'en',
      });

      expect(requestedLangs).toEqual(['en-IN', 'hi-IN']);
      expect(enRoute.languageCode).toBe('en-IN');
      expect(enRoute.steps[0].instruction).toBe('Turn left');
      expect(hiRoute.languageCode).toBe('hi-IN');
      expect(hiRoute.steps[0].instruction).toBe('बाएँ मुड़ें');
      expect(enCached.steps[0].instruction).toBe('Turn left');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
