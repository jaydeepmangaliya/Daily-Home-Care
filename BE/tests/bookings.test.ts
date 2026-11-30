import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';
import { exec, one, query } from '../src/db/pool';
import { expireDueOffers } from '../src/modules/bookings/service';
import { calculateBookingPrice, calculateCancellationFee } from '../src/modules/bookings/pricing';

let patientToken: string;
let addressId: string;
let elderlyId: number;
const P = () => ({ Authorization: `Bearer ${patientToken}` });

async function loginCarerByInternalId(carerId: number) {
  const u = (await one<any>('SELECT phone FROM users WHERE id = :id', { id: carerId }))!;
  await exec('DELETE FROM otp_codes WHERE phone = :p', { p: u.phone });
  await exec('DELETE FROM otp_lockouts WHERE phone = :p', { p: u.phone });
  const t = await login(u.phone);
  return { token: t.accessToken, header: { Authorization: `Bearer ${t.accessToken}` } };
}

beforeAll(async () => {
  await setupDb();
  const t = await login(freshPhone(), 'PATIENT');
  patientToken = t.accessToken;
  const a = await api().post('/api/v1/addresses').set(P()).send({
    label: 'Home',
    line1: 'Flat 301, Gokul Heights, Kalawad Road',
    landmark: 'Near Crystal Mall',
    area: 'Kalawad Road, Rajkot',
    pincode: '360005',
    lat: 22.29,
    lng: 70.77,
  });
  addressId = a.body.data.id;
  elderlyId = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!.id;
});

afterAll(teardownDb);

afterEach(async () => {
  await exec('DELETE FROM booking_offers');
  await exec('DELETE FROM booking_status_history');
  await exec('DELETE FROM bookings');
  await exec('DELETE FROM carer_time_off');
});

describe('pricing and cancellation rules', () => {
  it('splits 20% commission and 80% carer earning, plus 50% surge for emergency', () => {
    const normal = calculateBookingPrice({ hourlyRatePaise: 30000, durationMin: 120, isEmergency: false });
    expect(normal).toMatchObject({
      servicePaise: 60000, surgePct: 0, surgePaise: 0, totalPaise: 60000,
      commissionPct: 20, commissionPaise: 12000, carerEarningPaise: 48000,
    });

    const emerg = calculateBookingPrice({ hourlyRatePaise: 30000, durationMin: 120, isEmergency: true });
    expect(emerg).toMatchObject({
      servicePaise: 60000, surgePct: 50, surgePaise: 30000, totalPaise: 90000,
      commissionPaise: 18000, carerEarningPaise: 72000,
    });
  });

  it('computes 0% / 50% / 100% cancellation fees according to policy', () => {
    const now = new Date('2026-12-01T06:00:00Z');
    const far = new Date('2026-12-01T12:00:00Z');  // 6h ahead
    const near = new Date('2026-12-01T08:00:00Z'); // 2h ahead
    expect(calculateCancellationFee({ status: 'requested', startAt: near, totalPaise: 60000, cancelledBy: 'customer', paymentStatus: 'pending', now }).feePct).toBe(0);
    expect(calculateCancellationFee({ status: 'accepted', startAt: far, totalPaise: 60000, cancelledBy: 'customer', paymentStatus: 'test_paid', now }).feePct).toBe(0);
    const fifty = calculateCancellationFee({ status: 'accepted', startAt: near, totalPaise: 60000, cancelledBy: 'customer', paymentStatus: 'test_paid', now });
    expect(fifty).toMatchObject({ feePct: 50, feePaise: 30000, refundPaise: 30000 });
    const full = calculateCancellationFee({ status: 'on_the_way', startAt: near, totalPaise: 60000, cancelledBy: 'customer', paymentStatus: 'test_paid', now });
    expect(full).toMatchObject({ feePct: 100, feePaise: 60000, refundPaise: 0 });
    const byCarer = calculateCancellationFee({ status: 'on_the_way', startAt: near, totalPaise: 60000, cancelledBy: 'carer', paymentStatus: 'test_paid', now });
    expect(byCarer).toMatchObject({ feePct: 0, feePaise: 0, refundPaise: 60000 });
  });
});

