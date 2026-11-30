import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, freshPhone, login, nextTuesdayNoonIst, setupDb, teardownDb } from './helpers';
import { exec, one } from '../src/db/pool';

let adminToken: string;
const A = () => ({ Authorization: `Bearer ${adminToken}` });

// Minimal valid 1x1 PNG buffer for testing document uploads.
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

beforeAll(async () => {
  await setupDb();
  const r = await api().post('/api/v1/auth/email/login').send({
    email: 'admin@dailyhomecare.local',
    password: 'AdminDemo1234!',
  });
  expect(r.status).toBe(200);
  adminToken = r.body.data.accessToken;
});

afterAll(teardownDb);

afterEach(async () => {
  await exec('DELETE FROM booking_offers');
  await exec('DELETE FROM booking_status_history');
  await exec('DELETE FROM bookings');
});

describe('admin RBAC', () => {
  it('blocks patients and carers from all /admin endpoints', async () => {
    const p = await login(freshPhone(), 'PATIENT');
    const c = await login(freshPhone(), 'CARER');
    expect((await api().get('/api/v1/admin/live-ops').set('Authorization', `Bearer ${p.accessToken}`)).status).toBe(403);
    expect((await api().get('/api/v1/admin/carers').set('Authorization', `Bearer ${c.accessToken}`)).status).toBe(403);
    expect((await api().get('/api/v1/admin/audit-logs')).status).toBe(401);
  });
});

