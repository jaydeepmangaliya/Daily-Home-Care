import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, freshPhone, login, setupDb, teardownDb } from './helpers';
import { exec } from '../src/db/pool';

beforeAll(setupDb);
afterAll(teardownDb);

describe('OTP login', () => {
  it('sends an OTP, verifies it, creates the user, then role select works', async () => {
    const phone = freshPhone();
    const s = await api().post('/api/v1/auth/otp/send').send({ phone });
    expect(s.status).toBe(200);
    expect(s.body.data.devOtp).toMatch(/^\d{6}$/);

    const v = await api().post('/api/v1/auth/otp/verify').send({ phone, otp: s.body.data.devOtp, requestId: s.body.data.requestId });
    expect(v.status).toBe(200);
    expect(v.body.data.isNewUser).toBe(true);
    expect(v.body.data.needsRole).toBe(true);

    const r = await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${v.body.data.accessToken}`).send({ role: 'PATIENT' });
    expect(r.status).toBe(200);
    const me = await api().get('/api/v1/me').set('Authorization', `Bearer ${r.body.data.accessToken}`);
    expect(me.body.data.roles).toEqual(['PATIENT']);
  });

  it('rejects an OTP that was already used', async () => {
    const phone = freshPhone();
    const s = await api().post('/api/v1/auth/otp/send').send({ phone });
    const body = { phone, otp: s.body.data.devOtp, requestId: s.body.data.requestId };
    expect((await api().post('/api/v1/auth/otp/verify').send(body)).status).toBe(200);
    const again = await api().post('/api/v1/auth/otp/verify').send(body);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('OTP_INVALID');
  });

  it('locks the phone after 5 wrong attempts, even if the right OTP is sent later', async () => {
    const phone = freshPhone();
    const s = await api().post('/api/v1/auth/otp/send').send({ phone });
    const wrong = s.body.data.devOtp === '000000' ? '111111' : '000000';
    let last: any;
    for (let i = 0; i < 5; i++) last = await api().post('/api/v1/auth/otp/verify').send({ phone, otp: wrong, requestId: s.body.data.requestId });
    expect(last.status).toBe(429);
    const good = await api().post('/api/v1/auth/otp/verify').send({ phone, otp: s.body.data.devOtp, requestId: s.body.data.requestId });
    expect(good.status).toBe(429);
    expect(good.body.error.code).toBe('OTP_LOCKED');
  });

  it('limits how fast OTPs can be re-requested', async () => {
    const phone = freshPhone();
    expect((await api().post('/api/v1/auth/otp/send').send({ phone })).status).toBe(200);
    const second = await api().post('/api/v1/auth/otp/send').send({ phone });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('OTP_TOO_SOON');
  });

  it('rejects an invalid phone number', async () => {
    const r = await api().post('/api/v1/auth/otp/send').send({ phone: '1234567890' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('PHONE_INVALID');
  });

  it('does not allow choosing ADMIN or FAMILY, and prevents switching roles on an existing account', async () => {
    const t = await login(freshPhone());
    expect((await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${t.accessToken}`).send({ role: 'ADMIN' })).status).toBe(400);
    expect((await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${t.accessToken}`).send({ role: 'FAMILY' })).status).toBe(400);

    // Choose PATIENT once -> succeeds, then attempting to also become CARER fails with 409 ROLE_ALREADY_SET
    const ok = await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${t.accessToken}`).send({ role: 'PATIENT' });
    expect(ok.status).toBe(200);
    const conflict = await api().post('/api/v1/auth/role').set('Authorization', `Bearer ${ok.body.data.accessToken}`).send({ role: 'CARER' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('ROLE_ALREADY_SET');
  });
});

describe('tokens', () => {
  it('rotates refresh tokens and revokes the whole login if an old one is reused', async () => {
    const t = await login(freshPhone(), 'PATIENT');
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(r1.status).toBe(200);
    const newRefresh = r1.body.data.refreshToken;

    const reuse = await api().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');

    // The newer token was in the same family, so it is dead too.
    const afterTheft = await api().post('/api/v1/auth/refresh').send({ refreshToken: newRefresh });
    expect(afterTheft.status).toBe(401);
  });

  it('requires a token for protected routes', async () => {
    expect((await api().get('/api/v1/me')).status).toBe(401);
    expect((await api().get('/api/v1/me').set('Authorization', 'Bearer nonsense')).status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const t = await login(freshPhone(), 'PATIENT');
    await api().post('/api/v1/auth/logout').send({ refreshToken: t.refreshToken });
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken })).status).toBe(401);
  });
});

describe('email + password', () => {
  it('can be added after phone login, and then used to login', async () => {
    const phone = freshPhone();
    const t = await login(phone, 'PATIENT');
    const email = `t${phone}@example.com`;
    const set = await api().post('/api/v1/auth/password/set').set('Authorization', `Bearer ${t.accessToken}`).send({ email, password: 'a-long-password-1' });
    expect(set.status).toBe(200);
    const ok = await api().post('/api/v1/auth/email/login').send({ email, password: 'a-long-password-1' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.roles).toEqual(['PATIENT']);
    const bad = await api().post('/api/v1/auth/email/login').send({ email, password: 'wrong-password' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await api().post('/api/v1/auth/email/login').send({ email: 'nobody@example.com', password: 'whatever123' });
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS'); // same message: no email enumeration
    await exec('UPDATE users SET email = NULL WHERE phone = :p', { p: `+91${phone}` });
  });
});

describe('consents', () => {
  it('stores consent with version and returns the latest per type', async () => {
    const t = await login(freshPhone(), 'PATIENT');
    const h = { Authorization: `Bearer ${t.accessToken}` };
    await api().post('/api/v1/me/consents').set(h).send({ type: 'health_data', version: 'v1', granted: true });
    await api().post('/api/v1/me/consents').set(h).send({ type: 'health_data', version: 'v1', granted: false });
    const r = await api().get('/api/v1/me/consents').set(h);
    expect(r.body.data).toHaveLength(1);
    expect(!!r.body.data[0].granted).toBe(false);
  });
});