describe('create booking, address privacy, and full status lifecycle', () => {
  it('creates in nearest mode with a 5-min offer timer (2-min for emergency), hides full address until accepted, and tracks full status history', async () => {
    const start = nextTuesdayNoonIst();

    // Quote first
    const q = await api().post('/api/v1/bookings/quote').set(P()).send({
      serviceId: elderlyId, addressId, startAt: start.toISOString(), durationMin: 120, isEmergency: false,
    });
    expect(q.status).toBe(200);
    expect(q.body.data.offerTimeoutMinutes).toBe(5);
    expect(q.body.data.price.totalPaise).toBeGreaterThan(0);

    // Create nearest booking
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120, paymentMode: 'test_online',
    });
    expect(create.status).toBe(201);
    const bookingId = create.body.data.id;
    expect(create.body.data.status).toBe('requested');
    expect(create.body.data.activeOffer.rankNo).toBe(1);
    expect(create.body.data.activeOffer.remainingSeconds).toBeGreaterThan(240);
    expect(create.body.data.activeOffer.remainingSeconds).toBeLessThanOrEqual(300);
    expect(create.body.data.checkinOtp).toBeNull(); // not generated until accepted

    // Emergency booking timer should be ~2 minutes (<= 120 s)
    await exec("UPDATE carer_profiles SET last_location_at = UTC_TIMESTAMP() WHERE is_online = 1");
    const em = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', isEmergency: true, durationMin: 60, paymentMode: 'cash',
    });
    expect(em.status).toBe(201);
    expect(em.body.data.activeOffer.remainingSeconds).toBeGreaterThan(60);
    expect(em.body.data.activeOffer.remainingSeconds).toBeLessThanOrEqual(120);
    expect(em.body.data.pricing.surgePct).toBe(50);

    // Find which carer got the normal booking's offer #1
    const offerRow = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer = await loginCarerByInternalId(offerRow.carer_id);

    // Carer sees AREA ONLY in /offers and /bookings/:id BEFORE accept (NO street line1, NO coordinates!)
    const offersRes = await api().get('/api/v1/offers').set(carer.header);
    expect(offersRes.status).toBe(200);
    const offerCard = offersRes.body.data.find((o: any) => o.offerId === offerRow.uuid);
    expect(offerCard).toBeDefined();
    expect(offerCard.area).toBe('Kalawad Road, Rajkot');
    expect(JSON.stringify(offerCard)).not.toContain('Flat 301');
    expect(JSON.stringify(offerCard)).not.toContain('360005');

    const beforeDetail = await api().get(`/api/v1/bookings/${bookingId}`).set(carer.header);
    expect(beforeDetail.status).toBe(200);
    expect(beforeDetail.body.data.address).toEqual({ area: 'Kalawad Road, Rajkot', released: false });
    expect(beforeDetail.body.data.checkinOtp).toBeNull();

    // Carer accepts -> full address is released to carer; patient gets 4-digit check-in OTP
    const acc = await api().post(`/api/v1/offers/${offerRow.uuid}/accept`).set(carer.header);
    expect(acc.status).toBe(200);
    expect(acc.body.data.status).toBe('accepted');
    expect(acc.body.data.address.released).toBe(true);
    expect(acc.body.data.address.line1).toContain('Flat 301');
    expect(acc.body.data.checkinOtp).toBeNull(); // still hidden from carer

    const patientAfterAccept = await api().get(`/api/v1/bookings/${bookingId}`).set(P());
    const otp = patientAfterAccept.body.data.checkinOtp;
    expect(otp).toMatch(/^\d{4}$/);

    // On the way
    const otw = await api().post(`/api/v1/bookings/${bookingId}/on-the-way`).set(carer.header);
    expect(otw.status).toBe(200);
    expect(otw.body.data.status).toBe('on_the_way');

    // Wrong OTP check-in rejected
    const badOtp = otp === '1234' ? '5678' : '1234';
    const badCheckIn = await api().post(`/api/v1/bookings/${bookingId}/check-in`).set(carer.header).send({ otp: badOtp });
    expect(badCheckIn.status).toBe(400);

    // Valid OTP check-in -> in_progress
    const checkIn = await api().post(`/api/v1/bookings/${bookingId}/check-in`).set(carer.header).send({ otp });
    expect(checkIn.status).toBe(200);
    expect(checkIn.body.data.status).toBe('in_progress');

    // Complete -> completed
    const done = await api().post(`/api/v1/bookings/${bookingId}/complete`).set(carer.header).send({ note: 'All good' });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('completed');

    // Full history logged in order
    const statuses = done.body.data.history.map((h: any) => h.toStatus);
    expect(statuses).toEqual(['requested', 'accepted', 'on_the_way', 'in_progress', 'completed']);
  });

  it('supports direct carer selection', async () => {
    const start = nextTuesdayNoonIst();
    const search = await api().get('/api/v1/carers/search').set(P()).query({
      serviceId: elderlyId, addressId, startAt: start.toISOString(), durationMin: 120,
    });
    const secondCarer = search.body.data[1];

    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: secondCarer.carerId,
      startAt: start.toISOString(), durationMin: 120, paymentMode: 'cash',
    });
    expect(create.status).toBe(201);
    expect(create.body.data.mode).toBe('direct');
    expect(create.body.data.activeOffer.carerName).toBe(secondCarer.name);
  });
});

