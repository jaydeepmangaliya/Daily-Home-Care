import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../../common/errors';
import { requireAuth, requireRole } from '../../common/auth';
import { isValidLatLng } from '../../common/geo';
import { docUpload, resolveDocumentPath } from '../../common/uploads';
import { exec, one } from '../../db/pool';
import { photoUpload, resolvePhotoPath } from './photo';
import * as svc from './service';

export const carerRouter = Router();
carerRouter.use(requireAuth, requireRole('CARER'));

async function approvedProfile(userId: number) {
  const p = await one<any>('SELECT user_id, verification_status FROM carer_profiles WHERE user_id = :u', { u: userId });
  if (!p) throw new ApiError(404, 'CARER_PROFILE_MISSING', 'Complete your Care Partner registration first');
  if (p.verification_status !== 'approved') throw new ApiError(403, 'NOT_VERIFIED', 'Your profile is not verified yet');
  return p;
}

carerRouter.get('/skills', asyncHandler(async (_req, res) => {
  res.json({ data: await svc.listActiveSkills() });
}));

carerRouter.get('/profile', asyncHandler(async (req, res) => {
  res.json({ data: await svc.getOwnCarerProfile(req.user!.id) });
}));

carerRouter.put('/profile', asyncHandler(async (req, res) => {
  const b = z.object({
    fullName: z.string().trim().min(2).max(120),
    gender: z.enum(['male', 'female', 'other']),
    headline: z.string().trim().max(60).nullable().optional(),
    bio: z.string().trim().min(10, 'Bio must be at least 10 characters').max(300),
    experienceYears: z.coerce.number().int().min(0).max(40),
    homeLat: z.coerce.number().min(-90).max(90),
    homeLng: z.coerce.number().min(-180).max(180),
    serviceRadiusKm: z.coerce.number().min(1).max(50),
    serviceAreaName: z.string().trim().max(80).nullable().optional(),
    languages: z.array(z.enum(['en', 'hi', 'gu', 'mr', 'pa', 'bn', 'ta', 'te', 'kn'])).min(1).max(5),
    skillIds: z.array(z.coerce.number().int().positive()).max(8).optional(),
    pastRoles: z.array(z.object({
      title: z.string().trim().min(2).max(60),
      placeType: z.enum(['hospital', 'clinic', 'home_care', 'nursing_home', 'ngo', 'other']).default('home_care'),
      years: z.coerce.number().int().min(0).max(40),
    })).max(3).optional(),
    qualifications: z.array(z.object({
      name: z.string().trim().min(2).max(100),
      institute: z.string().trim().min(2).max(120),
      year: z.coerce.number().int().min(1960).max(2035),
      documentId: z.string().uuid().nullable().optional(),
    })).max(3).optional(),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    references: z.array(z.object({
      name: z.string().trim().min(2).max(80),
      relation: z.string().trim().min(2).max(40),
      phone: z.string().trim().min(10).max(20),
    })).max(2).optional(),
    emergencyContact: z.object({
      name: z.string().trim().min(2).max(80),
      relation: z.string().trim().min(2).max(40),
      phone: z.string().trim().min(10).max(20),
    }).nullable().optional(),
    onboardingStep: z.coerce.number().int().min(1).max(5).optional(),
  }).parse(req.body);
  res.json({
    data: await svc.upsertCarerProfile(req.user!.id, {
      ...b,
      headline: b.headline ?? undefined,
      serviceAreaName: b.serviceAreaName ?? undefined,
    }),
  });
}));

carerRouter.post('/photo', photoUpload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'FILE_REQUIRED', 'Choose a JPG or PNG photo (min 400x400 px, max 5 MB)');
  res.status(201).json({ data: await svc.uploadCarerPhoto(req.user!.id, req.file) });
}));

carerRouter.get('/photo', asyncHandler(async (req, res) => {
  const variant = req.query.size === 'thumb' ? 'thumb' : 'full';
  const key = await svc.getOwnPhotoKey(req.user!.id, variant);
  const fullPath = resolvePhotoPath(key);
  if (!fs.existsSync(fullPath)) throw new ApiError(404, 'FILE_MISSING', 'Photo file not found');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=60');
  fs.createReadStream(fullPath).pipe(res);
}));

carerRouter.put('/services', asyncHandler(async (req, res) => {
  const b = z.object({
    services: z.array(z.object({
      serviceId: z.coerce.number().int().positive(),
      hourlyRatePaise: z.coerce.number().int().positive(),
    })).min(1),
  }).parse(req.body);
  res.json({ data: await svc.updateCarerServices(req.user!.id, b.services) });
}));

