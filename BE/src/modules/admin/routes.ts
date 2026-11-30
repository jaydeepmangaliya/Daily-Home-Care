import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../../common/errors';
import { requireAuth, requireRole, Role } from '../../common/auth';
import { resolveDocumentPath } from '../../common/uploads';
import { expireDueOffers } from '../bookings/service';
import * as svc from './service';
import * as superSvc from './superService';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('ADMIN'));

const ROLE_ENUM = z.enum(['PATIENT', 'CARER', 'ADMIN']);

// ── LIVE OPS & SYSTEM TOOLS ────────────────────────────────────────────────

adminRouter.get('/live-ops', asyncHandler(async (_req, res) => {
  res.json({ data: await svc.getLiveOps() });
}));

adminRouter.post('/system/expire-offers', asyncHandler(async (_req, res) => {
  res.json({ data: await expireDueOffers() });
}));

// ── USERS & ROLES ──────────────────────────────────────────────────────────

adminRouter.get('/users', asyncHandler(async (req, res) => {
  const q = z.object({
    q: z.string().max(100).optional(),
    role: ROLE_ENUM.optional(),
    status: z.enum(['active', 'blocked', 'deleted']).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }).parse(req.query);
  res.json({ data: await superSvc.listAdminUsers(q) });
}));

adminRouter.post('/users', asyncHandler(async (req, res) => {
  const b = z.object({
    phone: z.string().min(10).max(20),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().email().max(255).optional(),
    password: z.string().min(8).max(100).optional(),
    gender: z.enum(['male', 'female', 'other']).optional(),
    language: z.enum(['en', 'hi', 'gu']).optional(),
    roles: z.array(ROLE_ENUM).length(1, 'Each account must have exactly one isolated role (PATIENT, CARER, or ADMIN)'),
  }).parse(req.body);
  res.status(201).json({ data: await superSvc.adminCreateUser(req.user!.id, { ...b, roles: b.roles as Role[] }, req.ip) });
}));

adminRouter.patch('/users/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().email().max(255).nullable().optional(),
    gender: z.enum(['male', 'female', 'other']).nullable().optional(),
    language: z.enum(['en', 'hi', 'gu']).optional(),
    status: z.enum(['active', 'blocked']).optional(),
    roles: z.array(ROLE_ENUM).length(1, 'Each account must have exactly one isolated role (PATIENT, CARER, or ADMIN)').optional(),
    password: z.string().min(8).max(100).optional(),
    note: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await superSvc.adminUpdateUser(id, req.user!.id, { ...b, roles: b.roles as Role[] | undefined }, req.ip) });
}));

adminRouter.post('/users/:id/unlock-otp', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await superSvc.adminUnlockUserOtp(id, req.user!.id, req.ip) });
}));

adminRouter.delete('/users/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await superSvc.adminDeleteUser(id, req.user!.id, req.ip) });
}));

// ── CARERS & KYC DOCUMENTS ─────────────────────────────────────────────────

adminRouter.get('/carers', asyncHandler(async (req, res) => {
  const { status } = z.object({ status: z.enum(['draft', 'pending', 'approved', 'rejected', 'suspended']).optional() }).parse(req.query);
  res.json({ data: await svc.listAdminCarers(status) });
}));

adminRouter.post('/carers', asyncHandler(async (req, res) => {
  const b = z.object({
    phone: z.string().min(10).max(20),
    fullName: z.string().trim().min(2).max(120),
    gender: z.enum(['male', 'female', 'other']).optional(),
    bio: z.string().trim().max(1000).optional(),
    experienceYears: z.coerce.number().int().min(0).max(50).default(3),
    homeLat: z.coerce.number().min(-90).max(90),
    homeLng: z.coerce.number().min(-180).max(180),
    serviceRadiusKm: z.coerce.number().min(1).max(50).default(10),
    level: z.enum(['bronze', 'silver', 'gold']).default('bronze'),
    languages: z.array(z.string().min(2).max(5)).default(['gu', 'hi']),
    services: z.array(z.object({
      serviceId: z.coerce.number().int().positive(),
      hourlyRatePaise: z.coerce.number().int().positive(),
    })).min(1),
    schedulePreset: z.enum(['daily', 'weekdays', 'nights']).default('daily'),
    verificationStatus: z.enum(['approved', 'pending']).default('approved'),
  }).parse(req.body);
  res.status(201).json({ data: await superSvc.adminCreateCarer(req.user!.id, b, req.ip) });
}));

