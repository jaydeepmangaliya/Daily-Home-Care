import { Router } from 'express';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../../common/errors';
import { requireAuth, requireRole } from '../../common/auth';
import { normalizeIndianPhone } from '../../common/phone';
import { exec, one, query } from '../../db/pool';
import { publicUser } from '../auth/service';

export const meRouter = Router();
meRouter.use(requireAuth);

async function currentUser(id: number) {
  const u = await one<any>('SELECT * FROM users WHERE id = :id', { id });
  if (!u) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  const roles = (await query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = :id', { id })).map((r) => r.role);
  return publicUser(u, roles);
}

meRouter.get('/', asyncHandler(async (req, res) => { res.json({ data: await currentUser(req.user!.id) }); }));

meRouter.patch('/', asyncHandler(async (req, res) => {
  const b = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    gender: z.enum(['male', 'female', 'other']).optional(),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    language: z.enum(['en', 'hi', 'gu']).optional(),
  }).parse(req.body);
  await exec(
    `UPDATE users SET full_name = COALESCE(:fullName, full_name), gender = COALESCE(:gender, gender),
            dob = COALESCE(:dob, dob), language = COALESCE(:language, language) WHERE id = :id`,
    { fullName: b.fullName ?? null, gender: b.gender ?? null, dob: b.dob ?? null, language: b.language ?? null, id: req.user!.id });
  res.json({ data: await currentUser(req.user!.id) });
}));

// DPDP: every consent (and withdrawal) is stored with version and time.
meRouter.post('/consents', asyncHandler(async (req, res) => {
  const b = z.object({
    type: z.enum(['terms', 'privacy', 'health_data', 'location', 'marketing']),
    version: z.string().min(1).max(20),
    granted: z.boolean(),
    device: z.string().max(100).optional(),
  }).parse(req.body);
  await exec('INSERT INTO consents (user_id, type, version, granted, ip, device) VALUES (:u,:t,:v,:g,:ip,:d)',
    { u: req.user!.id, t: b.type, v: b.version, g: b.granted ? 1 : 0, ip: req.ip ?? null, d: b.device ?? null });
  res.status(201).json({ data: { ok: true } });
}));

meRouter.get('/consents', asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT c.type, c.version, c.granted, c.created_at AS createdAt FROM consents c
     JOIN (SELECT type, MAX(id) AS id FROM consents WHERE user_id = :u GROUP BY type) l ON l.id = c.id`, { u: req.user!.id });
  res.json({ data: rows });
}));

const fmtRecipient = (r: any) => ({
  id: r.uuid,
  fullName: r.full_name,
  relation: r.relation,
  phone: r.phone,
  gender: r.gender,
});

// Saved care recipients (for booking for Father/Mother/others) — strictly isolated to PATIENT role.
meRouter.get('/recipients', requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const rows = await query<any>(
    'SELECT uuid, full_name, relation, phone, gender FROM care_recipients WHERE owner_user_id = :u AND deleted_at IS NULL ORDER BY id DESC',
    { u: req.user!.id },
  );
  res.json({ data: rows.map(fmtRecipient) });
}));

meRouter.post('/recipients', requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const b = z.object({
    fullName: z.string().trim().min(2).max(120),
    relation: z.string().trim().min(2).max(40),
    phone: z.string().trim().max(20).optional(),
    gender: z.enum(['male', 'female', 'other']).optional(),
  }).parse(req.body);
  const phone = b.phone ? normalizeIndianPhone(b.phone) : null;
  const uuid = randomUUID();
  await exec(
    `INSERT INTO care_recipients (uuid, owner_user_id, full_name, relation, phone, gender)
     VALUES (:uuid, :u, :name, :rel, :phone, :gender)`,
    { uuid, u: req.user!.id, name: b.fullName, rel: b.relation, phone, gender: b.gender ?? null },
  );
  res.status(201).json({ data: fmtRecipient(await one('SELECT uuid, full_name, relation, phone, gender FROM care_recipients WHERE uuid = :uuid', { uuid })) });
}));

meRouter.delete('/recipients/:id', requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const r = await exec(
    'UPDATE care_recipients SET deleted_at = UTC_TIMESTAMP() WHERE uuid = :id AND owner_user_id = :u AND deleted_at IS NULL',
    { id: req.params.id, u: req.user!.id },
  );
  if (r.affectedRows === 0) throw new ApiError(404, 'NOT_FOUND', 'Recipient not found');
  res.json({ data: { ok: true } });
}));
