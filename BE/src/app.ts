import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './config/env';
import { logger } from './common/logger';
import { ApiError, asyncHandler, errorHandler } from './common/errors';
import { authRouter } from './modules/auth/routes';
import { meRouter } from './modules/me/routes';
import { catalogRouter } from './modules/catalog/routes';
import { addressRouter } from './modules/addresses/routes';
import { searchRouter } from './modules/search/routes';
import { carerRouter } from './modules/carer/routes';
import { bookingRouter, offerRouter } from './modules/bookings/routes';
import { adminRouter } from './modules/admin/routes';
import { chatRouter } from './modules/chat/routes';
import { locationRouter } from './modules/location/routes';
import { publicRouter } from './modules/public/routes';
import { renderCaregiverOgHtml } from './modules/public/service';
import { pool } from './db/pool';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Nginx / load balancer
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS.split(',').map((s) => s.trim()), credentials: false }));
  app.use(express.json({ limit: '100kb' }));
  app.use(pinoHttp({ logger, autoLogging: env.NODE_ENV !== 'test' }));

  app.get('/health', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ok' }); }
    catch { res.status(503).json({ status: 'db_down' }); }
  });

  const limiter = (windowMs: number, limit: number) =>
    rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false,
      skip: () => env.NODE_ENV === 'test',
      handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down' } }) });

  const v1 = express.Router();
  v1.use('/auth', limiter(60_000, 20), authRouter);
  v1.use('/me', meRouter);
  v1.use('/', catalogRouter);
  v1.use('/addresses', addressRouter);
  v1.use('/carers', searchRouter);
  v1.use('/carer', carerRouter);
  v1.use('/bookings', bookingRouter);
  v1.use('/offers', offerRouter);
  v1.use('/admin', adminRouter);
  v1.use('/chat', chatRouter);
  v1.use('/location', locationRouter);
  v1.use('/public', limiter(60_000, 60), publicRouter);
  app.use('/api/v1', v1);

  // Server-rendered Open Graph / Twitter Card HTML for /c/:slug (so WhatsApp, social crawlers & link previews see meta tags)
  app.get('/c/:slug', limiter(60_000, 60), asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '');
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = req.get('host') || 'localhost:4000';
    const origin = `${proto}://${host}`;
    const out = await renderCaregiverOgHtml(slug, origin);
    res.status(out.status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(out.html);
  }));

  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler(logger));
  return app;
}