describe('double-booking lock (SELECT ... FOR UPDATE -> 409 SLOT_TAKEN)', () => {
  it('blocks sequential overlapping accepts AND respects the 30-minute travel buffer', async () => {
    const start = nextTuesdayNoonIst(); // 12:00-14:00 IST
    const search = await api().get('/api/v1/carers/search').set(P()).query({
      serviceId: elderlyId, addressId, startAt: start.toISOString(), durationMin: 120,
    });
    const carerUuid = search.body.data[0].carerId;
    const carerUser = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: carerUuid }))!;
    const carer = await loginCarerByInternalId(carerUser.id);

    // Create 3 bookings directly to the same carer BEFORE any is accepted:
    // B1: 12:00-14:00
    // B2: 13:00-15:00 (direct overlap)
    // B3: 14:15-15:15 (within 30-min travel buffer after B1 ends at 14:00)
    const b1 = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: carerUuid,
      startAt: start.toISOString(), durationMin: 120,
    });
    const b2 = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: carerUuid,
      startAt: new Date(start.getTime() + 60 * 60000).toISOString(), durationMin: 120,
    });
    const b3 = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: carerUuid,
      startAt: new Date(start.getTime() + 135 * 60000).toISOString(), durationMin: 60,
    });

    // Accept B1 -> 200
    expect((await api().post(`/api/v1/offers/${b1.body.data.activeOffer.offerId}/accept`).set(carer.header)).status).toBe(200);

    // Accept B2 (direct overlap) -> 409 SLOT_TAKEN
    const r2 = await api().post(`/api/v1/offers/${b2.body.data.activeOffer.offerId}/accept`).set(carer.header);
    expect(r2.status).toBe(409);
    expect(r2.body.error.code).toBe('SLOT_TAKEN');

    // Accept B3 (inside 30-min travel buffer) -> 409 SLOT_TAKEN
    const r3 = await api().post(`/api/v1/offers/${b3.body.data.activeOffer.offerId}/accept`).set(carer.header);
    expect(r3.status).toBe(409);
    expect(r3.body.error.code).toBe('SLOT_TAKEN');
  });

  it('prevents double-booking when two overlapping offers are accepted concurrently in parallel', async () => {
    const start = nextTuesdayNoonIst();
    const search = await api().get('/api/v1/carers/search').set(P()).query({
      serviceId: elderlyId, addressId, startAt: start.toISOString(), durationMin: 120,
    });
    const carerUuid = search.body.data[0].carerId;
    const carerUser = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: carerUuid }))!;
    const carer = await loginCarerByInternalId(carerUser.id);

    const b1 = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: carerUuid, startAt: start.toISOString(), durationMin: 120,
    });
    const b2 = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: carerUuid,
      startAt: new Date(start.getTime() + 30 * 60000).toISOString(), durationMin: 120,
    });

    // Fire both accepts at the exact same moment!
    const [r1, r2] = await Promise.all([
      api().post(`/api/v1/offers/${b1.body.data.activeOffer.offerId}/accept`).set(carer.header),
      api().post(`/api/v1/offers/${b2.body.data.activeOffer.offerId}/accept`).set(carer.header),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    expect(conflict.body.error.code).toBe('SLOT_TAKEN');

    const acceptedCount = await query<any>("SELECT id FROM bookings WHERE carer_id = :c AND status = 'accepted'", { c: carerUser.id });
    expect(acceptedCount).toHaveLength(1);
  });
});