describe('carer registration, availability, document upload, and admin approval', () => {
  it('enforces rate limits, masked Aadhaar last-4, incomplete checks, then approve -> appears in search & logs audit', async () => {
    const carerAuth = await login(freshPhone(), 'CARER');
    const C = { Authorization: `Bearer ${carerAuth.accessToken}` };
    const elderly = (await one<any>("SELECT id, min_rate_paise, max_rate_paise FROM services WHERE code = 'elderly_companion'"))!;

    // 1. Save basic profile (draft)
    const prof = await api().put('/api/v1/carer/profile').set(C).send({
      fullName: 'Kiran Solanki',
      gender: 'female',
      bio: 'Experienced home-care companion based near Race Course, Rajkot.',
      experienceYears: 5,
      homeLat: 22.291,
      homeLng: 70.771,
      serviceRadiusKm: 8,
      languages: ['gu', 'hi'],
    });
    expect(prof.status).toBe(200);
    expect(prof.body.data.verificationStatus).toBe('draft');

    // 2. Rejects hourly rate outside admin min/max
    const badRate = await api().put('/api/v1/carer/services').set(C).send({
      services: [{ serviceId: elderly.id, hourlyRatePaise: Number(elderly.max_rate_paise) + 50000 }],
    });
    expect(badRate.status).toBe(400);
    expect(badRate.body.error.code).toBe('RATE_OUT_OF_RANGE');

    const goodSvc = await api().put('/api/v1/carer/services').set(C).send({
      services: [{ serviceId: elderly.id, hourlyRatePaise: 25000 }],
    });
    expect(goodSvc.status).toBe(200);

    // 3. Save weekly availability (rejects end <= start)
    const badSlot = await api().put('/api/v1/carer/availability').set(C).send({
      slots: [{ weekday: 2, startTime: '18:00', endTime: '10:00' }],
    });
    expect(badSlot.status).toBe(400);

    const goodSlots = await api().put('/api/v1/carer/availability').set(C).send({
      slots: [
        { weekday: 1, startTime: '08:00', endTime: '20:00' },
        { weekday: 2, startTime: '08:00', endTime: '20:00' },
      ],
    });
    expect(goodSlots.status).toBe(200);

    // 4. Cannot submit before uploading an ID document
    const earlySubmit = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(earlySubmit.status).toBe(400);
    expect(earlySubmit.body.error.code).toBe('INCOMPLETE_APPLICATION');

    // 5. Rejects raw 12-digit Aadhaar number (privacy rule)
    const rawAadhaar = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '123456789012')
      .attach('file', TINY_PNG, { filename: 'aadhaar.png', contentType: 'image/png' });
    expect(rawAadhaar.status).toBe(400);
    expect(rawAadhaar.body.error.code).toBe('AADHAAR_MASK_REQUIRED');

    // Rejects unsupported file type
    const badMime = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '4321')
      .attach('file', Buffer.from('not an image'), { filename: 'bad.txt', contentType: 'text/plain' });
    expect(badMime.status).toBe(400);

    // Upload masked Aadhaar (last 4 digits only)
    const docUp = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '4321')
      .attach('file', TINY_PNG, { filename: 'masked-aadhaar.png', contentType: 'image/png' });
    expect(docUp.status).toBe(201);
    const docId = docUp.body.data.id;

    // Cannot change/re-upload or delete a pending document until Admin approves or rejects
    const dupUpload = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '9999')
      .attach('file', TINY_PNG, { filename: 'dup.png', contentType: 'image/png' });
    expect(dupUpload.status).toBe(409);
    expect(dupUpload.body.error.code).toBe('DOC_LOCKED');

    const delLocked = await api().delete(`/api/v1/carer/documents/${docId}`).set(C);
    expect(delLocked.status).toBe(409);
    expect(delLocked.body.error.code).toBe('DOC_LOCKED');

    // Cannot submit yet because Care / Nursing / Physio Certificate is also required
    const missingCert = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(missingCert.status).toBe(400);
    expect(missingCert.body.error.code).toBe('INCOMPLETE_APPLICATION');

    // Upload required Care / Nursing / Physio Certificate
    const certUp = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'certificate')
      .attach('file', TINY_PNG, { filename: 'care-cert.png', contentType: 'image/png' });
    expect(certUp.status).toBe(201);

    // 6. Submit for verification -> status becomes pending
    const sub = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(sub.status).toBe(200);
    expect(sub.body.data.verificationStatus).toBe('pending');

    // 7. Admin views pending queue, detail, and streams the uploaded document
    const queue = await api().get('/api/v1/admin/carers?status=pending').set(A());
    expect(queue.status).toBe(200);
    expect(queue.body.data.some((c: any) => c.id === carerAuth.user.id)).toBe(true);

    const detail = await api().get(`/api/v1/admin/carers/${carerAuth.user.id}`).set(A());
    expect(detail.status).toBe(200);
    expect(detail.body.data.documents).toHaveLength(2);
    expect(detail.body.data.documents.find((d: any) => d.docType === 'aadhaar').idLast4).toBe('4321');

    const fileRes = await api().get(`/api/v1/admin/documents/${docId}/file`).set(A());
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['content-type']).toContain('image/png');

    // 8. Admin rejects with reason -> carer sees reason, resubmits -> admin approves
    const rej = await api().post(`/api/v1/admin/carers/${carerAuth.user.id}/reject`).set(A()).send({ reason: 'Photo slightly blurry' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.verificationStatus).toBe('rejected');

    const resub = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(resub.status).toBe(200);
    expect(resub.body.data.verificationStatus).toBe('pending');

    const app = await api().post(`/api/v1/admin/carers/${carerAuth.user.id}/approve`).set(A()).send({
      note: 'In-person meeting completed in Rajkot',
      checklist: { idValid: true, inPersonDone: true, agreementSigned: true },
    });
    expect(app.status).toBe(200);
    expect(app.body.data.verificationStatus).toBe('approved');
    expect(app.body.data.documents[0].status).toBe('approved');

    // 9. Newly approved carer now appears in patient's nearest search!
    const patient = await login(freshPhone(), 'PATIENT');
    const srch = await api()
      .get('/api/v1/carers/search')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .query({ serviceId: elderly.id, lat: 22.291, lng: 70.771, startAt: nextTuesdayNoonIst().toISOString(), durationMin: 120 });
    expect(srch.status).toBe(200);
    expect(srch.body.data.some((c: any) => c.carerId === carerAuth.user.id)).toBe(true);

    // 10. Admin audit logs recorded both REJECTED and APPROVED actions
    const logs = await api().get('/api/v1/admin/audit-logs').set(A());
    expect(logs.status).toBe(200);
    const actions = logs.body.data.filter((l: any) => l.entityId === carerAuth.user.id).map((l: any) => l.action);
    expect(actions).toContain('CARER_APPROVED');
    expect(actions).toContain('CARER_REJECTED');

    // Approved documents remain locked against deletion
    expect((await api().delete(`/api/v1/carer/documents/${docId}`).set(C)).status).toBe(409);
  });

  it('requires feedback when rejecting a KYC document, shows feedback to carer, blocks resubmit until replaced, then approves', async () => {
    const carerAuth = await login(freshPhone(), 'CARER');
    const C = { Authorization: `Bearer ${carerAuth.accessToken}` };
    const elderly = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!;

    await api().put('/api/v1/carer/profile').set(C).send({
      fullName: 'Neha Patel',
      gender: 'female',
      bio: 'Caring home attendant with 4 years of elder-care experience.',
      experienceYears: 4,
      homeLat: 22.301,
      homeLng: 70.793,
      serviceRadiusKm: 8,
      languages: ['gu', 'hi'],
    });
    await api().put('/api/v1/carer/services').set(C).send({
      services: [{ serviceId: elderly.id, hourlyRatePaise: 25000 }],
    });
    await api().put('/api/v1/carer/availability').set(C).send({
      slots: [{ weekday: 1, startTime: '08:00', endTime: '20:00' }],
    });

    // Upload initial Aadhaar + required Care Certificate and submit
    const firstDoc = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '1111')
      .attach('file', TINY_PNG, { filename: 'blurry-aadhaar.png', contentType: 'image/png' });
    expect(firstDoc.status).toBe(201);
    const firstDocId = firstDoc.body.data.id;

    const certDoc = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'certificate')
      .attach('file', TINY_PNG, { filename: 'neha-cert.png', contentType: 'image/png' });
    expect(certDoc.status).toBe(201);

    expect((await api().post('/api/v1/carer/submit-verification').set(C)).status).toBe(200);

    // Admin rejecting a document WITHOUT feedback is blocked (400 REASON_REQUIRED)
    const noReason = await api()
      .patch(`/api/v1/admin/documents/${firstDocId}`)
      .set(A())
      .send({ status: 'rejected', rejectReason: '' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');

    // Admin rejects the document WITH feedback & returns application to carer
    const rejDoc = await api()
      .patch(`/api/v1/admin/documents/${firstDocId}`)
      .set(A())
      .send({
        status: 'rejected',
        rejectReason: 'Aadhaar photo is blurry — please upload a sharp masked copy',
        rejectApplication: true,
      });
    expect(rejDoc.status).toBe(200);
    expect(rejDoc.body.data).toMatchObject({
      status: 'rejected',
      rejectReason: 'Aadhaar photo is blurry — please upload a sharp masked copy',
      applicationRejected: true,
    });

    // Carer sees BOTH overall rejection feedback and exact per-document feedback
    const profAfterRej = await api().get('/api/v1/carer/profile').set(C);
    expect(profAfterRej.status).toBe(200);
    expect(profAfterRej.body.data.verificationStatus).toBe('rejected');
    expect(profAfterRej.body.data.rejectionReason).toContain('Aadhaar photo is blurry');
    expect(profAfterRej.body.data.documents.find((d: any) => d.id === firstDocId).rejectReason).toBe(
      'Aadhaar photo is blurry — please upload a sharp masked copy',
    );
    expect(profAfterRej.body.data.kycSummary.hasValidGovtId).toBe(false);

    // Carer CANNOT resubmit until they upload a non-rejected replacement ID document
    const blockedResub = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(blockedResub.status).toBe(400);
    expect(blockedResub.body.error.code).toBe('INCOMPLETE_APPLICATION');

    // Carer uploads a clear replacement Masked Aadhaar and resubmits
    const replacementDoc = await api()
      .post('/api/v1/carer/documents')
      .set(C)
      .field('docType', 'aadhaar')
      .field('idLast4', '9876')
      .attach('file', TINY_PNG, { filename: 'clear-masked-aadhaar.png', contentType: 'image/png' });
    expect(replacementDoc.status).toBe(201);
    const replacementId = replacementDoc.body.data.id;

    const resub = await api().post('/api/v1/carer/submit-verification').set(C);
    expect(resub.status).toBe(200);
    expect(resub.body.data.verificationStatus).toBe('pending');

    // Admin views, approves the replacement doc, and approves the carer
    expect((await api().get(`/api/v1/admin/documents/${replacementId}/file`).set(A())).status).toBe(200);
    const appDoc = await api().patch(`/api/v1/admin/documents/${replacementId}`).set(A()).send({ status: 'approved' });
    expect(appDoc.status).toBe(200);
    expect(appDoc.body.data.status).toBe('approved');

    const appCarer = await api().post(`/api/v1/admin/carers/${carerAuth.user.id}/approve`).set(A()).send({ note: 'Clear masked ID verified' });
    expect(appCarer.status).toBe(200);
    expect(appCarer.body.data.verificationStatus).toBe('approved');

    // Rejected doc can be deleted; approved replacement doc stays locked
    expect((await api().delete(`/api/v1/carer/documents/${firstDocId}`).set(C)).status).toBe(200);
    expect((await api().delete(`/api/v1/carer/documents/${replacementId}`).set(C)).status).toBe(409);
  });
});

