import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../common/errors';
import { estimateTravelMinutes } from '../../common/geo';
import { one, query } from '../../db/pool';
import { shortName } from '../search/service';

export const catalogRouter = Router();

catalogRouter.get('/stats', asyncHandler(async (_req, res) => {
  const row = await one<any>(`
    SELECT
      (SELECT COUNT(*) FROM carer_profiles WHERE verification_status = 'approved') AS verified_carers,
      (SELECT COUNT(*) FROM services WHERE is_active = 1) AS services_count,
      (SELECT COALESCE(SUM(jobs_completed), 0) FROM carer_profiles WHERE verification_status = 'approved') AS visits_completed
  `);
  res.json({
    data: {
      verifiedCarers: Number(row?.verified_carers ?? 0),
      servicesCount: Number(row?.services_count ?? 0),
      visitsCompleted: Number(row?.visits_completed ?? 0),
    },
  });
}));

catalogRouter.get('/cities', asyncHandler(async (_req, res) => {
  const rows = await query('SELECT id, name, state, center_lat AS lat, center_lng AS lng FROM cities WHERE is_active = 1');
  res.json({ data: rows });
}));

catalogRouter.get('/services', asyncHandler(async (_req, res) => {
  const rows = await query(
    `SELECT id, code, name_en, name_hi, name_gu, description_en, min_rate_paise, max_rate_paise, is_clinical
     FROM services WHERE is_active = 1 ORDER BY id`);
  res.json({ data: rows.map((s: any) => ({
    id: s.id, code: s.code, name: { en: s.name_en, hi: s.name_hi, gu: s.name_gu },
    description: s.description_en, minRatePaise: s.min_rate_paise, maxRatePaise: s.max_rate_paise, isClinical: !!s.is_clinical,
  })) });
}));

// Public preview of the #1 nearest verified carer from a visitor's live location (no phone or coordinates returned).
catalogRouter.get('/nearest-preview', asyncHandler(async (req, res) => {
  const q = z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    serviceCode: z.string().max(40).optional(),
  }).parse(req.query);

  const row = await one<any>(
    `SELECT u.full_name, cp.rating_avg, cp.rating_count, cp.experience_years,
            cp.service_radius_km, cp.is_online,
            ST_Distance_Sphere(
              POINT(
                IF(cp.is_online = 1 AND cp.live_lng IS NOT NULL AND cp.last_location_at > UTC_TIMESTAMP() - INTERVAL 5 MINUTE, cp.live_lng, cp.home_lng),
                IF(cp.is_online = 1 AND cp.live_lat IS NOT NULL AND cp.last_location_at > UTC_TIMESTAMP() - INTERVAL 5 MINUTE, cp.live_lat, cp.home_lat)
              ),
              POINT(:lng, :lat)
            ) / 1000 AS distance_km
     FROM carer_profiles cp
     JOIN users u ON u.id = cp.user_id AND u.status = 'active'
     WHERE cp.verification_status = 'approved'
       AND (:code IS NULL OR EXISTS (
         SELECT 1 FROM carer_services cs JOIN services s ON s.id = cs.service_id
         WHERE cs.carer_id = cp.user_id AND s.code = :code AND s.is_active = 1
       ))
     ORDER BY distance_km ASC, cp.rating_avg DESC
     LIMIT 1`,
    { lat: q.lat, lng: q.lng, code: q.serviceCode || null },
  );

  if (!row) return res.json({ data: null });
  const km = Math.round(Number(row.distance_km) * 10) / 10;
  const travelMinutes = estimateTravelMinutes(Number(row.distance_km));
  res.json({
    data: {
      name: shortName(row.full_name),
      verified: true,
      rating: Number(row.rating_avg),
      reviewCount: Number(row.rating_count),
      experienceYears: Number(row.experience_years),
      isOnline: !!row.is_online,
      distanceKm: km,
      travelMinutes,
      inServiceRadius: Number(row.distance_km) <= Number(row.service_radius_km),
    },
  });
}));
