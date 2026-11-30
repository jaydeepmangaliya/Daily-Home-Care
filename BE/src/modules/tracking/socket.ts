import type http from 'http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import { AuthUser, verifyAccessToken } from '../../common/auth';
import { ApiError } from '../../common/errors';
import { env } from '../../config/env';
import { logger } from '../../common/logger';
import { exec, one } from '../../db/pool';
import { emitToUsers } from '../../realtime/hub';
import {
  authorizeTrackingJoin,
  ingestCarerLocation,
  registerTrackingRoomEmitter,
} from './service';

const CarerLocSchema = z.object({
  bookingId: z.string().uuid(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).nullable().optional(),
  speed: z.number().min(0).max(300).nullable().optional(),
  accuracy: z.number().min(0),
  ts: z.union([z.number(), z.string()]),
  isMocked: z.boolean().optional(),
  lang: z.string().trim().max(10).optional(),
});

function extractToken(socket: Socket): string | null {
  const authTok = socket.handshake.auth?.token;
  if (typeof authTok === 'string' && authTok.trim()) return authTok.trim();
  const qTok = socket.handshake.query?.token;
  if (typeof qTok === 'string' && qTok.trim()) return qTok.trim();
  const hdr = socket.handshake.headers.authorization;
  if (typeof hdr === 'string' && hdr.startsWith('Bearer ')) return hdr.slice(7).trim();
  return null;
}

export function attachTrackingSocketServer(server: http.Server): () => void {
  const io = new SocketIOServer(server, {
    path: '/socket.io',
    destroyUpgrade: false,
    cors: {
      origin: env.CORS_ORIGINS.split(',').map((s) => s.trim()),
      credentials: false,
    },
  });

  // Register emitter so booking lifecycle transitions (check-in / cancel) can notify rooms immediately
  registerTrackingRoomEmitter((bookingUuid, event, payload) => {
    io.to(`booking:${bookingUuid}`).emit(event, payload);
  });

  // JWT authentication middleware on every Socket.io handshake
  io.use((socket, next) => {
    const token = extractToken(socket);
    const user = token ? verifyAccessToken(token) : null;
    if (!user) return next(new Error('UNAUTHENTICATED'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;
    const ip = socket.handshake.address;

    // Join booking:{bookingId} — authorization checked on EVERY join
    socket.on('booking:join', async (raw: any, ack?: (res: any) => void) => {
      try {
        const bookingId = z.string().uuid().parse(raw?.bookingId ?? raw);
        await authorizeTrackingJoin(bookingId, user, ip);
        const room = `booking:${bookingId}`;
        await socket.join(room);
        ack?.({ ok: true, room });
      } catch (e: any) {
        const err = e instanceof ApiError ? e : new ApiError(400, 'BAD_REQUEST', e?.message || 'Invalid join request');
        ack?.({ ok: false, status: err.status, code: err.code, message: err.message });
      }
    });

    socket.on('booking:leave', async (raw: any, ack?: (res: any) => void) => {
      const bookingId = typeof raw === 'string' ? raw : raw?.bookingId;
      if (typeof bookingId === 'string') {
        await socket.leave(`booking:${bookingId}`);
      }
      ack?.({ ok: true });
    });

    // Carer emits live GPS point -> validated, logged, fraud-checked, broadcast to room
    socket.on('carer:location', async (raw: any, ack?: (res: any) => void) => {
      try {
        const parsed = CarerLocSchema.parse(raw);
        const result = await ingestCarerLocation(user.id, parsed);
        const room = `booking:${result.bookingId}`;

        io.to(room).emit('booking:location', result.broadcastPayload);

        // Also mirror minimal location tick to legacy /ws hub for any listeners
        emitToUsers([result.customerUserId, user.id], {
          type: 'tracking.location',
          bookingId: result.bookingId,
          status: 'on_the_way',
          location: {
            lat: result.broadcastPayload.carer.lat,
            lng: result.broadcastPayload.carer.lng,
            heading: result.broadcastPayload.carer.heading,
            speedKmh: result.broadcastPayload.carer.speed,
            updatedAt: result.broadcastPayload.carer.updatedAt,
          },
        });

        if (result.arrivingTriggered) {
          io.to(room).emit('booking:arriving', {
            bookingId: result.bookingId,
            message: 'Caregiver is arriving (within 150 m)',
            at: new Date().toISOString(),
          });
        }

        ack?.({
          ok: true,
          etaMinutes: result.broadcastPayload.etaMinutes,
          distanceKm: result.broadcastPayload.distanceKm,
          arrivingTriggered: result.arrivingTriggered,
        });
      } catch (e: any) {
        const err = e instanceof ApiError ? e : new ApiError(400, 'INVALID_PAYLOAD', e?.message || 'Invalid location payload');
        ack?.({ ok: false, status: err.status, code: err.code, message: err.message });
      }
    });

    // Carer pauses/stops location sharing manually or due to hidden tab / GPS loss -> warn patient
    socket.on('carer:tracking_paused', async (raw: any, ack?: (res: any) => void) => {
      try {
        const { bookingId, reason } = z.object({
          bookingId: z.string().uuid(),
          reason: z.string().trim().max(120).optional(),
        }).parse(raw ?? {});
        const b = await one<any>(
          'SELECT id, uuid, status, carer_id FROM bookings WHERE uuid = :u AND carer_id = :cid',
          { u: bookingId, cid: user.id },
        );
        if (!b || b.status !== 'on_the_way') {
          throw new ApiError(403, 'FORBIDDEN', 'Only the assigned caregiver on the way can pause tracking');
        }
        // Only record explicit manual pauses in booking_status_history (never noisy tab_hidden / gps_lost events),
        // and avoid consecutive duplicate pause rows.
        if (reason === 'carer_stopped') {
          const noteText = 'Caregiver paused location sharing';
          const last = await one<any>(
            'SELECT note FROM booking_status_history WHERE booking_id = :bid ORDER BY id DESC LIMIT 1',
            { bid: b.id },
          );
          if (last?.note !== noteText) {
            await exec(
              `INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_user_id, actor_role, note)
               VALUES (:bid, 'on_the_way', 'on_the_way', :cid, 'CARER', :note)`,
              { bid: b.id, cid: user.id, note: noteText },
            ).catch(() => {});
          }
        }

        io.to(`booking:${bookingId}`).emit('booking:tracking_paused', {
          bookingId,
          reason: reason || 'Caregiver paused location sharing',
          at: new Date().toISOString(),
        });
        ack?.({ ok: true });
      } catch (e: any) {
        const err = e instanceof ApiError ? e : new ApiError(400, 'BAD_REQUEST', e?.message || 'Invalid request');
        ack?.({ ok: false, status: err.status, code: err.code, message: err.message });
      }
    });
  });

  logger.debug('Socket.io live tracking gateway attached on /socket.io');

  return () => {
    io.close();
  };
}
