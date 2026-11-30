import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';
import { exec, one, query } from '../src/db/pool';
import { haversineKm } from '../src/common/geo';

// Demo patient's address: Kalawad Road, Rajkot (22.2900, 70.7700). Seed gives 20 fake carers.
let token: string;
let addressId: string;
const H = () => ({ Authorization: `Bearer ${token}` });

async function elderlyServiceId() {
  return (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!.id as number;
}
async function search(params: Record<string, any>) {
  const start = nextTuesdayNoonIst().toISOString();
  return api().get('/api/v1/carers/search').set(H()).query({ addressId, startAt: start, durationMin: 120, ...params });
}

beforeAll(async () => {
  await setupDb();
  const t = await login(freshPhone(), 'PATIENT');
  token = t.accessToken;
  const a = await api().post('/api/v1/addresses').set(H())
    .send({ label: 'Home', line1: 'Kalawad Road, Rajkot', pincode: '360005', lat: 22.29, lng: 70.77 });
  addressId = a.body.data.id;
});
afterAll(teardownDb);
afterEach(async () => {
  await exec('DELETE FROM bookings');
  await exec('DELETE FROM carer_time_off');
});

describe('nearest-first search', () => {
  it('returns carers sorted by distance, nearest first', async () => {
    const r = await search({ serviceId: await elderlyServiceId() });
    expect(r.status).toBe(200);
    const d = r.body.data.map((c: any) => c.distanceKm);
    expect(d.length).toBeGreaterThan(3);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(r.body.meta.serviceable).toBe(true);
  });

  it('distance from SQL matches an independent haversine calculation (axis order is right)', async () => {
    const r = await search({ serviceId: await elderlyServiceId() });
    for (const c of r.body.data.slice(0, 5)) {
      const row = (await one<any>('SELECT cp.home_lat, cp.home_lng FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :id', { id: c.carerId }))!;
      const ref = haversineKm(22.29, 70.77, row.home_lat, row.home_lng);
      expect(Math.abs(ref - c.distanceKm)).toBeLessThan(0.15);
    }
  });

  it('every card has distance, travel time, rating, price and no coordinates', async () => {
    const r = await search({ serviceId: await elderlyServiceId() });
    const c = r.body.data[0];
    expect(c).toMatchObject({ verified: true });
    expect(typeof c.distanceKm).toBe('number');
    expect(c.travelMinutes).toBeGreaterThanOrEqual(5);
    expect(c.ratePaise).toBeGreaterThan(0);
    expect(c.estimatedTotalPaise).toBe(Math.round((c.ratePaise * 120) / 60));
    expect(JSON.stringify(c)).not.toMatch(/lat|lng|phone/i);
  });

  it('never shows pending or suspended carers', async () => {
    const r = await search({ serviceId: await elderlyServiceId() });
    const names = r.body.data.map((c: any) => c.name);
    expect(names).not.toContain('Anita R.');
    expect(names).not.toContain('Mahesh Z.');
  });

  it('only returns carers who offer the requested service', async () => {
    const physio = (await one<any>("SELECT id FROM services WHERE code = 'physiotherapy'"))!.id;
    const r = await search({ serviceId: physio });
    expect(r.body.data.length).toBeGreaterThan(0);
    const offering = await query<any>('SELECT u.uuid FROM carer_services cs JOIN users u ON u.id = cs.carer_id WHERE cs.service_id = :s', { s: physio });
    const ok = new Set(offering.map((o) => o.uuid));
    expect(r.body.data.every((c: any) => ok.has(c.carerId))).toBe(true);
  });

  it('respects each carer service radius', async () => {
    const r = await search({ serviceId: await elderlyServiceId(), limit: 50 });
    for (const c of r.body.data) {
      const row = (await one<any>('SELECT cp.service_radius_km AS r FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.uuid = :id', { id: c.carerId }))!;
      expect(c.distanceKm).toBeLessThanOrEqual(Number(row.r) + 0.1);
    }
  });
});

describe('filters and secondary sorts', () => {
  it('gender, language, rating, price, experience filters', async () => {
    const s = await elderlyServiceId();
    const f = await search({ serviceId: s, gender: 'female', limit: 50 });
    expect(f.body.data.every((c: any) => c.gender === 'female')).toBe(true);
    const l = await search({ serviceId: s, language: 'en', limit: 50 });
    expect(l.body.data.every((c: any) => c.languages.includes('en'))).toBe(true);
    const rt = await search({ serviceId: s, minRating: 4.6, limit: 50 });
    expect(rt.body.data.every((c: any) => c.rating >= 4.6)).toBe(true);
    const pr = await search({ serviceId: s, maxPrice: 28000, limit: 50 });
    expect(pr.body.data.every((c: any) => c.ratePaise <= 28000)).toBe(true);
    const ex = await search({ serviceId: s, minExp: 8, limit: 50 });
    expect(ex.body.data.every((c: any) => c.experienceYears >= 8)).toBe(true);
  });

  it('sort=rating and sort=price', async () => {
    const s = await elderlyServiceId();
    const r = await search({ serviceId: s, sort: 'rating', limit: 50 });
    const ratings = r.body.data.map((c: any) => c.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
    const p = await search({ serviceId: s, sort: 'price', limit: 50 });
    const prices = p.body.data.map((c: any) => c.ratePaise);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('paginates', async () => {
    const s = await elderlyServiceId();
    const p1 = await search({ serviceId: s, limit: 3, page: 1 });
    const p2 = await search({ serviceId: s, limit: 3, page: 2 });
    expect(p1.body.data).toHaveLength(3);
    expect(p1.body.meta.total).toBeGreaterThan(3);
    expect(p2.body.data[0].carerId).not.toBe(p1.body.data[0].carerId);
  });
});

describe('availability', () => {
  it('hides a carer who has an overlapping accepted booking, and honours the 30 minute travel buffer', async () => {
    const s = await elderlyServiceId();
    const base = await search({ serviceId: s, limit: 50 });
    const first = base.body.data[0];
    const carer = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: first.carerId }))!;
    const start = nextTuesdayNoonIst();
    const ins = (from: Date, to: Date) => exec(
      `INSERT INTO bookings (uuid, customer_user_id, carer_id, service_id, start_at, end_at, status)
       VALUES (UUID(), :c, :carer, :s, :f, :t, 'accepted')`, { c: carer.id, carer: carer.id, s, f: from, t: to });

    // Booking overlaps the requested 12:00-14:00 IST slot.
    await ins(new Date(start.getTime() + 30 * 60000), new Date(start.getTime() + 90 * 60000));
    const blocked = await search({ serviceId: s, limit: 50 });
    expect(blocked.body.data.map((c: any) => c.carerId)).not.toContain(first.carerId);
    await exec('DELETE FROM bookings');

    // Booking ends 20 minutes before the slot: inside the 30 min buffer, still blocked.
    await ins(new Date(start.getTime() - 140 * 60000), new Date(start.getTime() - 20 * 60000));
    const tight = await search({ serviceId: s, limit: 50 });
    expect(tight.body.data.map((c: any) => c.carerId)).not.toContain(first.carerId);
    await exec('DELETE FROM bookings');

    // Booking ends 40 minutes before: enough travel time, so the carer is back.
    await ins(new Date(start.getTime() - 160 * 60000), new Date(start.getTime() - 40 * 60000));
    const ok = await search({ serviceId: s, limit: 50 });
    expect(ok.body.data.map((c: any) => c.carerId)).toContain(first.carerId);
  });

  it('does not block on requested or cancelled bookings', async () => {
    const s = await elderlyServiceId();
    const first = (await search({ serviceId: s, limit: 50 })).body.data[0];
    const carer = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: first.carerId }))!;
    const start = nextTuesdayNoonIst();
    for (const status of ['requested', 'cancelled']) {
      await exec(`INSERT INTO bookings (uuid, customer_user_id, carer_id, service_id, start_at, end_at, status)
                  VALUES (UUID(), :c, :carer, :s, :f, :t, :st)`, { c: carer.id, carer: carer.id, s, f: start, t: new Date(start.getTime() + 3600000), st: status });
    }
    const r = await search({ serviceId: s, limit: 50 });
    expect(r.body.data.map((c: any) => c.carerId)).toContain(first.carerId);
  });

  it('hides a carer who is on time off', async () => {
    const s = await elderlyServiceId();
    const first = (await search({ serviceId: s, limit: 50 })).body.data[0];
    const carer = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: first.carerId }))!;
    const start = nextTuesdayNoonIst();
    await exec('INSERT INTO carer_time_off (carer_id, start_at, end_at) VALUES (:c,:f,:t)',
      { c: carer.id, f: new Date(start.getTime() - 3600000), t: new Date(start.getTime() + 4 * 3600000) });
    const r = await search({ serviceId: s, limit: 50 });
    expect(r.body.data.map((c: any) => c.carerId)).not.toContain(first.carerId);
  });

  it('only returns carers whose weekly hours cover the slot (carers on Mon-Fri 9-17 are hidden at 18:00 IST)', async () => {
    const s = await elderlyServiceId();
    const start = nextTuesdayNoonIst();
    const evening = new Date(start.getTime() + 6 * 3600000); // 18:00 IST
    const r = await search({ serviceId: s, startAt: evening.toISOString(), durationMin: 60, limit: 50 });
    const hasCOnly = await query<any>(
      `SELECT u.uuid FROM users u WHERE u.id IN (SELECT carer_id FROM availability_slots GROUP BY carer_id HAVING MAX(end_time) <= '17:00:00')`);
    const hidden = new Set(hasCOnly.map((x) => x.uuid));
    expect(r.body.data.every((c: any) => !hidden.has(c.carerId))).toBe(true);
  });

  it('night shift across midnight (22:00-06:00 IST) only returns night-available carers', async () => {
    const night = (await one<any>("SELECT id FROM services WHERE code = 'night_shift_care'"))!.id;
    const start = nextTuesdayNoonIst(); start.setUTCHours(16, 30, 0, 0); // 22:00 IST
    const r = await search({ serviceId: night, startAt: start.toISOString(), durationMin: 480, limit: 50 });
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    for (const c of r.body.data) {
      const slots = await query<any>(
        `SELECT a.start_time, a.end_time FROM availability_slots a JOIN users u ON u.id = a.carer_id WHERE u.uuid = :id`, { id: c.carerId });
      expect(slots.some((x: any) => x.start_time === '20:00:00')).toBe(true); // pattern D = night carers
    }
  });
});

