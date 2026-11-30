import { describe, expect, it } from 'vitest';
import { boundingBox, estimateTravelMinutes, haversineKm } from '../src/common/geo';
import { normalizeIndianPhone } from '../src/common/phone';
import { istSegments } from '../src/common/time';

describe('geo', () => {
  it('Rajkot -> Ahmedabad is ~195-200 km (catches swapped lat/lng)', () => {
    const km = haversineKm(22.3039, 70.8022, 23.0225, 72.5714);
    expect(km).toBeGreaterThan(190);
    expect(km).toBeLessThan(205);
  });
  it('bounding box contains every point within the radius', () => {
    const b = boundingBox(22.3039, 70.8022, 10);
    for (const [dLat, dLng] of [[0.09, 0], [-0.09, 0], [0, 0.097], [0, -0.097]]) {
      const lat = 22.3039 + dLat, lng = 70.8022 + dLng;
      if (haversineKm(22.3039, 70.8022, lat, lng) <= 10) {
        expect(lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng).toBe(true);
      }
    }
  });
  it('travel time estimate has a 5 minute floor', () => {
    expect(estimateTravelMinutes(0.1)).toBe(5);
    expect(estimateTravelMinutes(10)).toBe(42);
  });
});

describe('phone', () => {
  it('normalises Indian numbers', () => {
    expect(normalizeIndianPhone('98765 43210')).toBe('+919876543210');
    expect(normalizeIndianPhone('+91-9876543210')).toBe('+919876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('+919876543210');
  });
  it('rejects bad numbers', () => {
    expect(() => normalizeIndianPhone('12345')).toThrow();
    expect(() => normalizeIndianPhone('5876543210')).toThrow();
  });
});

describe('IST segments', () => {
  it('same-day booking is one segment (UTC 06:30 = IST 12:00)', () => {
    const s = istSegments(new Date('2026-12-01T06:30:00Z'), new Date('2026-12-01T08:30:00Z')); // Tue
    expect(s).toEqual([{ weekday: 2, start: '12:00:00', end: '14:00:00' }]);
  });
  it('night shift across midnight splits in two (IST 22:00 -> 06:00)', () => {
    const s = istSegments(new Date('2026-12-01T16:30:00Z'), new Date('2026-12-02T00:30:00Z'));
    expect(s).toEqual([
      { weekday: 2, start: '22:00:00', end: '23:59:59' },
      { weekday: 3, start: '00:00:00', end: '06:00:00' },
    ]);
  });
  it('UTC date differs from IST date near midnight', () => {
    // 2026-12-01 19:00 UTC = 2026-12-02 00:30 IST (Wednesday)
    const s = istSegments(new Date('2026-12-01T19:00:00Z'), new Date('2026-12-01T20:00:00Z'));
    expect(s[0].weekday).toBe(3);
  });
});
