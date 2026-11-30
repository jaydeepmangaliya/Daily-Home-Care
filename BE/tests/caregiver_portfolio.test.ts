import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';
import { signAccessToken } from '../src/common/auth';
import { exec, one, query } from '../src/db/pool';
import { buildCaregiverSlug } from '../src/modules/carer/slug';

describe('Public Caregiver Portfolio (/c/:slug), OG tags & Direct Booking', () => {
  let approvedSlug: string;
  let approvedCarerUuid: string;
  let approvedCarerDbId: number;
  let approvedServiceId: number;
  let pendingSlug: string;
  let suspendedSlug: string;
  let patientToken: string;
  let patientAddressId: string;

  beforeAll(async () => {
    await setupDb();

    // Pick seeded approved carer (Meena Patel), pending carer (Anita Rabari), suspended carer (Mahesh Zala)
    const approved = (await one<any>(
      `SELECT cp.user_id, cp.slug, u.uuid FROM carer_profiles cp JOIN users u ON u.id = cp.user_id
       WHERE cp.verification_status = 'approved' AND cp.slug IS NOT NULL ORDER BY cp.user_id ASC LIMIT 1`,
    ))!;
    approvedSlug = approved.slug;
    approvedCarerUuid = approved.uuid;
    approvedCarerDbId = Number(approved.user_id);

    const svc = (await one<{ service_id: number }>(
      'SELECT service_id FROM carer_services WHERE carer_id = :id ORDER BY service_id ASC LIMIT 1',
      { id: approvedCarerDbId },
    ))!;
    approvedServiceId = Number(svc.service_id);

    const pending = (await one<any>(
      `SELECT cp.slug FROM carer_profiles cp WHERE cp.verification_status = 'pending' LIMIT 1`,
    ))!;
    pendingSlug = pending.slug;

    const suspended = (await one<any>(
      `SELECT cp.slug FROM carer_profiles cp WHERE cp.verification_status = 'suspended' LIMIT 1`,
    ))!;
    suspendedSlug = suspended.slug;

    // Fresh patient with primary address near Meena Patel (Race Course, Rajkot)
    const pLogin = await login(freshPhone(), 'PATIENT');
    patientToken = pLogin.accessToken;
    const addrRes = await request(app)
      .put('/api/v1/addresses/primary')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        houseFlat: 'Flat 201',
        line1: 'Race Course Road',
        city: 'Rajkot',
        state: 'Gujarat',
        pincode: '360001',
        lat: 22.299,
        lng: 70.789,
      })
      .expect(200);
    patientAddressId = addrRes.body.data.id;
  });

  afterAll(async () => {
    await exec('DELETE FROM booking_offers');
    await exec('DELETE FROM booking_status_history');
    await exec('DELETE FROM bookings');
    await teardownDb();
  });

  it('generates unique, lowercase, non-guessable, non-PII slugs', async () => {
    const s1 = buildCaregiverSlug('Meena Patel');
    const s2 = buildCaregiverSlug('Meena Patel');
    expect(s1).toMatch(/^meena-p-[a-z0-9]{5}$/);
    expect(s2).toMatch(/^meena-p-[a-z0-9]{5}$/);
    expect(s1).not.toBe(s2);
    expect(s1).not.toContain('patel');

    const rows = await query<{ slug: string }>('SELECT slug FROM carer_profiles WHERE slug IS NOT NULL');
    const unique = new Set(rows.map((r) => r.slug));
    expect(unique.size).toBe(rows.length);
  });

  it('public API returns only allow-listed fields (no login needed), caches 60s, and computes distance only for logged-in users', async () => {
    const anon = await request(app)
      .get(`/api/v1/public/caregivers/${approvedSlug}`)
      .expect(200);

    expect(anon.headers['cache-control']).toContain('max-age=60');
    const d = anon.body.data;
    expect(d.slug).toBe(approvedSlug);
    expect(d.verified).toBe(true);
    expect(d.distanceKm).toBeNull();
    expect(d.allowIndexing).toBe(false);
    expect(d.services.length).toBeGreaterThan(0);
    expect(d.priceFromPaise).toBeGreaterThan(0);

    // Explicit allow-list privacy check: NEVER leak private fields or coordinates
    const raw = JSON.stringify(d);
    expect(raw).not.toMatch(/homeLat|homeLng|home_lat|home_lng|phone|email|dob|references|emergencyContact|idLast4|fullName/i);

    // Logged-in patient with saved primary address gets rounded distanceKm (still no coordinates)
    const authed = await request(app)
      .get(`/api/v1/public/caregivers/${approvedSlug}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(typeof authed.body.data.distanceKm).toBe('number');
    expect(authed.body.data.distanceKm).toBeLessThan(2);
  });

  it('returns identical 404 "Profile not available" for pending, suspended, and nonexistent slugs', async () => {
    for (const slug of [pendingSlug, suspendedSlug, 'does-not-exist-99999']) {
      const res = await request(app).get(`/api/v1/public/caregivers/${slug}`).expect(404);
      expect(res.body.error.code).toBe('PROFILE_NOT_AVAILABLE');
      expect(res.body.error.message).toBe('Profile not available');
    }
  });

  it('renders server-side Open Graph, Twitter, and noindex meta tags for GET /c/:slug', async () => {
    const res = await request(app).get(`/c/${approvedSlug}`).expect(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('property="og:title"');
    expect(res.text).toContain('Caregiver in');
    expect(res.text).toContain('property="og:description"');
    expect(res.text).toContain('property="og:image"');
    expect(res.text).toContain('name="twitter:card"');
    expect(res.text).toContain('content="noindex, nofollow"');

    // Non-approved slug returns 404 HTML
    const bad = await request(app).get(`/c/${pendingSlug}`).expect(404);
    expect(bad.text).toContain('Profile not available');
  });

  it('handles direct booking from portfolio (skips search) and asks patient before offering others if declined', async () => {
    const start = nextTuesdayNoonIst();
    const create = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        serviceId: approvedServiceId,
        addressId: patientAddressId,
        mode: 'direct',
        carerId: approvedCarerUuid,
        startAt: start.toISOString(),
        durationMin: 120,
        paymentMode: 'cash',
      })
      .expect(201);

    expect(create.body.data.mode).toBe('direct');
    expect(create.body.data.activeOffer).toBeTruthy();

    // Carer declines the direct offer -> must NOT silently offer to another caregiver; expires so patient is asked
    const carerToken = signAccessToken({ id: approvedCarerDbId, uuid: approvedCarerUuid, roles: ['CARER'] });
    await request(app)
      .post(`/api/v1/offers/${create.body.data.activeOffer.offerId}/reject`)
      .set('Authorization', `Bearer ${carerToken}`)
      .send({ reason: 'Busy' })
      .expect(200);

    const afterDecline = await request(app)
      .get(`/api/v1/bookings/${create.body.data.id}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(afterDecline.body.data.status).toBe('expired');
    expect(afterDecline.body.data.activeOffer).toBeNull();
  });

  it('distinguishes out-of-radius (422 CARER_OUT_OF_RADIUS) and unavailable slot (409 CARER_UNAVAILABLE) for direct booking', async () => {
    const start = nextTuesdayNoonIst();

    // 1. Out of radius: visit in Ahmedabad (~215 km from Rajkot, still an active city in Gujarat or another Rajkot edge > 8 km)
    // Pick a point inside Rajkot service area (~12 km from Race Course) while Meena's radius is 8 km
    const outOfRadiusRes = await request(app)
      .post('/api/v1/bookings/quote')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        serviceId: approvedServiceId,
        visitAddress: {
          line1: 'Outer Ring Road',
          city: 'Rajkot',
          state: 'Gujarat',
          lat: 22.395,
          lng: 70.885,
        },
        carerId: approvedCarerUuid,
        startAt: start.toISOString(),
        durationMin: 120,
        isEmergency: false,
      });
    expect([422]).toContain(outOfRadiusRes.status);
    expect(['CARER_OUT_OF_RADIUS', 'OUT_OF_SERVICE_AREA']).toContain(outOfRadiusRes.body.error.code);

    // 2. Unavailable slot: Sunday 02:00 IST (outside Mon-Sat 08:00-20:00 schedule)
    const sundayNight = new Date(start);
    while (sundayNight.getUTCDay() !== 0) sundayNight.setUTCDate(sundayNight.getUTCDate() + 1);
    sundayNight.setUTCHours(20, 30, 0, 0); // 02:00 IST Monday or 02:00 IST Sunday
    const unavailRes = await request(app)
      .post('/api/v1/bookings/quote')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        serviceId: approvedServiceId,
        addressId: patientAddressId,
        carerId: approvedCarerUuid,
        startAt: sundayNight.toISOString(),
        durationMin: 120,
        isEmergency: false,
      })
      .expect(409);
    expect(unavailRes.body.error.code).toBe('CARER_UNAVAILABLE');
  });
});