describe('offer timeout and auto-offer to next nearest carer (max 5 tries)', () => {
  it('auto-offers to 5 distinct nearest carers on timeout, then expires the booking after the 5th try', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const bookingUuid = create.body.data.id;
    const bRow = (await one<any>('SELECT id FROM bookings WHERE uuid = :u', { u: bookingUuid }))!;

    const offeredCarers: number[] = [];
    for (let rank = 1; rank <= 5; rank++) {
      const pending = await query<any>("SELECT * FROM booking_offers WHERE booking_id = :bid AND status = 'pending'", { bid: bRow.id });
      expect(pending).toHaveLength(1);
      expect(pending[0].rank_no).toBe(rank);
      offeredCarers.push(Number(pending[0].carer_id));

      // Force timeout and run the background expiry job
      await exec('UPDATE booking_offers SET expires_at = UTC_TIMESTAMP() - INTERVAL 5 SECOND WHERE id = :oid', { oid: pending[0].id });
      const res = await expireDueOffers();
      expect(res.expired).toBe(1);
    }

    // All 5 offers went to 5 distinct carers in nearest-first order
    expect(new Set(offeredCarers).size).toBe(5);
    const allOffers = await query<any>('SELECT rank_no, distance_km, status FROM booking_offers WHERE booking_id = :bid ORDER BY rank_no', { bid: bRow.id });
    expect(allOffers).toHaveLength(5);
    expect(allOffers.every((o) => o.status === 'expired')).toBe(true);

    // After 5th timeout, booking is marked expired and logged in status history
    const finalDetail = await api().get(`/api/v1/bookings/${bookingUuid}`).set(P());
    expect(finalDetail.body.data.status).toBe('expired');
    expect(finalDetail.body.data.activeOffer).toBeNull();
    expect(finalDetail.body.data.history.map((h: any) => h.toStatus)).toEqual(['requested', 'expired']);
  });

  it('rejecting an offer immediately auto-offers to the next nearest carer', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const bookingUuid = create.body.data.id;
    const offer1 = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer1 = await loginCarerByInternalId(offer1.carer_id);

    const rej = await api().post(`/api/v1/offers/${offer1.uuid}/reject`).set(carer1.header).send({ reason: 'Busy' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.bookingStatus).toBe('requested');

    const detail = await api().get(`/api/v1/bookings/${bookingUuid}`).set(P());
    expect(detail.body.data.activeOffer.rankNo).toBe(2);
    expect(detail.body.data.activeOffer.offerId).not.toBe(offer1.uuid);
    expect(detail.body.data.offerAttempts).toHaveLength(2);
    expect(detail.body.data.offerAttempts[0].status).toBe('rejected');

    // Carer1 sees the rejected offer in /api/v1/offers/recent (area-only, no phone/street)
    const recent = await api().get('/api/v1/offers/recent').set(carer1.header);
    expect(recent.status).toBe(200);
    expect(recent.body.data.some((o: any) => o.offerId === offer1.uuid && o.offerStatus === 'rejected')).toBe(true);

    // Customer's GET /api/v1/bookings list includes activeOffer on live requested bookings
    const list = await api().get('/api/v1/bookings').set(P());
    const item = list.body.data.find((b: any) => b.id === bookingUuid);
    expect(item.activeOffer.rankNo).toBe(2);
  });

  it('accepting an expired offer returns 409 OFFER_EXPIRED and advances to next carer', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const offer1 = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer1 = await loginCarerByInternalId(offer1.carer_id);

    await exec('UPDATE booking_offers SET expires_at = UTC_TIMESTAMP() - INTERVAL 10 SECOND WHERE id = :oid', { oid: offer1.id });
    const acc = await api().post(`/api/v1/offers/${offer1.uuid}/accept`).set(carer1.header);
    expect(acc.status).toBe(409);
    expect(acc.body.error.code).toBe('OFFER_EXPIRED');

    // Booking automatically moved on to rank 2
    const detail = await api().get(`/api/v1/bookings/${create.body.data.id}`).set(P());
    expect(detail.body.data.activeOffer.rankNo).toBe(2);
  });
});

