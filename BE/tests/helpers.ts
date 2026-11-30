import { execSync } from 'child_process';
import request from 'supertest';
import { createApp } from '../src/app';
import { exec, pool } from '../src/db/pool';
import { migrate } from '../src/db/migrate';

export const app = createApp();
export const api = () => request(app);

let phoneCounter = 0;
export const freshPhone = () => `98765${String(10000 + Math.floor(Math.random() * 80000) + phoneCounter++).slice(-5)}`;

export async function setupDb() {
  await migrate();
  execSync('npx tsx src/db/seed.ts', { env: { ...process.env }, stdio: 'ignore' });
}
export async function teardownDb() {
  await exec("DELETE FROM users WHERE phone LIKE '+9198765%'");
  await pool.end();
}

export async function login(phone: string, role?: 'PATIENT' | 'FAMILY' | 'CARER') {
  const s = await api().post('/api/v1/auth/otp/send').send({ phone });
  const v = await api().post('/api/v1/auth/otp/verify').send({ phone, otp: s.body.data.devOtp, requestId: s.body.data.requestId });
  let tokens = v.body.data;
  if (role) {
    const r = await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${tokens.accessToken}`).send({ role });
    tokens = { ...tokens, ...r.body.data };
  }
  return tokens as { accessToken: string; refreshToken: string; user: any };
}

/** The next Tuesday at 06:30 UTC (= 12:00 IST), at least 3 days ahead. */
export function nextTuesdayNoonIst(): Date {
  const d = new Date(); d.setUTCHours(6, 30, 0, 0); d.setUTCDate(d.getUTCDate() + 3);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}