adminRouter.get('/carers/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await svc.getAdminCarerDetail(id) });
}));

adminRouter.patch('/carers/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    bio: z.string().trim().max(1000).optional(),
    experienceYears: z.coerce.number().int().min(0).max(50).optional(),
    homeLat: z.coerce.number().min(-90).max(90).optional(),
    homeLng: z.coerce.number().min(-180).max(180).optional(),
    serviceRadiusKm: z.coerce.number().min(1).max(50).optional(),
    level: z.enum(['bronze', 'silver', 'gold']).optional(),
    isOnline: z.boolean().optional(),
    languages: z.array(z.string().min(2).max(5)).optional(),
    services: z.array(z.object({
      serviceId: z.coerce.number().int().positive(),
      hourlyRatePaise: z.coerce.number().int().positive(),
    })).optional(),
    note: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await superSvc.adminUpdateCarer(id, req.user!.id, b, req.ip) });
}));

adminRouter.get('/documents/:docId/file', asyncHandler(async (req, res) => {
  const docId = z.string().uuid().parse(req.params.docId);
  const doc = await svc.getAdminDocumentFile(docId);
  const fullPath = resolveDocumentPath(doc.file_key);
  if (!fs.existsSync(fullPath)) throw new ApiError(404, 'FILE_MISSING', 'Document file not found');
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${doc.original_name.replace(/["\r\n]/g, '')}"`);
  fs.createReadStream(fullPath).pipe(res);
}));

adminRouter.patch('/documents/:docId', asyncHandler(async (req, res) => {
  const docId = z.string().uuid().parse(req.params.docId);
  const b = z.object({
    status: z.enum(['approved', 'rejected']),
    rejectReason: z.string().trim().max(300).optional(),
    rejectApplication: z.boolean().optional(),
  }).parse(req.body);
  res.json({
    data: await superSvc.adminReviewDocument(docId, req.user!.id, b.status, b.rejectReason, req.ip, !!b.rejectApplication),
  });
}));

adminRouter.post('/carers/:id/approve', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    note: z.string().trim().max(300).optional(),
    checklist: z.record(z.string(), z.boolean()).optional(),
  }).parse(req.body ?? {});
  res.json({ data: await svc.reviewCarer(id, req.user!.id, 'approved', { ...b, ip: req.ip }) });
}));

adminRouter.post('/carers/:id/reject', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
  res.json({ data: await svc.reviewCarer(id, req.user!.id, 'rejected', { reason: b.reason, ip: req.ip }) });
}));

adminRouter.post('/carers/:id/suspend', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
  res.json({ data: await svc.reviewCarer(id, req.user!.id, 'suspended', { reason: b.reason, ip: req.ip }) });
}));

adminRouter.get('/carers/:id/photo', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const kind = req.query.kind === 'approved' ? 'approved' : 'pending';
  const size = req.query.size === 'thumb' ? 'thumb' : 'full';
  const filePath = await svc.getAdminCarerPhotoPath(id, kind, size);
  if (!fs.existsSync(filePath)) throw new ApiError(404, 'FILE_MISSING', 'Photo file not found');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
}));

adminRouter.post('/carers/:id/review-photo', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await svc.reviewCarerPhoto(id, req.user!.id, b.decision, b.reason, req.ip) });
}));

adminRouter.post('/carers/:id/review-bio', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await svc.reviewCarerBio(id, req.user!.id, b.decision, b.reason, req.ip) });
}));

adminRouter.post('/carers/:id/qualifications/:qualId/review', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const qualId = z.coerce.number().int().positive().parse(req.params.qualId);
  const b = z.object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await svc.reviewCarerQualification(id, qualId, req.user!.id, b.decision, b.reason, req.ip) });
}));

adminRouter.post('/carers/:id/badges', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    badges: z.array(z.enum(['id_verified', 'cert_verified', 'police_verified', 'photo_verified', 'reference_checked'])).max(10),
    note: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await svc.updateCarerBadges(id, req.user!.id, b.badges, b.note, req.ip) });
}));

// ── BOOKINGS FULL CONTROL ──────────────────────────────────────────────────

adminRouter.get('/bookings', asyncHandler(async (req, res) => {
  const q = z.object({
    status: z.enum(['requested', 'accepted', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'expired']).optional(),
    q: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }).parse(req.query);
  res.json({ data: await svc.listAdminBookings(q.status, q.limit, q.q) });
}));

adminRouter.get('/bookings/:id/nearest-carers', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const includeAll = req.query.includeAll === 'true' || req.query.includeAll === '1';
  res.json({ data: await svc.getNearestCarersForBooking(id, includeAll) });
}));

adminRouter.post('/bookings/:id/assign', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    carerId: z.string().uuid(),
    note: z.string().trim().max(300).optional(),
    force: z.boolean().optional(),
  }).parse(req.body);
  res.json({ data: await svc.adminAssignBooking(id, b.carerId, req.user!.id, b.note, req.ip, !!b.force) });
}));

adminRouter.patch('/bookings/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    status: z.enum(['requested', 'accepted', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'expired']).optional(),
    paymentStatus: z.enum(['pending', 'test_paid', 'cash_due', 'cash_collected', 'refunded']).optional(),
    totalPaise: z.coerce.number().int().min(0).max(50_000_000).optional(),
    notes: z.string().trim().max(500).optional(),
    startAt: z.coerce.date().optional(),
    durationMin: z.coerce.number().int().min(30).max(720).optional(),
    reason: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: await superSvc.adminUpdateBooking(id, req.user!.id, b, req.ip) });
}));

// ── SERVICES CATALOG CRUD ──────────────────────────────────────────────────

adminRouter.get('/services', asyncHandler(async (_req, res) => {
  res.json({ data: await superSvc.listAdminServices() });
}));

adminRouter.post('/services', asyncHandler(async (req, res) => {
  const b = z.object({
    code: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'Code must be lowercase letters, numbers, underscores'),
    nameEn: z.string().trim().min(2).max(100),
    nameHi: z.string().trim().min(1).max(100),
    nameGu: z.string().trim().min(1).max(100),
    descriptionEn: z.string().trim().max(300).optional(),
    minRatePaise: z.coerce.number().int().min(5000).max(1_000_000),
    maxRatePaise: z.coerce.number().int().min(5000).max(2_000_000),
    isClinical: z.boolean().default(false),
    isActive: z.boolean().default(true),
  }).parse(req.body);
  res.status(201).json({ data: await superSvc.adminCreateService(req.user!.id, b, req.ip) });
}));

adminRouter.patch('/services/:id', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const b = z.object({
    nameEn: z.string().trim().min(2).max(100).optional(),
    nameHi: z.string().trim().min(1).max(100).optional(),
    nameGu: z.string().trim().min(1).max(100).optional(),
    descriptionEn: z.string().trim().max(300).optional(),
    minRatePaise: z.coerce.number().int().min(5000).max(1_000_000).optional(),
    maxRatePaise: z.coerce.number().int().min(5000).max(2_000_000).optional(),
    isClinical: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }).parse(req.body);
  res.json({ data: await superSvc.adminUpdateService(id, req.user!.id, b, req.ip) });
}));

// ── PLATFORM SETTINGS ──────────────────────────────────────────────────────

adminRouter.get('/settings', asyncHandler(async (_req, res) => {
  res.json({ data: await superSvc.listPlatformSettings() });
}));

adminRouter.put('/settings', asyncHandler(async (req, res) => {
  const b = z.object({
    settings: z.record(z.string().min(1).max(64), z.string().max(500)),
  }).parse(req.body);
  res.json({ data: await superSvc.updatePlatformSettings(req.user!.id, b.settings, req.ip) });
}));

// ── AUDIT LOGS ─────────────────────────────────────────────────────────────

adminRouter.get('/audit-logs', asyncHandler(async (req, res) => {
  const q = z.object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
    entityType: z.string().max(40).optional(),
    q: z.string().max(100).optional(),
  }).parse(req.query);
  res.json({ data: await svc.listAuditLogs(q.limit, q.entityType, q.q) });
}));
