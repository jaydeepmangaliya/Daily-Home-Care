import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { exec, one, query } from '../src/db/pool';
import { clearLocationCaches, reverseGeocode } from '../src/modules/location/routes';
import { api, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';

let patient: { accessToken: string; user: any };
let carer: { accessToken: string; user: any };
let elderlyId = 0;

beforeAll(async () => {
  await setupDb();
  patient = await login(freshPhone(), 'PATIENT');
  await exec("DELETE FROM otp_codes WHERE phone = '+919000000001'");
  carer = await login('9000000001'); // Meena Patel in Rajkot
  elderlyId = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!.id;
});

afterEach(async () => {
  clearLocationCaches();
  await exec('DELETE FROM booking_offers');
  await exec('DELETE FROM booking_status_history');
  await exec('DELETE FROM bookings');
});

afterAll(async () => {
  await teardownDb();
});

describe('Primary Address, Someone-Else Booking Snapshot, Service Area & Privacy', () => {
  it('1. Self booking requires and automatically uses the patient primary address', async () => {
    const freshPat = await login(freshPhone(), 'PATIENT');

    // No primary address yet -> blocked with PRIMARY_ADDRESS_REQUIRED
    const noAddr = await api()
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${freshPat.accessToken}`)
      .send({
        serviceId: elderlyId,
        mode: 'nearest',
        bookedFor: 'self',
        startAt: nextTuesdayNoonIst().toISOString(),
        durationMin: 120,
      });
    expect(noAddr.status).toBe(400);
    expect(noAddr.body.error.code).toBe('PRIMARY_ADDRESS_REQUIRED');

    // Set single primary address via PUT /api/v1/addresses/primary
    const put = await api()
      .put('/api/v1/addresses/primary')
      .set('Authorization', `Bearer ${freshPat.accessToken}`)
      .send({
        houseFlat: 'Flat 302, Gokul Dham',
        line1: 'Kalawad Road',
        landmark: 'Near KKV Hall',
        area: 'Kalawad Road',
        city: 'Rajkot',
        state: 'Gujarat',
        pincode: '360005',
        lat: 22.2912,
        lng: 70.7819,
      });
    expect(put.status).toBe(200);
    expect(put.body.data.isPrimary).toBe(true);
    expect(put.body.data.houseFlat).toBe('Flat 302, Gokul Dham');
    expect(put.body.data.city).toBe('Rajkot');
    expect(put.body.data.state).toBe('Gujarat');

    // Self booking without passing addressId automatically uses the primary address
    const book = await api()
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${freshPat.accessToken}`)
      .send({
        serviceId: elderlyId,
        mode: 'nearest',
        bookedFor: 'self',
        startAt: nextTuesdayNoonIst().toISOString(),
        durationMin: 120,
      });
    expect(book.status).toBe(201);
    expect(book.body.data.address.id).toBe(put.body.data.id);
    expect(book.body.data.address.houseFlat).toBe('Flat 302, Gokul Dham');
    expect(book.body.data.address.city).toBe('Rajkot');
  });

  it('2. Someone-else booking stores an inline snapshot on bookings without creating an address-book row, and uses pin lat/lng', async () => {
    const beforeAddrs = await api()
      .get('/api/v1/addresses')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    const countBefore = beforeAddrs.body.data.length;

    const pinLat = 22.2985;
    const pinLng = 70.7905;

    // Nearest carer search uses exact pin lat/lng
    const searchRes = await api()
      .get('/api/v1/carers/search')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .query({ serviceId: elderlyId, lat: pinLat, lng: pinLng, startAt: nextTuesdayNoonIst().toISOString(), durationMin: 120 });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.length).toBeGreaterThan(0);

    // Book for someone else using visitAddress snapshot (no addressId)
    const book = await api()
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        serviceId: elderlyId,
        mode: 'nearest',
        bookedFor: 'other',
        recipientName: 'Kantaben Patel',
        recipientRelation: 'Mother',
        recipientPhone: '9825012345',
        visitAddress: {
          houseFlat: 'Bungalow 7',
          line1: 'Race Course Ring Road',
          area: 'Race Course',
          landmark: 'Near Fun World',
          city: 'Rajkot',
          state: 'Gujarat',
          pincode: '360001',
          lat: pinLat,
          lng: pinLng,
        },
        startAt: nextTuesdayNoonIst().toISOString(),
        durationMin: 120,
      });
    expect(book.status).toBe(201);
    const bookingUuid = book.body.data.id;

    // Verify address book was NOT modified
    const afterAddrs = await api()
      .get('/api/v1/addresses')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(afterAddrs.body.data.length).toBe(countBefore);

    // Verify snapshot columns stored directly on bookings with address_id = NULL
    const row = await one<any>('SELECT address_id, visit_house_flat, visit_line1, visit_city, visit_lat, visit_lng, visit_contact_name FROM bookings WHERE uuid = :u', { u: bookingUuid });
    expect(row.address_id).toBeNull();
    expect(row.visit_house_flat).toBe('Bungalow 7');
    expect(row.visit_line1).toBe('Race Course Ring Road');
    expect(row.visit_city).toBe('Rajkot');
    expect(Number(row.visit_lat)).toBeCloseTo(pinLat, 4);
    expect(Number(row.visit_lng)).toBeCloseTo(pinLng, 4);
    expect(row.visit_contact_name).toBe('Kantaben Patel');
  });

  it('3. Out-of-service city blocks booking with 422 OUT_OF_SERVICE_AREA', async () => {
    // Geocode Jaipur, Rajasthan (not an active launch city)
    const geo = await api()
      .get('/api/v1/location/geocode')
      .query({ city: 'Jaipur', state: 'Rajasthan' });
    expect(geo.status).toBe(200);
    expect(geo.body.data.serviceable).toBe(false);

    // Attempting to book in Jaipur returns 422 OUT_OF_SERVICE_AREA
    const book = await api()
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        serviceId: elderlyId,
        mode: 'nearest',
        bookedFor: 'other',
        recipientName: 'Suresh Sharma',
        recipientRelation: 'Father',
        visitAddress: {
          line1: 'MI Road, Jaipur',
          area: 'MI Road',
          city: 'Jaipur',
          state: 'Rajasthan',
          pincode: '302001',
          lat: geo.body.data.lat,
          lng: geo.body.data.lng,
        },
        startAt: nextTuesdayNoonIst().toISOString(),
        durationMin: 120,
      });
    expect(book.status).toBe(422);
    expect(book.body.error.code).toBe('OUT_OF_SERVICE_AREA');
  });

  it('4. Carer does NOT receive full snapshot address or contact phone before accept, and DOES after accept', async () => {
    const meenaRow = (await one<any>("SELECT uuid FROM users WHERE phone = '+919000000001'"))!;
    const book = await api()
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        serviceId: elderlyId,
        mode: 'direct',
        carerId: meenaRow.uuid,
        bookedFor: 'other',
        recipientName: 'Pravinbhai Mehta',
        recipientRelation: 'Father',
        recipientPhone: '9825099887',
        visitAddress: {
          houseFlat: '12B Sunrise Apartments',
          line1: 'Yagnik Road',
          area: 'Yagnik Road',
          city: 'Rajkot',
          state: 'Gujarat',
          pincode: '360001',
          lat: 22.295,
          lng: 70.789,
        },
        startAt: nextTuesdayNoonIst().toISOString(),
        durationMin: 120,
      });
    expect(book.status).toBe(201);
    const bookingId = book.body.data.id;

    // BEFORE accept: carer sees area only (released === false, no line1, no lat/lng, no phone)
    const beforeDetail = await api()
      .get(`/api/v1/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${carer.accessToken}`);
    expect(beforeDetail.status).toBe(200);
    expect(beforeDetail.body.data.address.released).toBe(false);
    expect(beforeDetail.body.data.address.area).toBe('Yagnik Road');
    expect(beforeDetail.body.data.address.line1).toBeUndefined();
    expect(beforeDetail.body.data.address.lat).toBeUndefined();
    expect(beforeDetail.body.data.recipient.phone).toBeNull();

    // Accept the offer
    const offers = await api().get('/api/v1/offers').set('Authorization', `Bearer ${carer.accessToken}`);
    const offer = offers.body.data.find((o: any) => o.bookingId === bookingId);
    expect(offer).toBeTruthy();
    const acc = await api().post(`/api/v1/offers/${offer.offerId}/accept`).set('Authorization', `Bearer ${carer.accessToken}`);
    expect(acc.status).toBe(200);

    // AFTER accept: carer receives full address, pin lat/lng, and contact phone (plus masked)
    const afterDetail = await api()
      .get(`/api/v1/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${carer.accessToken}`);
    expect(afterDetail.status).toBe(200);
    expect(afterDetail.body.data.address.released).toBe(true);
    expect(afterDetail.body.data.address.houseFlat).toBe('12B Sunrise Apartments');
    expect(afterDetail.body.data.address.line1).toBe('Yagnik Road');
    expect(afterDetail.body.data.address.lat).toBeCloseTo(22.295, 3);
    expect(afterDetail.body.data.recipient.phone).toBe('+919825099887');
    expect(afterDetail.body.data.recipient.contactMasked).toBeTruthy();
  });

  it('5. Users with several old addresses migrate to one primary while leaving older rows untouched in DB', async () => {
    const multiUser = await login(freshPhone(), 'PATIENT');
    const userRow = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: multiUser.user.id }))!;

    // Insert 3 historical addresses directly with is_primary = 0
    await exec(
      `INSERT INTO addresses (uuid, user_id, label, line1, area, lat, lng, is_primary)
       VALUES (UUID(), :u, 'Old 1', 'Street 1', 'Area 1', 22.29, 70.78, 0),
              (UUID(), :u, 'Old 2', 'Street 2', 'Area 2', 22.30, 70.79, 0),
              (UUID(), :u, 'Latest', 'Street 3', 'Area 3', 22.31, 70.80, 0)`,
      { u: userRow.id },
    );

    // Run the exact migration 008 promotion SQL for this user
    await exec(
      `UPDATE addresses a
       JOIN (SELECT user_id, MAX(id) AS latest_id FROM addresses WHERE deleted_at IS NULL AND user_id = :u GROUP BY user_id) latest
         ON latest.latest_id = a.id
       SET a.is_primary = 1`,
      { u: userRow.id },
    );

    const primaryRes = await api()
      .get('/api/v1/addresses/primary')
      .set('Authorization', `Bearer ${multiUser.accessToken}`);
    expect(primaryRes.status).toBe(200);
    expect(primaryRes.body.data.label).toBe('Latest');
    expect(primaryRes.body.data.isPrimary).toBe(true);

    // Older rows remain untouched in DB with is_primary = 0
    const allRows = await query<any>('SELECT label, is_primary FROM addresses WHERE user_id = :u ORDER BY id ASC', { u: userRow.id });
    expect(allRows.length).toBe(3);
    expect(allRows.filter((r) => r.is_primary === 1).length).toBe(1);
    expect(allRows[2].is_primary).toBe(1);
  });

  it('6. Geocoding failure falls back gracefully to manual address entry without throwing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network down'));
    try {
      const geo = await reverseGeocode(22.3039, 70.8022);
      expect(geo.manualFallback).toBe(true);
      expect(geo.lat).toBe(22.3039);
      expect(geo.lng).toBe(70.8022);
      expect(geo.city).toBeTruthy();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