describe('emergency search', () => {
  it('returns only online carers with a fresh live location', async () => {
    const s = await elderlyServiceId();
    await exec("UPDATE carer_profiles SET last_location_at = UTC_TIMESTAMP() WHERE is_online = 1");
    const r = await api().get('/api/v1/carers/search').set(H()).query({ addressId, serviceId: s, isEmergency: true, durationMin: 120 });
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    const online = await query<any>('SELECT u.uuid FROM carer_profiles cp JOIN users u ON u.id = cp.user_id WHERE cp.is_online = 1');
    const ok = new Set(online.map((o) => o.uuid));
    expect(r.body.data.every((c: any) => ok.has(c.carerId))).toBe(true);
  });

  it('hides carers whose live location is older than 5 minutes', async () => {
    const s = await elderlyServiceId();
    await exec("UPDATE carer_profiles SET last_location_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE WHERE is_online = 1");
    const r = await api().get('/api/v1/carers/search').set(H()).query({ addressId, serviceId: s, isEmergency: true });
    expect(r.body.data).toHaveLength(0);
    await exec("UPDATE carer_profiles SET last_location_at = UTC_TIMESTAMP() WHERE is_online = 1");
  });
});

describe('access control and validation', () => {
  it('needs login', async () => {
    expect((await api().get('/api/v1/carers/search').query({ serviceId: 1 })).status).toBe(401);
  });
  it('is closed to carers', async () => {
    const c = await login(freshPhone(), 'CARER');
    const r = await api().get('/api/v1/carers/search').set('Authorization', `Bearer ${c.accessToken}`).query({ serviceId: 1, lat: 22.3, lng: 70.8, startAt: nextTuesdayNoonIst().toISOString() });
    expect(r.status).toBe(403);
  });
  it("cannot search from someone else's address", async () => {
    const other = await login(freshPhone(), 'PATIENT');
    const r = await api().get('/api/v1/carers/search').set('Authorization', `Bearer ${other.accessToken}`)
      .query({ serviceId: 1, addressId, startAt: nextTuesdayNoonIst().toISOString() });
    expect(r.status).toBe(404);
  });
  it('validates input', async () => {
    expect((await api().get('/api/v1/carers/search').set(H()).query({ serviceId: 1, addressId })).status).toBe(400);               // no startAt
    expect((await api().get('/api/v1/carers/search').set(H()).query({ serviceId: 1, startAt: nextTuesdayNoonIst().toISOString() })).status).toBe(400); // no location
    expect((await api().get('/api/v1/carers/search').set(H()).query({ serviceId: 999, addressId, startAt: nextTuesdayNoonIst().toISOString() })).status).toBe(404);
    expect((await api().get('/api/v1/carers/search').set(H()).query({ serviceId: 1, addressId, startAt: '2020-01-01T00:00:00Z' })).status).toBe(400);
  });
  it('is not serviceable outside Rajkot and returns an empty list', async () => {
    const r = await api().get('/api/v1/carers/search').set(H()).query({ serviceId: await elderlyServiceId(), lat: 23.0225, lng: 72.5714, startAt: nextTuesdayNoonIst().toISOString() });
    expect(r.body.data).toHaveLength(0);
    expect(r.body.meta.serviceable).toBe(false);
  });
});

