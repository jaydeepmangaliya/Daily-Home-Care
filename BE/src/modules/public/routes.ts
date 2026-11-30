import { Router } from 'express';
import { z } from 'zod';
import { verifyAccessToken } from '../../common/auth';
import { asyncHandler } from '../../common/errors';
import { getPublicCaregiverBySlug, getPublicCaregiverReviews } from './service';

export const publicRouter = Router();

const SlugParam = z.string().trim().min(3).max(80).regex(/^[a-z0-9-]+$/);

function optionalViewerId(authHeader?: string): number | undefined {
  if (!authHeader?.startsWith('Bearer ')) return undefined;
  const user = verifyAccessToken(authHeader.slice(7));
  return user?.id;
}

// GET /api/v1/public/caregivers/:slug — no login required, explicit allow-list, 60s cached
publicRouter.get('/caregivers/:slug', asyncHandler(async (req, res) => {
  const slug = SlugParam.parse(req.params.slug);
  const viewerId = optionalViewerId(req.headers.authorization);
  const data = await getPublicCaregiverBySlug(slug, viewerId);
  res.setHeader('Cache-Control', viewerId ? 'private, max-age=60' : 'public, max-age=60');
  res.json({ data });
}));

// GET /api/v1/public/caregivers/:slug/reviews — up to 50 reviews for "See all"
publicRouter.get('/caregivers/:slug/reviews', asyncHandler(async (req, res) => {
  const slug = SlugParam.parse(req.params.slug);
  const data = await getPublicCaregiverReviews(slug);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ data });
}));
