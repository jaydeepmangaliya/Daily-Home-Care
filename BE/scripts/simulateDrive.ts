/**
 * Simulates a carer driving a multi-turn path in Rajkot (Race Course -> Yagnik Road -> Kalawad Road)
 * over Socket.io (`carer:location`), so you can watch the patient live map move without walking.
 *
 * Usage:
 *   npm run simulate-drive
 *   BOOKING_ID=<uuid> npm run simulate-drive
 *   API_URL=http://127.0.0.1:4000 STEP_MS=3500 npm run simulate-drive
 */
import { io } from 'socket.io-client';

const API_URL = (process.env.API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const FE_URL = (process.env.FE_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const CARER_PHONE = process.env.CARER_PHONE || '9000000001';
const PATIENT_PHONE = process.env.PATIENT_PHONE || '9999900001';
const STEP_MS = Math.max(3200, Number(process.env.STEP_MS || 3500));

// Realistic Rajkot path: Race Course -> Yagnik Road -> KKV Hall -> Kalawad Road
const RAJKOT_WAYPOINTS: Array<{ lat: number; lng: number; label: string }> = [
  { lat: 22.3039, lng: 70.7931, label: 'Race Course Ring Road' },
  { lat: 22.3015, lng: 70.7918, label: 'Near Race Course Ground' },
  { lat: 22.2991, lng: 70.7905, label: 'Dr. Yagnik Road (North)' },
  { lat: 22.2966, lng: 70.7894, label: 'Dr. Yagnik Road (Jagnath Plot)' },
  { lat: 22.2943, lng: 70.7881, label: 'Imperial Palace Junction' },
  { lat: 22.2925, lng: 70.7852, label: 'Kalawad Road Entry' },
  { lat: 22.2912, lng: 70.7819, label: 'KKV Hall Circle' },
  { lat: 22.2903, lng: 70.7785, label: 'Crystal Mall, Kalawad Road' },
  { lat: 22.2896, lng: 70.7758, label: 'University Road Crossing' },
  { lat: 22.2892, lng: 70.7743, label: 'Approaching Kalawad Road Society' },
];

function computeBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return Math.round(((toDeg(Math.atan2(y, x)) + 360) % 360) * 10) / 10;
}

async function apiJson(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${opts.method ?? 'GET'} ${path} -> ${res.status}: ${json?.error?.message || JSON.stringify(json)}`);
  }
  return json.data;
}

async function loginDevOtp(phone: string): Promise<{ accessToken: string; user: any }> {
  const reqData = await apiJson('/auth/otp/send', { method: 'POST', body: { phone } });
  const otp = reqData.devOtp;
  if (!otp) throw new Error('devOtp not returned — ensure backend is running in development/test mode');
  const ver = await apiJson('/auth/otp/verify', {
    method: 'POST',
    body: { phone, otp, requestId: reqData.requestId },
  });
  return { accessToken: ver.accessToken, user: ver.user };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log(`\n🚗 DailyHomeCare Rajkot Drive Simulator`);
  console.log(`   API: ${API_URL}`);

  const carer = await loginDevOtp(CARER_PHONE);
  let bookingId = process.env.BOOKING_ID || process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));
  let destination: { lat: number; lng: number } | null = null;

  if (!bookingId) {
    const active = await apiJson('/bookings?status=on_the_way&limit=5', { token: carer.accessToken });
    if (Array.isArray(active) && active.length > 0) {
      bookingId = active[0].id;
      console.log(`   Reusing active on_the_way booking: ${bookingId}`);
    }
  }

  if (!bookingId) {
    console.log('   No active on_the_way booking found — creating a fresh Rajkot demo booking…');
    const patient = await loginDevOtp(PATIENT_PHONE);
    const services = await apiJson('/services');
    const serviceId = services[0]?.id ?? 1;

    let addresses = await apiJson('/addresses', { token: patient.accessToken });
    let addr = addresses.find((a: any) => a.lat && a.lng);
    if (!addr) {
      addr = await apiJson('/addresses', {
        method: 'POST',
        token: patient.accessToken,
        body: {
          label: 'Home (Kalawad Road)',
          line1: '14 Shantiniketan Park, Kalawad Road',
          area: 'Kalawad Road, Rajkot',
          pincode: '360005',
          lat: 22.2889,
          lng: 70.7734,
        },
      });
    }

    const startAt = new Date(Date.now() + 90 * 60_000).toISOString();
    const created = await apiJson('/bookings', {
      method: 'POST',
      token: patient.accessToken,
      body: {
        serviceId,
        addressId: addr.id,
        mode: 'direct',
        carerId: carer.user.id,
        startAt,
        durationMin: 120,
        paymentMode: 'test_online',
      },
    });
    bookingId = created.id;

    const offers = await apiJson('/offers', { token: carer.accessToken });
    const offer = offers.find((o: any) => o.bookingId === bookingId);
    if (!offer) throw new Error('Could not find pending offer for newly created booking');
    await apiJson(`/offers/${offer.offerId}/accept`, { method: 'POST', token: carer.accessToken });

    await apiJson(`/bookings/${bookingId}/on-the-way`, {
      method: 'POST',
      token: carer.accessToken,
      body: { lat: RAJKOT_WAYPOINTS[0].lat, lng: RAJKOT_WAYPOINTS[0].lng },
    });
    console.log(`   Created & started booking: ${bookingId}`);
  }

  // Fetch tracking snapshot to learn destination coordinates
  const snap = await apiJson(`/bookings/${bookingId}/tracking`, { token: carer.accessToken });
  destination = { lat: snap.destination.lat, lng: snap.destination.lng };

  console.log(`\n📍 Open the Patient Live Map in your browser:`);
  console.log(`   ${FE_URL}/bookings/${bookingId}\n`);
  console.log(`   Starting simulated drive in 4 seconds (interval: ${STEP_MS} ms)…`);
  await sleep(4000);

  // Build final waypoints ending ~60 m from the actual booking destination so "Arriving now" triggers
  const path = [
    ...RAJKOT_WAYPOINTS,
    {
      lat: destination.lat + 0.00045,
      lng: destination.lng + 0.00035,
      label: 'Within 70 m of patient home (Arriving now!)',
    },
  ];

  const socket = io(API_URL, {
    path: '/socket.io',
    transports: ['websocket'],
    auth: { token: carer.accessToken },
  });

  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => {
      socket.emit('booking:join', { bookingId }, (ack: any) => {
        if (ack?.ok) resolve();
        else reject(new Error(ack?.error || 'Failed to join booking room'));
      });
    });
    socket.on('connect_error', reject);
  });

  socket.on('booking:arriving', (ev: any) => {
    console.log(`   🔔 [EVENT] booking:arriving -> ${ev.message}`);
  });

  for (let i = 0; i < path.length; i++) {
    const cur = path[i];
    const next = path[Math.min(i + 1, path.length - 1)];
    const heading = i < path.length - 1 ? computeBearing(cur.lat, cur.lng, next.lat, next.lng) : 250;

    await new Promise<void>((resolve) => {
      socket.emit(
        'carer:location',
        {
          bookingId,
          lat: cur.lat,
          lng: cur.lng,
          heading,
          speed: 6.8, // ~24.5 km/h city speed
          accuracy: 12,
          ts: Date.now(),
        },
        (ack: any) => {
          if (ack?.ok) {
            console.log(
              `   [${i + 1}/${path.length}] ${cur.label} -> ETA ${ack.etaMinutes} min (${ack.distanceKm} km)${ack.arrivingTriggered ? ' ✅ ARRIVING NOW' : ''}`,
            );
          } else {
            console.warn(`   [${i + 1}/${path.length}] Rejected: ${ack?.code} — ${ack?.error}`);
          }
          resolve();
        },
      );
    });

    if (i < path.length - 1) await sleep(STEP_MS);
  }

  console.log('\n✅ Simulated Rajkot drive complete! Carer is now at the patient doorstep.');
  socket.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Simulator failed:', err.message || err);
  process.exit(1);
});
