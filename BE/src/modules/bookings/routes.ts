import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../common/errors';
import { requireAuth, requireRole } from '../../common/auth';
import * as svc from './service';
import * as tracking from './tracking';
import * as liveTracking from '../tracking/service';

export const bookingRouter = Router();
export const offerRouter = Router();

const VisitAddressSchema = z.object({
  houseFlat: z.string().trim().max(120).optional(),
  line1: z.string().trim().min(2).max(200),
  area: z.string().trim().max(100).optional(),
  landmark: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  pincode: z.string().trim().regex(/^\d{6}$/).optional().or(z.literal('')),
  lat: z.number(),
  lng: z.number(),
});

const CreateSchema = z.object({
  serviceId: z.coerce.number().int().positive(),
  addressId: z.string().uuid().optional(),
  visitAddress: VisitAddressSchema.optional(),
  mode: z.enum(['direct', 'nearest']).optional(),
  carerId: z.string().uuid().optional(),
  startAt: z.coerce.date().optional(),
  durationMin: z.coerce.number().int().min(30).max(720).default(120),
  isEmergency: z.boolean().default(false),
  paymentMode: z.enum(['test_online', 'cash']).default('test_online'),
  notes: z.string().trim().max(500).optional(),
  bookedFor: z.enum(['self', 'other']).default('self'),
  recipientId: z.string().uuid().optional(),
  recipientName: z.string().trim().max(120).optional(),
  recipientRelation: z.string().trim().max(40).optional(),
  recipientPhone: z.string().trim().max(20).optional(),
}).refine((b) => b.isEmergency || b.startAt, { message: 'startAt is required unless isEmergency is true', path: ['startAt'] });

// POST /api/v1/bookings/quote
bookingRouter.post('/quote', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const b = CreateSchema.parse(req.body);
  res.json({
    data: await svc.quoteBooking({
      userId: req.user!.id,
      serviceId: b.serviceId,
      addressId: b.addressId,
      visitAddress: b.visitAddress,
      carerId: b.carerId,
      startAt: b.startAt,
      durationMin: b.durationMin,
      isEmergency: b.isEmergency,
    }),
  });
}));

// POST /api/v1/bookings
bookingRouter.post('/', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const b = CreateSchema.parse(req.body);
  const mode = b.mode ?? (b.carerId ? 'direct' : 'nearest');
  const booking = await svc.createBooking({
    customerUserId: req.user!.id,
    serviceId: b.serviceId,
    addressId: b.addressId,
    visitAddress: b.visitAddress,
    mode,
    carerId: b.carerId,
    startAt: b.startAt,
    durationMin: b.durationMin,
    isEmergency: b.isEmergency,
    paymentMode: b.paymentMode,
    notes: b.notes,
    bookedFor: b.bookedFor,
    recipientId: b.recipientId,
    recipientName: b.recipientName,
    recipientRelation: b.recipientRelation,
    recipientPhone: b.recipientPhone,
  });
  res.status(201).json({ data: booking });
}));

// GET /api/v1/bookings — strictly isolated to PATIENT (own bookings) or CARER (own jobs); ADMIN uses /admin/bookings
bookingRouter.get('/', requireAuth, requireRole('PATIENT', 'CARER'), asyncHandler(async (req, res) => {
  const q = z.object({
    status: z.enum(['requested', 'accepted', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'expired']).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }).parse(req.query);
  res.json({ data: await svc.listBookingsForUser(req.user!, q) });
}));

// GET /api/v1/bookings/:id
bookingRouter.get('/:id', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await svc.getBookingDetail(id, req.user!) });
}));

// GET /api/v1/bookings/:id/cancel-preview
bookingRouter.get('/:id/cancel-preview', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await svc.getCancelPreview(id, req.user!) });
}));

// POST /api/v1/bookings/:id/cancel
bookingRouter.post('/:id/cancel', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  res.json({ data: await svc.cancelBooking(id, req.user!, reason) });
}));

// POST /api/v1/bookings/:id/reschedule
bookingRouter.post('/:id/reschedule', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    startAt: z.coerce.date(),
    durationMin: z.coerce.number().int().min(30).max(720).optional(),
  }).parse(req.body);
  res.json({ data: await svc.rescheduleBooking(id, req.user!.id, b.startAt, b.durationMin) });
}));

// Carer visit lifecycle & live route tracking
bookingRouter.post('/:id/on-the-way', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }).parse(req.body ?? {});
  res.json({ data: await svc.markOnTheWay(id, req.user!.id, b) });
}));

bookingRouter.post('/:id/location', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    heading: z.number().min(0).max(360).nullable().optional(),
    speedKmh: z.number().min(0).max(200).nullable().optional(),
  }).parse(req.body ?? {});
  res.json({ data: await tracking.updateBookingCarerLocation(id, req.user!.id, b) });
}));

bookingRouter.get('/:id/route', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await tracking.getBookingRoute(id, req.user!) });
}));

// REST fallback for live tracking (403 unless status === 'on_the_way' and caller is allowed)
bookingRouter.get('/:id/tracking', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const lang = typeof req.query.lang === 'string' ? req.query.lang : undefined;
  res.json({ data: await liveTracking.getBookingTrackingSnapshot(id, req.user!, req.ip, lang) });
}));

// Explicit reroute for Carer Navigation Mode (rate-limited to 1 per 30 s per booking)
bookingRouter.post('/:id/tracking/reroute', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    lang: z.string().trim().max(10).optional(),
  }).parse(req.body ?? {});
  res.json({ data: await liveTracking.rerouteBookingTracking(id, req.user!.id, b) });
}));

bookingRouter.post('/:id/check-in', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    otp: z.string().regex(/^\d{4}$/).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }).parse(req.body ?? {});
  res.json({ data: await svc.checkInBooking(id, req.user!.id, b) });
}));

const completeHandler = asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { note } = z.object({ note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  res.json({ data: await svc.completeBooking(id, req.user!.id, note) });
});
bookingRouter.post('/:id/complete', requireAuth, requireRole('CARER'), completeHandler);
bookingRouter.post('/:id/check-out', requireAuth, requireRole('CARER'), completeHandler);

bookingRouter.post('/:id/review', requireAuth, requireRole('PATIENT'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({
    rating: z.coerce.number().int().min(1).max(5),
    tags: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
    comment: z.string().trim().max(600).optional(),
  }).parse(req.body ?? {});
  res.status(201).json({ data: await svc.submitBookingReview(id, req.user!.id, b) });
}));

// Carer offers
offerRouter.get('/', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  res.json({ data: await svc.listPendingOffersForCarer(req.user!.id) });
}));

offerRouter.get('/recent', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  res.json({ data: await svc.listRecentOffersForCarer(req.user!.id) });
}));

offerRouter.post('/:id/accept', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ data: await svc.acceptOffer(id, req.user!.id) });
}));

offerRouter.post('/:id/reject', requireAuth, requireRole('CARER'), asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().max(200).optional() }).parse(req.body ?? {});
  res.json({ data: await svc.rejectOffer(id, req.user!.id, reason) });
}));
