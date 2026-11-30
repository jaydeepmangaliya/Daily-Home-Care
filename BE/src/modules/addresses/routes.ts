import { Router } from 'express';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../../common/errors';
import { requireAuth, requireRole } from '../../common/auth';
import { haversineKm, isValidLatLng, isWithinIndia } from '../../common/geo';
import { exec, one, pool, query } from '../../db/pool';

export const addressRouter = Router();
addressRouter.use(requireAuth, requireRole('PATIENT'));

export const fmtAddress = (a: any) => ({
  id: a.uuid,
  label: a.label,
  houseFlat: a.house_flat ?? null,
  line1: a.line1,
  line2: a.line2 ?? null,
  landmark: a.landmark ?? null,
  area: a.area ?? null,
  city: a.city_name ?? null,
  state: a.state_name ?? null,
  pincode: a.pincode ?? null,
  lat: Number(a.lat),
  lng: Number(a.lng),
  cityId: a.city_id ?? null,
  isPrimary: !!a.is_primary,
});

async function resolveNearestCity(lat: number, lng: number) {
  const cities = await query<any>('SELECT id, name, center_lat, center_lng FROM cities WHERE is_active = 1');
  return cities
    .map((c) => ({ id: c.id, name: c.name, d: haversineKm(lat, lng, c.center_lat, c.center_lng) }))
    .filter((c) => c.d <= 50)
    .sort((a, b) => a.d - b.d)[0] ?? null;
}

/** GET /api/v1/addresses/primary — returns the patient's single primary address (or null). */
addressRouter.get('/primary', asyncHandler(async (req, res) => {
  let row = await one<any>(
    'SELECT * FROM addresses WHERE user_id = :u AND deleted_at IS NULL AND is_primary = 1 ORDER BY id DESC LIMIT 1',
    { u: req.user!.id },
  );
  if (!row) {
    row = await one<any>(
      'SELECT * FROM addresses WHERE user_id = :u AND deleted_at IS NULL ORDER BY id DESC LIMIT 1',
      { u: req.user!.id },
    );
  }
  res.json({ data: row ? fmtAddress(row) : null });
}));

/**
 * PUT /api/v1/addresses/primary — set or update the patient's single primary address.
 * Previous historical address rows are demoted (is_primary = 0) and left untouched in DB for past bookings.
 */