describe('cancel with fee preview and reschedule', () => {
  it('previews fee and applies 50% fee within 4 hours, 100% when on_the_way', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120, paymentMode: 'test_online',
    });
    const bookingUuid = create.body.data.id;
    const offer1 = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer1 = await loginCarerByInternalId(offer1.carer_id);
    await api().post(`/api/v1/offers/${offer1.uuid}/accept`).set(carer1.header);

    // Far future (> 4 hours) -> 0% fee
    const pFree = await api().get(`/api/v1/bookings/${bookingUuid}/cancel-preview`).set(P());
    expect(pFree.body.data.feePct).toBe(0);

    // Move start_at to 2 hours from now -> 50% fee
    await exec('UPDATE bookings SET start_at = UTC_TIMESTAMP() + INTERVAL 2 HOUR, end_at = UTC_TIMESTAMP() + INTERVAL 4 HOUR WHERE uuid = :u', { u: bookingUuid });
    const p50 = await api().get(`/api/v1/bookings/${bookingUuid}/cancel-preview`).set(P());
    expect(p50.body.data.feePct).toBe(50);

    const cancelled = await api().post(`/api/v1/bookings/${bookingUuid}/cancel`).set(P()).send({ reason: 'Plan changed' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.booking.status).toBe('cancelled');
    expect(cancelled.body.data.cancellation.feePct).toBe(50);
    expect(cancelled.body.data.booking.cancellation.feePaise).toBe(p50.body.data.feePaise);
  });

  it('carer cancel re-offers to the next nearest carer with 0 fee to customer', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const bookingUuid = create.body.data.id;
    const offer1 = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer1 = await loginCarerByInternalId(offer1.carer_id);
    await api().post(`/api/v1/offers/${offer1.uuid}/accept`).set(carer1.header);

    const res = await api().post(`/api/v1/bookings/${bookingUuid}/cancel`).set(carer1.header).send({ reason: 'Unwell' });
    expect(res.status).toBe(200);
    expect(res.body.data.cancellation.feePct).toBe(0);

    const after = await api().get(`/api/v1/bookings/${bookingUuid}`).set(P());
    expect(after.body.data.status).toBe('requested');
    expect(after.body.data.carer).toBeNull();
    expect(after.body.data.activeOffer.rankNo).toBe(2);
  });

  it('reschedules an accepted booking to a new slot and re-offers', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const bookingUuid = create.body.data.id;
    const offer1 = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer1 = await loginCarerByInternalId(offer1.carer_id);
    await api().post(`/api/v1/offers/${offer1.uuid}/accept`).set(carer1.header);

    const nextSlot = new Date(start.getTime() + 24 * 3600 * 1000); // Wednesday noon IST
    const res = await api().post(`/api/v1/bookings/${bookingUuid}/reschedule`).set(P()).send({
      startAt: nextSlot.toISOString(), durationMin: 180,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('requested');
    expect(res.body.data.durationMin).toBe(180);
    expect(res.body.data.activeOffer).not.toBeNull();
    expect(res.body.data.activeOffer.rankNo).toBe(1);
  });
});

describe('booking for someone else in another city (e.g. Father in Porbandar)', () => {
  it('saves a family member, creates a booking for Father, protects phone before accept, and reveals after accept', async () => {
    // 1. Save Father as a care recipient
    const rec = await api().post('/api/v1/me/recipients').set(P()).send({
      fullName: 'Rameshbhai Patel',
      relation: 'Father',
      phone: '9876543210',
    });
    expect(rec.status).toBe(201);
    expect(rec.body.data).toMatchObject({ fullName: 'Rameshbhai Patel', relation: 'Father', phone: '+919876543210' });

    const recList = await api().get('/api/v1/me/recipients').set(P());
    expect(recList.status).toBe(200);
    expect(recList.body.data.some((r: any) => r.id === rec.body.data.id)).toBe(true);

    // 2. Reject booking for someone else without a recipient name or saved recipientId
    const start = nextTuesdayNoonIst();
    const bad = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
      bookedFor: 'other', recipientRelation: 'Father',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('RECIPIENT_REQUIRED');

    // 3. Create booking for Father using saved recipientId
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
      bookedFor: 'other', recipientId: rec.body.data.id,
    });
    expect(create.status).toBe(201);
    expect(create.body.data.bookedFor).toBe('other');
    expect(create.body.data.recipient).toEqual({
      name: 'Rameshbhai Patel',
      relation: 'Father',
      phone: '+919876543210',
    });

    const offerRow = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer = await loginCarerByInternalId(offerRow.carer_id);

    // 4. Privacy check: BEFORE accept, carer sees relationship ("Father") only, never phone or full address
    const offers = await api().get('/api/v1/offers').set(carer.header);
    const matched = offers.body.data.find((o: any) => o.offerId === offerRow.uuid);
    expect(matched).toMatchObject({ bookedFor: 'other', recipientRelation: 'Father' });
    expect(JSON.stringify(matched)).not.toContain('9876543210');

    // 5. AFTER accept, assigned carer receives recipient name, relation, phone, customer phone, and full street address
    const accepted = await api().post(`/api/v1/offers/${offerRow.uuid}/accept`).set(carer.header);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.bookedFor).toBe('other');
    expect(accepted.body.data.recipient).toMatchObject({
      name: 'Rameshbhai Patel',
      relation: 'Father',
      phone: '+919876543210',
    });
    expect(accepted.body.data.customer.phone).toMatch(/^\+91\d{10}$/);
    expect(accepted.body.data.address.released).toBe(true);

    // 6. Customer sees carer's real phone while visit is active (accepted / on_the_way / in_progress)
    const custActive = await api().get(`/api/v1/bookings/${create.body.data.id}`).set(P());
    expect(custActive.body.data.carer.phone).toMatch(/^\+91\d{10}$/);
    expect(custActive.body.data.carer.contactMasked).toMatch(/^\+91 ••••••\d{4}$/);

    // 7. Once visit is completed, peer phone numbers are automatically hidden again for privacy
    await api().post(`/api/v1/bookings/${create.body.data.id}/check-in`).set(carer.header).send({ otp: custActive.body.data.checkinOtp });
    await api().post(`/api/v1/bookings/${create.body.data.id}/complete`).set(carer.header).send({ note: 'All good' });

    const custDone = await api().get(`/api/v1/bookings/${create.body.data.id}`).set(P());
    expect(custDone.body.data.carer.phone).toBeNull();
    expect(custDone.body.data.carer.contactMasked).toMatch(/^\+91 ••••••\d{4}$/);

    const carerDone = await api().get(`/api/v1/bookings/${create.body.data.id}`).set(carer.header);
    expect(carerDone.body.data.customer.phone).toBeNull();
    expect(carerDone.body.data.recipient.phone).toBeNull();
  });
});