carerRouter.put('/availability', asyncHandler(async (req, res) => {
  const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use HH:MM format');
  const b = z.object({
    slots: z.array(z.object({
      weekday: z.coerce.number().int().min(0).max(6),
      startTime: hhmm,
      endTime: hhmm,
    })).min(1).max(42),
  }).parse(req.body);
  res.json({ data: await svc.updateCarerAvailability(req.user!.id, b.slots) });
}));

carerRouter.post('/time-off', asyncHandler(async (req, res) => {
  const b = z.object({
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    reason: z.string().trim().max(200).optional(),
  }).parse(req.body);
  res.status(201).json({ data: await svc.addCarerTimeOff(req.user!.id, b.startAt, b.endAt, b.reason) });
}));

carerRouter.delete('/time-off/:id', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json({ data: await svc.deleteCarerTimeOff(req.user!.id, id) });
}));

carerRouter.post('/documents', docUpload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'FILE_REQUIRED', 'Choose a file to upload (JPG, PNG, WebP, or PDF, max 5 MB)');
  const b = z.object({
    docType: z.enum(['aadhaar', 'pan', 'certificate', 'police', 'photo']),
    idLast4: z.string().trim().max(12).optional(),
  }).parse(req.body);
  res.status(201).json({ data: await svc.uploadCarerDocument(req.user!.id, b.docType, req.file, b.idLast4) });
}));

carerRouter.get('/documents/:id/file', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const doc = await svc.getOwnDocumentFile(req.user!.id, id);
  const fullPath = resolveDocumentPath(doc.file_key);
  if (!fs.existsSync(fullPath)) throw new ApiError(404, 'FILE_MISSING', 'Document file not found');
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${doc.original_name.replace(/["\r\n]/g, '')}"`);
  fs.createReadStream(fullPath).pipe(res);
}));

carerRouter.delete('/documents/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await svc.deleteCarerDocument(req.user!.id, id) });
}));

carerRouter.post('/submit-verification', asyncHandler(async (req, res) => {
  res.json({ data: await svc.submitForVerification(req.user!.id) });
}));

const loc = z.object({ lat: z.number(), lng: z.number() });

/** Go online (needs a location and a complete, verified profile). Live location is cleared when going offline. */
carerRouter.post('/online', asyncHandler(async (req, res) => {
  const b = z.object({ online: z.boolean(), lat: z.number().optional(), lng: z.number().optional() }).parse(req.body);
  await approvedProfile(req.user!.id);
  if (b.online) {
    if (b.lat === undefined || b.lng === undefined || !isValidLatLng(b.lat, b.lng))
      throw new ApiError(400, 'LOCATION_REQUIRED', 'Location is required to go online');
    const own = await svc.getOwnCarerProfile(req.user!.id);
    if (own && !own.completeness.isComplete) {
      throw new ApiError(
        403,
        'PROFILE_INCOMPLETE',
        `Complete your profile (${own.completeness.score}/100) before going online`,
        { score: own.completeness.score, tips: own.completeness.tips },
      );
    }
    await exec('UPDATE carer_profiles SET is_online = 1, live_lat = :lat, live_lng = :lng, last_location_at = UTC_TIMESTAMP() WHERE user_id = :u',
      { lat: b.lat, lng: b.lng, u: req.user!.id });
  } else {
    await exec('UPDATE carer_profiles SET is_online = 0, live_lat = NULL, live_lng = NULL, last_location_at = NULL WHERE user_id = :u', { u: req.user!.id });
  }
  res.json({ data: { online: b.online } });
}));

/** Called about every 60 seconds while online. */
carerRouter.post('/location', asyncHandler(async (req, res) => {
  const b = loc.parse(req.body);
  if (!isValidLatLng(b.lat, b.lng)) throw new ApiError(400, 'LOCATION_INVALID', 'Location is not valid');
  await approvedProfile(req.user!.id);
  const r = await exec('UPDATE carer_profiles SET live_lat = :lat, live_lng = :lng, last_location_at = UTC_TIMESTAMP() WHERE user_id = :u AND is_online = 1',
    { lat: b.lat, lng: b.lng, u: req.user!.id });
  if (r.affectedRows === 0) throw new ApiError(409, 'NOT_ONLINE', 'Go online first');
  res.json({ data: { ok: true } });
}));
