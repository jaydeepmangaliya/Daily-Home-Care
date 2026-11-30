import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../common/errors';
import { requireAuth } from '../../common/auth';
import { one } from '../../db/pool';
import * as svc from './service';
import { issueTokens, revokeRefreshToken, rotateRefreshToken } from './tokens';

export const authRouter = Router();

const phone = z.string().min(10).max(20);

authRouter.post('/otp/send', asyncHandler(async (req, res) => {
  const { phone: p } = z.object({ phone }).parse(req.body);
  res.json({ data: await svc.sendOtp(p) });
}));

authRouter.post('/otp/verify', asyncHandler(async (req, res) => {
  const b = z.object({ phone, otp: z.string().regex(/^\d{6}$/), requestId: z.string().uuid(), deviceId: z.string().max(100).optional() }).parse(req.body);
  res.json({ data: await svc.verifyOtp(b.phone, b.otp, b.requestId, b.deviceId) });
}));

authRouter.post('/role', requireAuth, asyncHandler(async (req, res) => {
  const { role } = z.object({ role: z.enum(['PATIENT', 'CARER']) }).parse(req.body);
  await svc.addSelfRole(req.user!.id, role);
  const user = await one('SELECT id, uuid FROM users WHERE id = :id', { id: req.user!.id });
  const tokens = await issueTokens(user as any); // new token pair carries the new role
  res.json({ data: tokens });
}));

authRouter.post('/refresh', asyncHandler(async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20) }).parse(req.body);
  res.json({ data: await rotateRefreshToken(refreshToken) });
}));

authRouter.post('/logout', asyncHandler(async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20) }).parse(req.body);
  await revokeRefreshToken(refreshToken);
  res.json({ data: { ok: true } });
}));

// Email + password is an extra login method. It is added AFTER the phone is verified by OTP,
// so no account ever exists with an unverified phone number.
authRouter.post('/password/set', requireAuth, asyncHandler(async (req, res) => {
  const b = z.object({ email: z.string().email().max(255), password: z.string().min(8).max(72) }).parse(req.body);
  await svc.setPassword(req.user!.id, b.email, b.password);
  res.json({ data: { ok: true } });
}));

authRouter.post('/email/login', asyncHandler(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string().min(1).max(72), deviceId: z.string().max(100).optional() }).parse(req.body);
  res.json({ data: await svc.emailLogin(b.email, b.password, b.deviceId) });
}));