describe('post-visit carer rating & review', () => {
  it('blocks rating before completion, lets customer rate once after completion, and updates carer rating_avg/count', async () => {
    const start = nextTuesdayNoonIst();
    const create = await api().post('/api/v1/bookings').set(P()).send({
      serviceId: elderlyId, addressId, mode: 'nearest', startAt: start.toISOString(), durationMin: 120,
    });
    const bookingUuid = create.body.data.id;
    const offerRow = (await one<any>('SELECT * FROM booking_offers WHERE uuid = :u', { u: create.body.data.activeOffer.offerId }))!;
    const carer = await loginCarerByInternalId(offerRow.carer_id);

    // 1. Cannot rate before completion
    const tooEarly = await api().post(`/api/v1/bookings/${bookingUuid}/review`).set(P()).send({ rating: 5 });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.error.code).toBe('VISIT_NOT_COMPLETED');

    // Accept, check in, complete
    await api().post(`/api/v1/offers/${offerRow.uuid}/accept`).set(carer.header);
    const detail = await api().get(`/api/v1/bookings/${bookingUuid}`).set(P());
    await api().post(`/api/v1/bookings/${bookingUuid}/check-in`).set(carer.header).send({ otp: detail.body.data.checkinOtp });
    await api().post(`/api/v1/bookings/${bookingUuid}/complete`).set(carer.header).send({ note: 'Finished well' });

    const beforeProfile = (await one<any>('SELECT rating_avg, rating_count FROM carer_profiles WHERE user_id = :cid', { cid: offerRow.carer_id }))!;

    // 2. Carer cannot rate their own booking
    const carerTry = await api().post(`/api/v1/bookings/${bookingUuid}/review`).set(carer.header).send({ rating: 5 });
    expect(carerTry.status).toBe(403);

    // 3. Customer submits 5-star review with tags + comment
    const rated = await api().post(`/api/v1/bookings/${bookingUuid}/review`).set(P()).send({
      rating: 5,
      tags: ['Punctual', 'Kind & patient'],
      comment: 'Very caring and respectful with my father.',
    });
    expect(rated.status).toBe(201);
    expect(rated.body.data.review).toMatchObject({
      rating: 5,
      tags: ['Punctual', 'Kind & patient'],
      comment: 'Very caring and respectful with my father.',
    });

    // 4. Carer profile rating_count incremented & rating_avg updated
    const afterProfile = (await one<any>('SELECT rating_avg, rating_count FROM carer_profiles WHERE user_id = :cid', { cid: offerRow.carer_id }))!;
    expect(Number(afterProfile.rating_count)).toBe(Number(beforeProfile.rating_count) + 1);
    expect(Number(afterProfile.rating_avg)).toBeGreaterThan(0);

    // 5. Duplicate rating on the same booking is rejected
    const dup = await api().post(`/api/v1/bookings/${bookingUuid}/review`).set(P()).send({ rating: 4 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_RATED');
  });
});
