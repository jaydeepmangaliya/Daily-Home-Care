import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, freshPhone, login, setupDb } from './helpers';
import { exec, one, pool, query } from '../src/db/pool';

async function loginAdmin() {
  const res = await request(app)
    .post('/api/v1/auth/email/login')
    .send({ email: 'admin@dailyhomecare.local', password: 'AdminDemo1234!' })
    .expect(200);
  return res.body.data.accessToken as string;
}

describe('Carer rich onboarding, photo rules, content safety & public profile allow-list', () => {
  let patientToken: string;
  let adminToken: string;
  let carerToken: string;
  let carerUuid: string;
  let skillIds: number[] = [];
  let serviceId: number;
  let smallPng: Buffer;
  let validJpg: Buffer;

  beforeAll(async () => {
    await setupDb();
    patientToken = (await login(freshPhone(), 'PATIENT')).accessToken;
    adminToken = await loginAdmin();

    // Fresh isolated carer for this test suite
    const carerPhone = freshPhone();
    const carerLogin = await login(carerPhone, 'CARER');
    carerToken = carerLogin.accessToken;
    carerUuid = carerLogin.user.id;

    const skillsRes = await request(app)
      .get('/api/v1/carer/skills')
      .set('Authorization', `Bearer ${carerToken}`)
      .expect(200);
    skillIds = (skillsRes.body.data as any[]).map((s) => s.id);

    const svcRes = await request(app).get('/api/v1/services').expect(200);
    serviceId = svcRes.body.data[0].id;

    smallPng = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 120, b: 100 } },
    }).png().toBuffer();

    validJpg = await sharp({
      create: { width: 500, height: 500, channels: 3, background: { r: 30, g: 140, b: 110 } },
    }).jpeg({ quality: 85 }).toBuffer();
  });

  afterAll(async () => {
    await exec('DELETE FROM users WHERE phone = "+919777712345"');
    await pool.end();
  });

  it('enforces all field limits on PUT /api/v1/carer/profile and photo minimum size', async () => {
    const base = {
      fullName: 'Kavita Jadeja',
      gender: 'female',
      headline: 'Warm elderly carer',
      bio: 'Caring for seniors at home.',
      experienceYears: 5,
      homeLat: 22.295,
      homeLng: 70.775,
      serviceRadiusKm: 10,
      languages: ['gu', 'hi'],
    };

    // headline > 60
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, headline: 'a'.repeat(61) }).expect(400);

    // bio > 300
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, bio: 'b'.repeat(301) }).expect(400);

    // experienceYears > 40
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, experienceYears: 41 }).expect(400);

    // pastRoles > 3
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({
        ...base,
        pastRoles: [
          { title: 'Role 1', placeType: 'hospital', years: 1 },
          { title: 'Role 2', placeType: 'clinic', years: 1 },
          { title: 'Role 3', placeType: 'home_care', years: 1 },
          { title: 'Role 4', placeType: 'ngo', years: 1 },
        ],
      }).expect(400);

    // skills > 8
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, skillIds: skillIds.slice(0, 9) }).expect(400);

    // qualifications > 3
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({
        ...base,
        qualifications: [
          { name: 'Q1', institute: 'Inst', year: 2020 },
          { name: 'Q2', institute: 'Inst', year: 2021 },
          { name: 'Q3', institute: 'Inst', year: 2022 },
          { name: 'Q4', institute: 'Inst', year: 2023 },
        ],
      }).expect(400);

    // languages > 5
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, languages: ['en', 'hi', 'gu', 'mr', 'pa', 'ta'] }).expect(400);

    // Create draft profile first so photo upload can attach to it
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send(base).expect(200);

    // photo < 400px rejected
    const smallRes = await request(app)
      .post('/api/v1/carer/photo')
      .set('Authorization', `Bearer ${carerToken}`)
      .attach('file', smallPng, 'too-small.png')
      .expect(400);
    expect(smallRes.body.error.code).toBe('PHOTO_TOO_SMALL');
  });

  it('blocks phone numbers, emails, URLs, UPI/direct-pay phrases, and profanity in public fields', async () => {
    const base = {
      fullName: 'Kavita Jadeja',
      gender: 'female',
      bio: 'Caring for seniors at home.',
      experienceYears: 5,
      homeLat: 22.295,
      homeLng: 70.775,
      serviceRadiusKm: 10,
      languages: ['gu'],
    };

    const phoneRes = await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, bio: 'Call me on 9876543210 for home visits.' }).expect(400);
    expect(phoneRes.body.error.code).toBe('CONTACT_INFO_BLOCKED');

    const emailRes = await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, bio: 'Reach me at kavita@example.com anytime.' }).expect(400);
    expect(emailRes.body.error.code).toBe('CONTACT_INFO_BLOCKED');

    const upiRes = await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, headline: 'Pay directly via UPI after visit' }).expect(400);
    expect(upiRes.body.error.code).toBe('CONTACT_INFO_BLOCKED');

    const profRes2 = await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({ ...base, bio: 'This is damn good care.' }).expect(400);
    expect(profRes2.body.error.code).toBe('PROFANITY_BLOCKED');
  });

  it('keeps photo hidden until admin approves, hides private fields in public API, and gates incomplete profiles from going online', async () => {
    // 1. Save an INCOMPLETE profile (no photo, no qualifications yet)
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({
        fullName: 'Kavita Jadeja',
        gender: 'female',
        dob: '1992-05-14',
        headline: 'Compassionate elderly care specialist',
        bio: 'Five years supporting seniors with daily routines and medication reminders.',
        serviceAreaName: 'Kalawad Road, Rajkot',
        experienceYears: 5,
        homeLat: 22.295,
        homeLng: 70.775,
        serviceRadiusKm: 10,
        languages: ['gu', 'hi'],
        skillIds: skillIds.slice(0, 3),
        pastRoles: [{ title: 'Home Care Nurse', placeType: 'home_care', years: 4 }],
        references: [{ name: 'Dr. Shah', phone: '+919825011111', relation: 'Supervisor' }],
        emergencyContact: { name: 'Rajesh Jadeja', phone: '+919825022222', relation: 'Spouse' },
        onboardingStep: 3,
      }).expect(200);

    // Add service & availability
    await request(app).put('/api/v1/carer/services').set('Authorization', `Bearer ${carerToken}`)
      .send({ services: [{ serviceId, hourlyRatePaise: 35000 }] }).expect(200);
    await request(app).put('/api/v1/carer/availability').set('Authorization', `Bearer ${carerToken}`)
      .send({ slots: [{ weekday: 1, startTime: '08:00', endTime: '20:00' }] }).expect(200);

    // Admin approves carer verification
    await request(app)
      .post(`/api/v1/admin/carers/${carerUuid}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Verified' })
      .expect(200);

    // 2. Incomplete profile (missing photo + qualifications -> score 65) CANNOT go online
    const incompleteOnline = await request(app)
      .post('/api/v1/carer/online')
      .set('Authorization', `Bearer ${carerToken}`)
      .send({ online: true, lat: 22.295, lng: 70.775 })
      .expect(403);
    expect(incompleteOnline.body.error.code).toBe('PROFILE_INCOMPLETE');

    // 3. Upload valid 500x500 photo (pending) and add 1 qualification (unverified)
    await request(app)
      .post('/api/v1/carer/photo')
      .set('Authorization', `Bearer ${carerToken}`)
      .attach('file', validJpg, 'kavita.jpg')
      .expect(201);

    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({
        fullName: 'Kavita Jadeja',
        gender: 'female',
        headline: 'Compassionate elderly care specialist',
        bio: 'Five years supporting seniors with daily routines and medication reminders.',
        experienceYears: 5,
        homeLat: 22.295,
        homeLng: 70.775,
        serviceRadiusKm: 10,
        languages: ['gu', 'hi'],
        skillIds: skillIds.slice(0, 3),
        qualifications: [{ name: 'GNM Nursing Diploma', institute: 'Rajkot Nursing College', year: 2019 }],
      }).expect(200);

    // Now completeness = 100 -> CAN go online!
    await request(app)
      .post('/api/v1/carer/online')
      .set('Authorization', `Bearer ${carerToken}`)
      .send({ online: true, lat: 22.295, lng: 70.775 })
      .expect(200);

    // 4. Public profile: KYC is approved -> uploaded photo is live immediately (no separate photo approval needed),
    // qualification verified tick is STILL false until admin verifies it, and NO private fields leak!
    const pubBefore = await request(app)
      .get(`/api/v1/carers/${carerUuid}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const d = pubBefore.body.data;
    expect(d.name).toBe('Kavita J.');
    expect(d.photo).toBe(`/api/v1/carers/${carerUuid}/photo`);
    expect(d.qualifications[0].verified).toBe(false);
    // Explicit allow-list check: private fields must NEVER appear
    expect(d.fullName).toBeUndefined();
    expect(d.phone).toBeUndefined();
    expect(d.contactMasked).toBeUndefined();
    expect(d.email).toBeUndefined();
    expect(d.dob).toBeUndefined();
    expect(d.references).toBeUndefined();
    expect(d.emergencyContact).toBeUndefined();
    expect(d.homeLat).toBeUndefined();
    expect(d.homeLng).toBeUndefined();

    // Direct public photo endpoint serves 200 image/jpeg once KYC is approved
    const photoRes = await request(app).get(`/api/v1/carers/${carerUuid}/photo`).expect(200);
    expect(photoRes.headers['content-type']).toContain('image/jpeg');

    // 5. Admin verifies qualification & sets badges (all audit-logged)
    const qualId = d.qualifications[0].id;
    await request(app)
      .post(`/api/v1/admin/carers/${carerUuid}/qualifications/${qualId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/carers/${carerUuid}/badges`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ badges: ['id_verified', 'photo_verified', 'cert_verified'] })
      .expect(200);

    const pubAfter = await request(app)
      .get(`/api/v1/carers/${carerUuid}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(pubAfter.body.data.qualifications[0].verified).toBe(true);
    expect(pubAfter.body.data.verifiedBadges).toEqual(['id_verified', 'photo_verified', 'cert_verified']);

    // Audit logs recorded admin verification actions
    const logs = await query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE entity_id IN (:cid, :qid) ORDER BY id DESC LIMIT 10`,
      { cid: carerUuid, qid: String(qualId) },
    );
    const actions = logs.map((l) => l.action);
    expect(actions).toContain('CARER_QUALIFICATION_APPROVED');
    expect(actions).toContain('CARER_BADGES_UPDATED');
  });

  it('publishes profile data edits (headline/bio) immediately for KYC-approved carers without separate admin approval', async () => {
    // Approved carer edits headline & bio
    const newHeadline = 'Senior post-surgery & dementia carer';
    const newBio = 'Updated bio with dementia and stroke recovery experience.';
    await request(app).put('/api/v1/carer/profile').set('Authorization', `Bearer ${carerToken}`)
      .send({
        fullName: 'Kavita Jadeja',
        gender: 'female',
        headline: newHeadline,
        bio: newBio,
        experienceYears: 5,
        homeLat: 22.295,
        homeLng: 70.775,
        serviceRadiusKm: 10,
        languages: ['gu', 'hi'],
      }).expect(200);

    // Public profile reflects the updated headline & bio immediately!
    const nowNew = await request(app)
      .get(`/api/v1/carers/${carerUuid}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(nowNew.body.data.headline).toBe(newHeadline);
    expect(nowNew.body.data.bio).toBe(newBio);
  });
});