describe('admin live ops and manual booking assignment', () => {
  it('lists unassigned bookings, suggests nearest carers, and manually assigns with audit log', async () => {
    const p = await login(freshPhone(), 'PATIENT');
    const P = { Authorization: `Bearer ${p.accessToken}` };
    const addr = await api().post('/api/v1/addresses').set(P).send({
      label: 'Home', line1: 'Yagnik Road, Rajkot', area: 'Yagnik Road, Rajkot', lat: 22.301, lng: 70.793,
    });
    const elderly = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!;
    const create = await api().post('/api/v1/bookings').set(P).send({
      serviceId: elderly.id, addressId: addr.body.data.id, mode: 'nearest',
      startAt: nextTuesdayNoonIst().toISOString(), durationMin: 120,
    });
    const bookingId = create.body.data.id;

    // Live ops shows this unassigned booking
    const ops = await api().get('/api/v1/admin/live-ops').set(A());
    expect(ops.status).toBe(200);
    expect(ops.body.data.counts.unassignedBookings).toBeGreaterThanOrEqual(1);

    // Nearest eligible carers for manual assignment
    const near = await api().get(`/api/v1/admin/bookings/${bookingId}/nearest-carers`).set(A());
    expect(near.status).toBe(200);
    expect(near.body.data.length).toBeGreaterThan(0);

    // Assign #1 nearest carer
    const assigned = await api().post(`/api/v1/admin/bookings/${bookingId}/assign`).set(A()).send({
      carerId: near.body.data[0].carerId,
      note: 'Assigned via ops desk',
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.status).toBe('accepted');
    expect(assigned.body.data.carer.id).toBe(near.body.data[0].carerId);

    // Audit log has BOOKING_ASSIGNED
    const logs = await api().get('/api/v1/admin/audit-logs').set(A());
    expect(logs.body.data.some((l: any) => l.action === 'BOOKING_ASSIGNED' && l.entityId === bookingId)).toBe(true);

    // Admin can override booking status, paymentStatus, and totalPaise (recalculates 20/80 split)
    const ov = await api().patch(`/api/v1/admin/bookings/${bookingId}`).set(A()).send({
      status: 'completed',
      paymentStatus: 'refunded',
      totalPaise: 100000,
      reason: 'Customer goodwill adjustment',
    });
    expect(ov.status).toBe(200);
    expect(ov.body.data.status).toBe('completed');
    expect(ov.body.data.paymentStatus).toBe('refunded');
    expect(ov.body.data.pricing).toMatchObject({ totalPaise: 100000, commissionPaise: 20000, carerEarningPaise: 80000 });
  });
});

describe('super-admin full system control (users, carers, services, settings)', () => {
  it('creates, updates, blocks/unblocks users with strict 1-role isolation and prevents self-lockout', async () => {
    const phone = freshPhone();
    // Mixing multiple roles or assigning removed FAMILY role is rejected
    expect((await api().post('/api/v1/admin/users').set(A()).send({
      phone, fullName: 'Invalid Mix', roles: ['PATIENT', 'CARER'],
    })).status).toBe(400);
    expect((await api().post('/api/v1/admin/users').set(A()).send({
      phone, fullName: 'Removed Family', roles: ['FAMILY'],
    })).status).toBe(400);

    const created = await api().post('/api/v1/admin/users').set(A()).send({
      phone, fullName: 'Ops Manager One', roles: ['PATIENT'],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.roles).toEqual(['PATIENT']);
    const uid = created.body.data.id;

    // Switch isolated role to ADMIN and block user
    const blocked = await api().patch(`/api/v1/admin/users/${uid}`).set(A()).send({
      roles: ['ADMIN'], status: 'blocked', note: 'Temp suspend',
    });
    expect(blocked.status).toBe(200);
    expect(blocked.body.data.status).toBe('blocked');
    expect(blocked.body.data.roles).toEqual(['ADMIN']);

    // Unblock user
    const unblocked = await api().patch(`/api/v1/admin/users/${uid}`).set(A()).send({ status: 'active' });
    expect(unblocked.status).toBe(200);
    expect(unblocked.body.data.status).toBe('active');

    // Strict cross-role API isolation checks: ADMIN cannot hit patient/carer consumer APIs
    expect((await api().get('/api/v1/addresses').set(A())).status).toBe(403);
    expect((await api().get('/api/v1/me/recipients').set(A())).status).toBe(403);
    expect((await api().get('/api/v1/offers').set(A())).status).toBe(403);

    // Admin cannot accidentally block their own account
    const me = await api().get('/api/v1/me').set(A());
    const selfBlock = await api().patch(`/api/v1/admin/users/${me.body.data.id}`).set(A()).send({ status: 'blocked' });
    expect(selfBlock.status).toBe(400);
    expect(selfBlock.body.error.code).toBe('SELF_ACTION_BLOCKED');
  });

  it('directly onboards an approved carer in Porbandar, edits profile, manages services & platform settings', async () => {
    const elderly = (await one<any>("SELECT id FROM services WHERE code = 'elderly_companion'"))!;
    const phone = freshPhone();
    const carer = await api().post('/api/v1/admin/carers').set(A()).send({
      phone,
      fullName: 'Kiranben Jadeja',
      gender: 'female',
      experienceYears: 5,
      homeLat: 21.6417,
      homeLng: 69.6293, // Porbandar
      serviceRadiusKm: 10,
      languages: ['gu', 'hi'],
      services: [{ serviceId: elderly.id, hourlyRatePaise: 30000 }],
      schedulePreset: 'daily',
      verificationStatus: 'approved',
    });
    expect(carer.status).toBe(201);
    expect(carer.body.data.verificationStatus).toBe('approved');

    // Edit carer profile & force online
    const edited = await api().patch(`/api/v1/admin/carers/${carer.body.data.id}`).set(A()).send({
      level: 'gold', serviceRadiusKm: 15, isOnline: true,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ level: 'gold', serviceRadiusKm: 15, isOnline: true });

    // Porbandar is now immediately serviceable!
    const geo = await api().get('/api/v1/location/reverse').query({ lat: 21.6417, lng: 69.6293 });
    expect(geo.body.data.serviceable).toBe(true);

    // Services catalog CRUD
    const newSvc = await api().post('/api/v1/admin/services').set(A()).send({
      code: 'dementia_care_test',
      nameEn: 'Dementia care',
      nameHi: 'डिमेंशिया देखभाल',
      nameGu: 'ડિમેન્શિયા સંભાળ',
      minRatePaise: 35000,
      maxRatePaise: 80000,
      isClinical: false,
    });
    expect(newSvc.status).toBe(201);
    const updSvc = await api().patch(`/api/v1/admin/services/${newSvc.body.data.id}`).set(A()).send({
      maxRatePaise: 90000, isActive: false,
    });
    expect(updSvc.status).toBe(200);
    expect(updSvc.body.data).toMatchObject({ maxRatePaise: 90000, isActive: false });
    await exec('DELETE FROM services WHERE id = :id', { id: newSvc.body.data.id });

    // Platform settings read & update
    const sGet = await api().get('/api/v1/admin/settings').set(A());
    expect(sGet.status).toBe(200);
    expect(sGet.body.data.some((x: any) => x.key === 'commission_pct')).toBe(true);

    const sPut = await api().put('/api/v1/admin/settings').set(A()).send({
      settings: { support_phone: '+91 99999 88888' },
    });
    expect(sPut.status).toBe(200);
    expect(sPut.body.data.find((x: any) => x.key === 'support_phone').value).toBe('+91 99999 88888');

    // Clean up test carer so Porbandar isn't left seeded in test DB
    await exec('DELETE FROM users WHERE uuid = :u', { u: carer.body.data.id });
  });
});
