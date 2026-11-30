import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError, asyncHandler } from '../../common/errors';
import { requireAuth, requireRole } from '../../common/auth';
import { getPublicCarerPhotoPath, getPublicCarerProfile, searchCarers } from './service';

export const searchRouter = Router();

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const Query = z.object({
  serviceId: z.coerce.number().int().positive(),
  addressId: z.string().uuid().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  startAt: z.coerce.date().optional(),
  durationMin: z.coerce.number().int().min(30).max(720).default(120),
  isEmergency: bool.default(false),
  sort: z.enum(['nearest', 'rating', 'price']).default('nearest'),
  gender: z.enum(['male', 'female', 'other']).optional(),
  language: z.enum(['en', 'hi', 'gu']).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  maxPrice: z.coerce.number().int().positive().optional(), // paise per hour
  minExp: z.coerce.number().int().min(0).max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).refine((q) => q.isEmergency || q.startAt, { message: 'startAt is required unless isEmergency=true', path: ['startAt'] });

// GET /api/v1/carers/search — strictly PATIENT role only
searchRouter.get('/search', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const q = Query.parse(req.query);
  const out = await searchCarers({
    userId: req.user!.id, serviceId: q.serviceId, addressId: q.addressId, lat: q.lat, lng: q.lng,
    startAt: q.startAt, durationMin: q.durationMin, isEmergency: q.isEmergency, sort: q.sort,
    gender: q.gender, language: q.language, minRating: q.minRating, maxPricePaise: q.maxPrice,
    minExperience: q.minExp, page: q.page, limit: q.limit,
  });
  res.json(out);
}));

// GET /api/v1/carers/:id/photo — serves ONLY when both carer verification and photo are admin-approved
searchRouter.get('/:id/photo', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const size = req.query.size === 'thumb' ? 'thumb' : 'full';
  const filePath = await getPublicCarerPhotoPath(id, size);
  if (!fs.existsSync(filePath)) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Caregiver photo not available');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  fs.createReadStream(filePath).pipe(res);
}));

// GET /api/v1/carers/:id (public verified carer profile; explicit allow-list, never exposes private fields)
searchRouter.get('/:id', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await getPublicCarerProfile(id) });
}));