addressRouter.put('/primary', asyncHandler(async (req, res) => {
  const b = z.object({
    label: z.string().trim().min(1).max(40).default('My address'),
    houseFlat: z.string().trim().max(120).optional(),
    line1: z.string().trim().min(2).max(200),
    landmark: z.string().trim().max(120).optional(),
    area: z.string().trim().max(100).optional(),
    city: z.string().trim().min(1).max(80).optional(),
    state: z.string().trim().min(1).max(80).optional(),
    pincode: z.string().trim().regex(/^\d{6}$/).optional().or(z.literal('')),
    lat: z.number(),
    lng: z.number(),
  }).parse(req.body);

  if (!isWithinIndia(b.lat, b.lng)) {
    throw new ApiError(400, 'LOCATION_OUTSIDE_INDIA', 'Location must be inside India');
  }

  const near = await resolveNearestCity(b.lat, b.lng);
  const areaName = b.area || b.city || b.landmark || (near ? near.name : b.line1.slice(0, 60));
  const cityName = b.city || near?.name || null;
  const cleanPin = b.pincode && /^\d{6}$/.test(b.pincode) ? b.pincode : null;

  const conn = await pool.getConnection();
  let uuid = randomUUID();
  try {
    await conn.beginTransaction();
    // Demote any previous primary addresses (leave rows intact for past bookings)
    await conn.query(
      'UPDATE addresses SET is_primary = 0 WHERE user_id = :u AND is_primary = 1',
      { u: req.user!.id },
    );
    await conn.query(
      `INSERT INTO addresses
         (uuid, user_id, label, house_flat, line1, line2, landmark, area, city_name, state_name, city_id, pincode, lat, lng, is_primary)
       VALUES
         (:uuid, :u, :label, :houseFlat, :line1, NULL, :landmark, :area, :cityName, :stateName, :cityId, :pincode, :lat, :lng, 1)`,
      {
        uuid,
        u: req.user!.id,
        label: b.label,
        houseFlat: b.houseFlat || null,
        line1: b.line1,
        landmark: b.landmark || null,
        area: areaName,
        cityName,
        stateName: b.state || null,
        cityId: near?.id ?? null,
        pincode: cleanPin,
        lat: b.lat,
        lng: b.lng,
      },
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  const saved = await one<any>('SELECT * FROM addresses WHERE uuid = :uuid', { uuid });
  res.json({ data: fmtAddress(saved) });
}));

addressRouter.get('/', asyncHandler(async (req, res) => {
  const rows = await query(
    'SELECT * FROM addresses WHERE user_id = :u AND deleted_at IS NULL ORDER BY is_primary DESC, id DESC',
    { u: req.user!.id },
  );
  res.json({ data: rows.map(fmtAddress) });
}));

addressRouter.post('/', asyncHandler(async (req, res) => {
  const b = z.object({
    label: z.string().trim().min(1).max(40),
    houseFlat: z.string().trim().max(120).optional(),
    line1: z.string().trim().min(3).max(200),
    line2: z.string().trim().max(200).optional(),
    landmark: z.string().trim().max(120).optional(),
    area: z.string().trim().max(100).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    pincode: z.string().regex(/^\d{6}$/).optional(),
    lat: z.number(),
    lng: z.number(),
    isPrimary: z.boolean().optional(),
  }).parse(req.body);
  if (!isValidLatLng(b.lat, b.lng)) throw new ApiError(400, 'LOCATION_INVALID', 'Location is not valid');

  const near = await resolveNearestCity(b.lat, b.lng);
  const areaName = b.area || b.landmark || (near ? near.name : b.line1.slice(0, 60));

  const hasPrimary = await one<any>(
    'SELECT id FROM addresses WHERE user_id = :u AND deleted_at IS NULL AND is_primary = 1 LIMIT 1',
    { u: req.user!.id },
  );
  const makePrimary = b.isPrimary ?? !hasPrimary;
  if (makePrimary) {
    await exec('UPDATE addresses SET is_primary = 0 WHERE user_id = :u AND is_primary = 1', { u: req.user!.id });
  }

  const uuid = randomUUID();
  await exec(
    `INSERT INTO addresses
       (uuid, user_id, label, house_flat, line1, line2, landmark, area, city_name, state_name, city_id, pincode, lat, lng, is_primary)
     VALUES
       (:uuid, :u, :label, :houseFlat, :line1, :line2, :landmark, :area, :cityName, :stateName, :city, :pincode, :lat, :lng, :isPrimary)`,
    {
      uuid,
      u: req.user!.id,
      label: b.label,
      houseFlat: b.houseFlat ?? null,
      line1: b.line1,
      line2: b.line2 ?? null,
      landmark: b.landmark ?? null,
      area: areaName,
      cityName: b.city ?? near?.name ?? null,
      stateName: b.state ?? null,
      city: near?.id ?? null,
      pincode: b.pincode ?? null,
      lat: b.lat,
      lng: b.lng,
      isPrimary: makePrimary ? 1 : 0,
    },
  );
  res.status(201).json({ data: fmtAddress(await one('SELECT * FROM addresses WHERE uuid = :uuid', { uuid })) });
}));

addressRouter.patch('/:id', asyncHandler(async (req, res) => {
  const b = z.object({
    label: z.string().trim().min(1).max(40).optional(),
    houseFlat: z.string().trim().max(120).optional(),
    line1: z.string().trim().min(3).max(200).optional(),
    landmark: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    pincode: z.string().regex(/^\d{6}$/).optional(),
  }).parse(req.body);
  const existing = await one<any>('SELECT * FROM addresses WHERE uuid = :id AND user_id = :u AND deleted_at IS NULL', { id: req.params.id, u: req.user!.id });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Address not found');
  await exec(
    `UPDATE addresses
     SET label = COALESCE(:label, label),
         house_flat = COALESCE(:houseFlat, house_flat),
         line1 = COALESCE(:line1, line1),
         landmark = COALESCE(:landmark, landmark),
         city_name = COALESCE(:city, city_name),
         state_name = COALESCE(:state, state_name),
         pincode = COALESCE(:pincode, pincode)
     WHERE id = :id`,
    {
      label: b.label ?? null,
      houseFlat: b.houseFlat ?? null,
      line1: b.line1 ?? null,
      landmark: b.landmark ?? null,
      city: b.city ?? null,
      state: b.state ?? null,
      pincode: b.pincode ?? null,
      id: existing.id,
    },
  );
  res.json({ data: fmtAddress(await one('SELECT * FROM addresses WHERE id = :id', { id: existing.id })) });
}));

addressRouter.delete('/:id', asyncHandler(async (req, res) => {
  const r = await exec('UPDATE addresses SET deleted_at = UTC_TIMESTAMP(), is_primary = 0 WHERE uuid = :id AND user_id = :u AND deleted_at IS NULL',
    { id: req.params.id, u: req.user!.id });
  if (r.affectedRows === 0) throw new ApiError(404, 'NOT_FOUND', 'Address not found');
  res.json({ data: { ok: true } });
}));
