import type http from 'http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../src/app';
import { attachWebSocketServer } from '../src/realtime/hub';
import { exec, one } from '../src/db/pool';
import { api, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';

let server: http.Server;
let stopWs: () => void;
let wsBaseUrl = '';

let patientToken = '';
let addressId = '';
let elderlyId = 0;

function connectWs(token?: string): Promise<{ ws: WebSocket; messages: any[]; waitFor: (pred: (m: any) => boolean, ms?: number) => Promise<any> }> {
  return new Promise((resolve, reject) => {
    const url = token ? `${wsBaseUrl}/ws?token=${encodeURIComponent(token)}` : `${wsBaseUrl}/ws`;
    const ws = new WebSocket(url);
    const messages: any[] = [];
    const waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(msg)) {
          const w = waiters.splice(i, 1)[0];
          w.resolve(msg);
        }
      }
    });

    const waitFor = (pred: (m: any) => boolean, ms = 3000) => {
      const existing = messages.find(pred);
      if (existing) return Promise.resolve(existing);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`Timed out waiting for WS event; received: ${JSON.stringify(messages)}`)), ms);
        waiters.push({
          pred,
          resolve: (m) => { clearTimeout(timer); res(m); },
        });
      });
    };

    ws.once('open', () => resolve({ ws, messages, waitFor }));
    ws.once('error', (err) => reject(err));
  });
}

beforeAll(async () => {
  await setupDb();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  stopWs = attachWebSocketServer(server);
  const addr = server.address() as any;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  const p = await login(freshPhone(), 'PATIENT');
  patientToken = p.accessToken;
  elderlyId = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!.id;
  const a = await api().post('/api/v1/addresses').set('Authorization', `Bearer ${patientToken}`)
    .send({ label: 'Home', line1: 'Race Course Road, Rajkot', area: 'Race Course', pincode: '360001', lat: 22.298, lng: 70.789 });
  addressId = a.body.data.id;
});

afterEach(async () => {
  await exec('DELETE FROM booking_offers');
  await exec('DELETE FROM booking_status_history');
  await exec('DELETE FROM bookings');
});

afterAll(async () => {
  stopWs?.();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  await teardownDb();
});

