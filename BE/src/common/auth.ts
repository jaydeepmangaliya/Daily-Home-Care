import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { ApiError } from './errors';

export type Role = 'PATIENT' | 'FAMILY' | 'CARER' | 'ADMIN' | 'SUPPORT' | 'AGENCY' | 'PARTNER';
export interface AuthUser { id: number; uuid: string; roles: Role[] }

declare global { namespace Express { interface Request { user?: AuthUser } } }

export const ACCESS_TTL_SECONDS = 15 * 60;

export function signAccessToken(u: AuthUser): string {
  return jwt.sign({ sub: u.uuid, uid: u.id, roles: u.roles }, env.JWT_SECRET, {
    expiresIn: ACCESS_TTL_SECONDS, issuer: 'dailyhomecare', algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string): AuthUser | null {
  try {
    const p = jwt.verify(token, env.JWT_SECRET, { issuer: 'dailyhomecare', algorithms: ['HS256'] }) as any;
    return { id: Number(p.uid), uuid: String(p.sub), roles: p.roles };
  } catch {
    return null;
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(new ApiError(401, 'UNAUTHENTICATED', 'Login required'));
  const user = verifyAccessToken(h.slice(7));
  if (!user) return next(new ApiError(401, 'TOKEN_INVALID', 'Session expired. Please login again'));
  req.user = user;
  next();
}

export const requireRole = (...allowed: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Login required'));
  if (!req.user.roles.some((r) => allowed.includes(r))) return next(new ApiError(403, 'FORBIDDEN_ROLE', 'You do not have access to this'));
  next();
};
