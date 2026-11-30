import { Router } from 'express';
import { z } from 'zod';
import { ApiError, asyncHandler } from '../../common/errors';
import { requireAuth } from '../../common/auth';
import { registerClientMessageHandler } from '../../realtime/hub';
import * as svc from './service';

export const chatRouter = Router();
chatRouter.use(requireAuth);

// GET /api/v1/chat/:bookingId/messages
chatRouter.get('/:bookingId/messages', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.bookingId);
  res.json({ data: await svc.listMessages(id, req.user!) });
}));

// POST /api/v1/chat/:bookingId/messages  (REST fallback when the socket is down)
chatRouter.post('/:bookingId/messages', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.bookingId);
  const b = z.object({ text: z.string().max(2000), clientId: z.string().max(64).optional() }).parse(req.body);
  res.status(201).json({ data: await svc.sendMessage(id, req.user!, b.text, b.clientId) });
}));

// POST /api/v1/chat/:bookingId/read
chatRouter.post('/:bookingId/read', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.bookingId);
  res.json({ data: await svc.markRead(id, req.user!) });
}));

// Browser → server messages over the WebSocket: chat.send / chat.typing / chat.read
registerClientMessageHandler(async (user, msg, reply) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('chat.')) return;
  const bookingId = z.string().uuid().safeParse(msg.bookingId);
  if (!bookingId.success) return;
  try {
    if (msg.type === 'chat.send') {
      await svc.sendMessage(bookingId.data, user, String(msg.text ?? ''), typeof msg.clientId === 'string' ? msg.clientId.slice(0, 64) : undefined);
    } else if (msg.type === 'chat.typing') {
      await svc.notifyTyping(bookingId.data, user);
    } else if (msg.type === 'chat.read') {
      await svc.markRead(bookingId.data, user);
    }
  } catch (e: any) {
    if (msg.type === 'chat.send') {
      const apiErr = e instanceof ApiError ? e : null;
      reply({
        type: 'chat.error',
        bookingId: bookingId.data,
        clientId: msg.clientId,
        note: apiErr ? apiErr.message : 'Message could not be sent',
        status: apiErr?.code,
      });
    }
  }
});