describe('public carer profile', () => {
  it('returns verified carer details without phone or coordinates', async () => {
    const s = await elderlyServiceId();
    const list = await search({ serviceId: s });
    const first = list.body.data[0];
    const r = await api().get(`/api/v1/carers/${first.carerId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ carerId: first.carerId, verified: true });
    expect(r.body.data.contactMasked).toBeUndefined();
    expect(r.body.data.phone).toBeUndefined();
    expect(r.body.data.services.length).toBeGreaterThan(0);
    expect(r.body.data.availability.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.body.data)).not.toMatch(/home_lat|live_lat|phone/i);
  });

  it('hides pending and suspended carers', async () => {
    const pending = (await one<any>("SELECT u.uuid FROM users u JOIN carer_profiles cp ON cp.user_id = u.id WHERE cp.verification_status = 'pending' LIMIT 1"))!;
    const r = await api().get(`/api/v1/carers/${pending.uuid}`).set(H());
    expect(r.status).toBe(404);
  });
});

describe('carer profile & going online', () => {
  it('returns null profile and 404 on online when carer has not registered yet', async () => {
    const t = await login(freshPhone(), 'CARER');
    const h = { Authorization: `Bearer ${t.accessToken}` };
    const p = await api().get('/api/v1/carer/profile').set(h);
    expect(p.status).toBe(200);
    expect(p.body.data).toBeNull();
    expect((await api().post('/api/v1/carer/online').set(h).send({ online: true, lat: 22.3, lng: 70.8 })).status).toBe(404);
  });

  it('blocks unverified (pending) carers from going online', async () => {
    await exec("DELETE FROM otp_codes WHERE phone = '+919000000019'");
    const t = await login('9000000019');
    const h = { Authorization: `Bearer ${t.accessToken}` };
    const p = await api().get('/api/v1/carer/profile').set(h);
    expect(p.body.data.verificationStatus).toBe('pending');
    const r = await api().post('/api/v1/carer/online').set(h).send({ online: true, lat: 22.3, lng: 70.8 });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('NOT_VERIFIED');
  });

  it('lets an approved carer go online, update live location, and go offline', async () => {
    await exec("DELETE FROM otp_codes WHERE phone = '+919000000001'");
    const t = await login('9000000001');
    const h = { Authorization: `Bearer ${t.accessToken}` };
    const p = await api().get('/api/v1/carer/profile').set(h);
    expect(p.body.data.verificationStatus).toBe('approved');

    expect((await api().post('/api/v1/carer/online').set(h).send({ online: true })).status).toBe(400); // needs lat/lng
    expect((await api().post('/api/v1/carer/online').set(h).send({ online: true, lat: 22.301, lng: 70.79 })).status).toBe(200);
    expect((await api().post('/api/v1/carer/location').set(h).send({ lat: 22.302, lng: 70.791 })).status).toBe(200);
    expect((await api().post('/api/v1/carer/online').set(h).send({ online: false })).status).toBe(200);
    expect((await api().post('/api/v1/carer/location').set(h).send({ lat: 22.302, lng: 70.791 })).status).toBe(409); // offline
    // restore seeded online state
    await api().post('/api/v1/carer/online').set(h).send({ online: true, lat: 22.3025, lng: 70.792 });
  });
});

describe('live location reverse geocoding', () => {
  it('resolves Ahmedabad, Bhavnagar, and Rajkot coordinates cleanly without hardcoding Rajkot', async () => {
    const ahmd = await api().get('/api/v1/location/reverse').query({ lat: 23.0225, lng: 72.5714 });
    expect(ahmd.status).toBe(200);
    expect(ahmd.body.data.displayName).toMatch(/Ahmedabad/i);
    expect(ahmd.body.data.serviceable).toBe(false);

    const bvn = await api().get('/api/v1/location/reverse').query({ lat: 21.7645, lng: 72.1519 });
    expect(bvn.status).toBe(200);
    expect(bvn.body.data.displayName).toMatch(/Bhavnagar/i);
    expect(bvn.body.data.serviceable).toBe(false);

    const bhanvad = await api().get('/api/v1/location/reverse').query({ lat: 21.925, lng: 69.7719 });
    expect(bhanvad.status).toBe(200);
    expect(bhanvad.body.data.displayName).toMatch(/Bhanvad/i);
    expect(bhanvad.body.data.serviceable).toBe(false);

    const rjk = await api().get('/api/v1/location/reverse').query({ lat: 22.3039, lng: 70.8022 });
    expect(rjk.status).toBe(200);
    expect(rjk.body.data.displayName).toMatch(/Rajkot/i);
    expect(rjk.body.data.serviceable).toBe(true);
    expect(rjk.body.data.nearbyCarersCount).toBeGreaterThan(0);
    expect(bhanvad.body.data.nearbyCarersCount).toBe(0);
  });

  it('becomes serviceable automatically in any city once an approved carer is within radius', async () => {
    const carer = await login(freshPhone(), 'CARER');
    const u = (await one<any>('SELECT id FROM users WHERE uuid = :u', { u: carer.user.id }))!;
    await exec(
      `INSERT INTO carer_profiles (user_id, bio, experience_years, home_lat, home_lng, service_radius_km, verification_status)
       VALUES (:u, 'Verified carer in Bhanvad', 4, 21.9298, 69.7807, 10, 'approved')`,
      { u: u.id },
    );
    try {
      const bhanvad = await api().get('/api/v1/location/reverse').query({ lat: 21.925, lng: 69.7719 });
      expect(bhanvad.status).toBe(200);
      expect(bhanvad.body.data.displayName).toMatch(/Bhanvad/i);
      expect(bhanvad.body.data.serviceable).toBe(true);
      expect(bhanvad.body.data.nearbyCarersCount).toBeGreaterThanOrEqual(1);
    } finally {
      await exec('DELETE FROM carer_profiles WHERE user_id = :u', { u: u.id });
    }
  });

  it('searches any city or town in India (e.g. Porbandar) for remote/family booking', async () => {
    const r = await api().get('/api/v1/location/search').query({ q: 'Porbandar' });
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data[0].displayName).toMatch(/Porbandar/i);
    expect(typeof r.body.data[0].lat).toBe('number');
    expect(typeof r.body.data[0].lng).toBe('number');
    expect(typeof r.body.data[0].nearbyCarersCount).toBe('number');
  });

  it('returns the real #1 nearest verified carer with distance and travel ETA (and no coordinates/phone)', async () => {
    const r = await api().get('/api/v1/nearest-preview').query({ lat: 22.29, lng: 70.77, serviceCode: 'elderly_companion' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ verified: true, name: 'Hetal J.' });
    expect(r.body.data.distanceKm).toBeLessThan(1.5);
    expect(r.body.data.travelMinutes).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(r.body.data)).not.toMatch(/lat|lng|phone/i);
  });
});