describe('WebSocket real-time booking & offer push', () => {
  it('rejects unauthenticated WebSocket connections', async () => {
    await expect(connectWs()).rejects.toThrow();
    await expect(connectWs('not-a-valid-jwt')).rejects.toThrow();
  });

  it('pushes offer.updated to carer and booking.updated to customer immediately on accept & on_the_way', async () => {
    // Log in Meena Patel (+919000000001)
    await exec("DELETE FROM otp_codes WHERE phone = '+919000000001'");
    const meena = await login('9000000001');
    const meenaRow = (await one<any>("SELECT uuid FROM users WHERE phone = '+919000000001'"))!;

    const patientSock = await connectWs(patientToken);
    const meenaSock = await connectWs(meena.accessToken);
    try {
      await patientSock.waitFor((m) => m.type === 'connected');
      await meenaSock.waitFor((m) => m.type === 'connected');

      // 1. Customer books Meena -> Meena immediately gets offer.updated over WebSocket
      const start = nextTuesdayNoonIst();
      const create = await api().post('/api/v1/bookings').set('Authorization', `Bearer ${patientToken}`).send({
        serviceId: elderlyId, addressId, mode: 'direct', carerId: meenaRow.uuid,
        startAt: start.toISOString(), durationMin: 120, paymentMode: 'cash',
      });
      expect(create.status).toBe(201);
      const bookingId = create.body.data.id;
      const offerId = create.body.data.activeOffer.offerId;

      const offerEv = await meenaSock.waitFor((m) => m.type === 'offer.updated' && m.offerId === offerId && m.status === 'pending');
      expect(offerEv.bookingId).toBe(bookingId);

      // 2. Meena accepts -> Customer immediately gets booking.updated (status: 'accepted') over WebSocket
      const acc = await api().post(`/api/v1/offers/${offerId}/accept`).set('Authorization', `Bearer ${meena.accessToken}`);
      expect(acc.status).toBe(200);

      const accEv = await patientSock.waitFor((m) => m.type === 'booking.updated' && m.bookingId === bookingId && m.status === 'accepted');
      expect(accEv.status).toBe('accepted');

      // 3. Meena marks On the way -> Customer immediately gets booking.updated (status: 'on_the_way')
      const otw = await api().post(`/api/v1/bookings/${bookingId}/on-the-way`).set('Authorization', `Bearer ${meena.accessToken}`);
      expect(otw.status).toBe(200);

      const otwEv = await patientSock.waitFor((m) => m.type === 'booking.updated' && m.bookingId === bookingId && m.status === 'on_the_way');
      expect(otwEv.status).toBe('on_the_way');

      // 4. Carer streams live GPS -> Patient immediately receives tracking.location over WebSocket + GET /route returns coordinates
      const gpsPost = await api().post(`/api/v1/bookings/${bookingId}/location`)
        .set('Authorization', `Bearer ${meena.accessToken}`)
        .send({ lat: 22.2995, lng: 70.7885, speedKmh: 22 });
      expect(gpsPost.status).toBe(200);

      const trackEv = await patientSock.waitFor((m) => m.type === 'tracking.location' && m.bookingId === bookingId);
      expect(trackEv.location).toMatchObject({ lat: 22.2995, lng: 70.7885, speedKmh: 22 });

      const routeRes = await api().get(`/api/v1/bookings/${bookingId}/route`).set('Authorization', `Bearer ${patientToken}`);
      expect(routeRes.status).toBe(200);
      expect(routeRes.body.data.carer).toMatchObject({ lat: 22.2995, lng: 70.7885 });
      expect(routeRes.body.data.coordinates.length).toBeGreaterThanOrEqual(2);
      expect(routeRes.body.data.durationMin).toBeGreaterThanOrEqual(1);
    } finally {
      patientSock.ws.close();
      meenaSock.ws.close();
    }
  });

  it('opens a live chat on accept: WS messages, typing, read receipts, privacy, and closes after the visit', async () => {
    await exec("DELETE FROM otp_codes WHERE phone = '+919000000001'");
    const meena = await login('9000000001');
    const meenaRow = (await one<any>("SELECT uuid FROM users WHERE phone = '+919000000001'"))!;
    const P = { Authorization: `Bearer ${patientToken}` };
    const M = { Authorization: `Bearer ${meena.accessToken}` };

    const create = await api().post('/api/v1/bookings').set(P).send({
      serviceId: elderlyId, addressId, mode: 'direct', carerId: meenaRow.uuid,
      startAt: nextTuesdayNoonIst().toISOString(), durationMin: 120, paymentMode: 'cash',
    });
    const bookingId = create.body.data.id;
    const offerId = create.body.data.activeOffer.offerId;

    // Chat is closed before a carer accepts
    const closed = await api().post(`/api/v1/chat/${bookingId}/messages`).set(P).send({ text: 'hello?' });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('CHAT_CLOSED');

    const patientSock = await connectWs(patientToken);
    const meenaSock = await connectWs(meena.accessToken);
    try {
      await patientSock.waitFor((m) => m.type === 'connected');
      await meenaSock.waitFor((m) => m.type === 'connected');

      expect((await api().post(`/api/v1/offers/${offerId}/accept`).set(M)).status).toBe(200);

      // Both sides instantly get the system "chat is open" message
      const sys = await patientSock.waitFor((m) => m.type === 'chat.message' && m.message.senderRole === 'SYSTEM');
      expect(sys.message.body).toContain('Live chat is now open');
      await meenaSock.waitFor((m) => m.type === 'chat.message' && m.message.senderRole === 'SYSTEM');

      // Patient sends over WebSocket -> carer receives instantly, sender gets the echo with clientId
      patientSock.ws.send(JSON.stringify({ type: 'chat.send', bookingId, text: 'Namaste, please bring the BP machine', clientId: 'c1' }));
      const got = await meenaSock.waitFor((m) => m.type === 'chat.message' && m.message.senderRole === 'PATIENT');
      expect(got.message.body).toBe('Namaste, please bring the BP machine');
      const echo = await patientSock.waitFor((m) => m.type === 'chat.message' && m.clientId === 'c1');
      expect(echo.message.id).toBe(got.message.id);

      // Carer replies; typing indicator reaches the peer only
      meenaSock.ws.send(JSON.stringify({ type: 'chat.typing', bookingId }));
      await patientSock.waitFor((m) => m.type === 'chat.typing' && m.by === 'CARER');
      meenaSock.ws.send(JSON.stringify({ type: 'chat.send', bookingId, text: 'Sure, on my way soon 🙏', clientId: 'c2' }));
      await patientSock.waitFor((m) => m.type === 'chat.message' && m.message.senderRole === 'CARER');

      // Read receipts + history via REST
      patientSock.ws.send(JSON.stringify({ type: 'chat.read', bookingId }));
      await meenaSock.waitFor((m) => m.type === 'chat.read' && m.by === 'PATIENT');
      const hist = await api().get(`/api/v1/chat/${bookingId}/messages`).set(M);
      expect(hist.status).toBe(200);
      expect(hist.body.data.canSend).toBe(true);
      expect(hist.body.data.messages.map((x: any) => x.senderRole)).toEqual(['SYSTEM', 'PATIENT', 'CARER']);
      expect(hist.body.data.messages[2].readAt).not.toBeNull();

      // Validation + privacy
      patientSock.ws.send(JSON.stringify({ type: 'chat.send', bookingId, text: '   ', clientId: 'bad' }));
      const err = await patientSock.waitFor((m) => m.type === 'chat.error' && m.clientId === 'bad');
      expect(err.status).toBe('EMPTY_MESSAGE');
      const stranger = await login(freshPhone(), 'PATIENT');
      expect((await api().get(`/api/v1/chat/${bookingId}/messages`).set('Authorization', `Bearer ${stranger.accessToken}`)).status).toBe(403);
      expect((await api().post(`/api/v1/chat/${bookingId}/messages`).set('Authorization', `Bearer ${stranger.accessToken}`).send({ text: 'hi' })).status).toBe(403);

      // After the visit ends the conversation becomes read-only history
      await exec("UPDATE bookings SET status = 'completed' WHERE uuid = :u", { u: bookingId });
      const after = await api().post(`/api/v1/chat/${bookingId}/messages`).set(P).send({ text: 'thanks' });
      expect(after.status).toBe(409);
      const hist2 = await api().get(`/api/v1/chat/${bookingId}/messages`).set(P);
      expect(hist2.body.data.canSend).toBe(false);
      expect(hist2.body.data.messages).toHaveLength(3);
    } finally {
      patientSock.ws.close();
      meenaSock.ws.close();
    }
  });
});
