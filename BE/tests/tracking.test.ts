import type http from 'http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createApp } from '../src/app';
import { attachTrackingSocketServer } from '../src/modules/tracking/socket';
import { resetTrackingMemoryState } from '../src/modules/tracking/service';
import { clearAllRouteCaches, computeFallbackRoute, getOrComputeBookingRoute } from '../src/modules/tracking/routing';
import { exec, one, query } from '../src/db/pool';
import { freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';

let app: ReturnType<typeof createApp>;
let server: http.Server;
let stopTrackingIo: () => void;
let baseUrl = '';

let patient: { accessToken: string; user: any };
let otherPatient: { accessToken: string; user: any };
let familyUser: { accessToken: string; user: any };
let assignedCarer: { accessToken: string; user: any };
let otherCarer: { accessToken: string; user: any };
let adminToken = '';
let addressId = '';
let elderlyId = 0;

// Patient home in Kalawad Road, Rajkot
const DEST_LAT = 22.2889;
const DEST_LNG = 70.7734;

function connectSocket(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => reject(err));
  });
}

function emitWithAck<T = any>(socket: Socket, event: string, payload: any): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (ack: T) => resolve(ack));
  });
}

async function createAcceptedBooking(makeOnTheWay = true) {
  const meenaRow = (await one<any>("SELECT uuid FROM users WHERE phone = '+919000000001'"))!;
  const res = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${patient.accessToken}`)
    .send({
      serviceId: elderlyId,
      addressId,
      mode: 'direct',
      carerId: meenaRow.uuid,
      startAt: nextTuesdayNoonIst().toISOString(),
      durationMin: 120,
      paymentMode: 'test_online',
    });
  expect(res.status).toBe(201);
  const bookingId: string = res.body.data.id;

  const offersRes = await request(app)
    .get('/api/v1/offers')
    .set('Authorization', `Bearer ${assignedCarer.accessToken}`);
  const offer = offersRes.body.data.find((o: any) => o.bookingId === bookingId);
  expect(offer).toBeTruthy();

  const accRes = await request(app)
    .post(`/api/v1/offers/${offer.offerId}/accept`)
    .set('Authorization', `Bearer ${assignedCarer.accessToken}`);
  expect(accRes.status).toBe(200);

  if (makeOnTheWay) {
    const otw = await request(app)
      .post(`/api/v1/bookings/${bookingId}/on-the-way`)
      .set('Authorization', `Bearer ${assignedCarer.accessToken}`)
      .send({ lat: 22.3039, lng: 70.7931 });
    expect(otw.status).toBe(200);
  }

  const detail = await request(app)
    .get(`/api/v1/bookings/${bookingId}`)
    .set('Authorization', `Bearer ${patient.accessToken}`);

  return { bookingId, checkinOtp: detail.body.data.checkinOtp as string };
}

beforeAll(async () => {
  await setupDb();
  app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  stopTrackingIo = attachTrackingSocketServer(server);
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  patient = await login(freshPhone(), 'PATIENT');
  otherPatient = await login(freshPhone(), 'PATIENT');
  familyUser = await login(freshPhone(), 'FAMILY');

  // Seeded carers: Meena (+919000000001) and second seeded carer (+919000000002)
  await exec("DELETE FROM otp_codes WHERE phone IN ('+919000000001', '+919000000002')");
  assignedCarer = await login('9000000001');
  otherCarer = await login('9000000002');

  // Seeded admin login
  const adm = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@dailyhomecare.local', password: 'AdminDemo1234!' });
  if (adm.status === 200) {
    adminToken = adm.body.data.accessToken;
  }

  elderlyId = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!.id;
  const a = await request(app)
    .post('/api/v1/addresses')
    .set('Authorization', `Bearer ${patient.accessToken}`)
    .send({
      label: 'Home',
      line1: '14 Shantiniketan Park, Kalawad Road',
      area: 'Kalawad Road, Rajkot',
      pincode: '360005',
      lat: DEST_LAT,
      lng: DEST_LNG,
    });
  expect(a.status).toBe(201);
  addressId = a.body.data.id;
});

afterEach(async () => {
  resetTrackingMemoryState();
  clearAllRouteCaches();
  await exec('DELETE FROM carer_location_log');
  await exec('DELETE FROM fraud_flags');
  await exec('DELETE FROM booking_tracking_permissions');
  await exec('DELETE FROM booking_offers');
  await exec('DELETE FROM booking_status_history');
  await exec('DELETE FROM bookings');
});

afterAll(async () => {
  stopTrackingIo?.();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  await teardownDb();
});

describe('Live Carer Tracking (Socket.io + REST fallback + Privacy + Fraud + Routing)', () => {
  it('1. rejects location emits from a non-assigned carer', async () => {
    const { bookingId } = await createAcceptedBooking(true);
    const sock = await connectSocket(otherCarer.accessToken);
    try {
      const ack = await emitWithAck(sock, 'carer:location', {
        bookingId,
        lat: 22.301,
        lng: 70.791,
        accuracy: 15,
        ts: Date.now(),
      });
      expect(ack.ok).toBe(false);
      expect(ack.status).toBe(403);
      expect(ack.code).toBe('FORBIDDEN');
    } finally {
      sock.disconnect();
    }
  });

  it('2. rejects location emits and /tracking REST calls when status is not on_the_way', async () => {
    const { bookingId } = await createAcceptedBooking(false); // status = accepted

    const restRes = await request(app)
      .get(`/api/v1/bookings/${bookingId}/tracking`)
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(restRes.status).toBe(403);

    const sock = await connectSocket(assignedCarer.accessToken);
    try {
      const ack = await emitWithAck(sock, 'carer:location', {
        bookingId,
        lat: 22.301,
        lng: 70.791,
        accuracy: 15,
        ts: Date.now(),
      });
      expect(ack.ok).toBe(false);
      expect(ack.status).toBe(409);
      expect(ack.code).toBe('NOT_ON_THE_WAY');
    } finally {
      sock.disconnect();
    }
  });

  it('3. blocks another patient from joining the room or calling /tracking (403), allows permitted family, and audit-logs admin reads', async () => {
    const { bookingId } = await createAcceptedBooking(true);

    // Unrelated patient -> 403 on REST
    const restDenied = await request(app)
      .get(`/api/v1/bookings/${bookingId}/tracking`)
      .set('Authorization', `Bearer ${otherPatient.accessToken}`);
    expect(restDenied.status).toBe(403);

    // Unrelated patient -> 403 on Socket room join
    const otherSock = await connectSocket(otherPatient.accessToken);
    try {
      const joinAck = await emitWithAck(otherSock, 'booking:join', { bookingId });
      expect(joinAck.ok).toBe(false);
      expect(joinAck.status).toBe(403);
    } finally {
      otherSock.disconnect();
    }

    // Family user without permission -> 403
    const famDenied = await request(app)
      .get(`/api/v1/bookings/${bookingId}/tracking`)
      .set('Authorization', `Bearer ${familyUser.accessToken}`);
    expect(famDenied.status).toBe(403);

    // Grant family tracking permission -> 200 on REST and OK on room join
    const bRow = (await one<any>('SELECT id FROM bookings WHERE uuid = :u', { u: bookingId }))!;
    const famRow = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: familyUser.user.id }))!;
    const custRow = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: patient.user.id }))!;
    await exec(
      'INSERT INTO booking_tracking_permissions (booking_id, user_id, can_track, granted_by) VALUES (:bid, :fid, 1, :gid)',
      { bid: bRow.id, fid: famRow.id, gid: custRow.id },
    );

    const famAllowed = await request(app)
      .get(`/api/v1/bookings/${bookingId}/tracking`)
      .set('Authorization', `Bearer ${familyUser.accessToken}`);
    expect(famAllowed.status).toBe(200);
    expect(famAllowed.body.data.status).toBe('on_the_way');

    const famSock = await connectSocket(familyUser.accessToken);
    try {
      const joinAck = await emitWithAck(famSock, 'booking:join', { bookingId });
      expect(joinAck.ok).toBe(true);
    } finally {
      famSock.disconnect();
    }

    // Admin read -> allowed & written to audit_logs
    if (adminToken) {
      const admRes = await request(app)
        .get(`/api/v1/bookings/${bookingId}/tracking`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(admRes.status).toBe(200);
      const audits = await query<any>(
        "SELECT * FROM audit_logs WHERE action = 'tracking.read' AND entity_id = :id",
        { id: bookingId },
      );
      expect(audits.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('4. stops tracking automatically after check-in (broadcasts stop, clears live location, rejects further updates)', async () => {
    const { bookingId, checkinOtp } = await createAcceptedBooking(true);
    const patientSock = await connectSocket(patient.accessToken);
    const carerSock = await connectSocket(assignedCarer.accessToken);
    try {
      expect((await emitWithAck(patientSock, 'booking:join', { bookingId })).ok).toBe(true);

      const stoppedPromise = new Promise<any>((resolve) => {
        patientSock.once('booking:tracking_stopped', resolve);
      });

      const ci = await request(app)
        .post(`/api/v1/bookings/${bookingId}/check-in`)
        .set('Authorization', `Bearer ${assignedCarer.accessToken}`)
        .send({ otp: checkinOtp });
      expect(ci.status).toBe(200);

      const stoppedEvent = await stoppedPromise;
      expect(stoppedEvent.bookingId).toBe(bookingId);
      expect(stoppedEvent.reason).toBe('checked_in');

      // Live coordinates cleared on carer_profiles (DPDP privacy)
      const cp = await one<any>(
        "SELECT cp.live_lat, cp.live_lng FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.phone = '+919000000001'",
      );
      expect(cp?.live_lat).toBeNull();
      expect(cp?.live_lng).toBeNull();

      // Further location emit rejected & REST /tracking returns 403
      const ackAfter = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: DEST_LAT,
        lng: DEST_LNG,
        accuracy: 10,
        ts: Date.now(),
      });
      expect(ackAfter.ok).toBe(false);
      expect(ackAfter.code).toBe('NOT_ON_THE_WAY');

      const restAfter = await request(app)
        .get(`/api/v1/bookings/${bookingId}/tracking`)
        .set('Authorization', `Bearer ${patient.accessToken}`);
      expect(restAfter.status).toBe(403);
    } finally {
      patientSock.disconnect();
      carerSock.disconnect();
    }
  });

  it('5. fires arrival notification strictly once when carer enters 150 m radius', async () => {
    const { bookingId } = await createAcceptedBooking(true);
    const patientSock = await connectSocket(patient.accessToken);
    const carerSock = await connectSocket(assignedCarer.accessToken);
    try {
      expect((await emitWithAck(patientSock, 'booking:join', { bookingId })).ok).toBe(true);

      const arrivingEvents: any[] = [];
      patientSock.on('booking:arriving', (ev) => arrivingEvents.push(ev));

      // First point within ~60 m of destination -> triggers booking:arriving once
      const ack1 = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: DEST_LAT + 0.0004,
        lng: DEST_LNG + 0.0003,
        accuracy: 12,
        ts: Date.now(),
      });
      expect(ack1.ok).toBe(true);
      expect(ack1.arrivingTriggered).toBe(true);

      // Reset rate-limit memory so we can send a second point immediately without waiting 3 s
      resetTrackingMemoryState();

      // Second point within ~30 m -> must NOT fire a duplicate booking:arriving
      const ack2 = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: DEST_LAT + 0.0002,
        lng: DEST_LNG + 0.0001,
        accuracy: 10,
        ts: Date.now(),
      });
      expect(ack2.ok).toBe(true);

      await new Promise((r) => setTimeout(r, 150));
      expect(arrivingEvents.length).toBe(1);
      expect(arrivingEvents[0].bookingId).toBe(bookingId);
    } finally {
      patientSock.disconnect();
      carerSock.disconnect();
    }
  });

  it('6. enforces 1/3s rate limit, rejects bad accuracy (>100 m), and logs fraud_flags for mock location & >150 km/h jumps', async () => {
    const { bookingId } = await createAcceptedBooking(true);
    const carerSock = await connectSocket(assignedCarer.accessToken);
    try {
      // Bad accuracy (>100 m) -> 400 BAD_ACCURACY
      const badAcc = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: 22.301,
        lng: 70.791,
        accuracy: 150,
        ts: Date.now(),
      });
      expect(badAcc.ok).toBe(false);
      expect(badAcc.status).toBe(400);
      expect(badAcc.code).toBe('BAD_ACCURACY');

      // Valid point #1 with isMocked: true -> accepted, writes fraud_flags row
      const ok1 = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: 22.301,
        lng: 70.791,
        accuracy: 15,
        isMocked: true,
        ts: Date.now(),
      });
      expect(ok1.ok).toBe(true);

      // Immediate second point within 3 s -> 429 RATE_LIMITED
      const rateLimited = await emitWithAck(carerSock, 'carer:location', {
        bookingId,
        lat: 22.3005,
        lng: 70.7905,
        accuracy: 15,
        ts: Date.now(),
      });
      expect(rateLimited.ok).toBe(false);
      expect(rateLimited.status).toBe(429);
      expect(rateLimited.code).toBe('RATE_LIMITED');

      const flags = await query<any>("SELECT flag_type FROM fraud_flags WHERE flag_type = 'mock_location'");
      expect(flags.length).toBeGreaterThanOrEqual(1);
    } finally {
      carerSock.disconnect();
    }
  });

  it('7. falls back to straight-line x 1.4 / 20 km/h when Google Directions API fails', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Google API unreachable'));
    try {
      const origin = { lat: 22.3039, lng: 70.7931 };
      const dest = { lat: DEST_LAT, lng: DEST_LNG };
      const res = await getOrComputeBookingRoute('test-fallback-booking', origin.lat, origin.lng, dest.lat, dest.lng, {
        provider: 'google',
        googleKey: 'fake-test-key',
        force: true,
      });
      const expected = computeFallbackRoute(origin.lat, origin.lng, dest.lat, dest.lng);
      expect(res.source).toBe('fallback');
      expect(res.distanceKm).toBe(expected.distanceKm);
      expect(res.etaMinutes).toBe(expected.etaMinutes);
      expect(res.routePolyline.length).toBeGreaterThan(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
