import { randomUUID } from 'crypto';
import { exec, one, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import type { AuthUser } from '../../common/auth';
import { emitToUsers } from '../../realtime/hub';

/** Chat is open only while the visit is live (carer accepted → visit completed/cancelled). */
export const CHAT_OPEN_STATUSES = ['accepted', 'on_the_way', 'in_progress'];
const MAX_LEN = 1000;

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: 'PATIENT' | 'CARER' | 'SYSTEM';
  senderId: string | null;
  body: string;
  createdAt: string;
  readAt: string | null;
}

interface ChatCtx {
  id: number;
  uuid: string;
  status: string;
  customerId: number;
  carerId: number | null;
  peerRole: 'PATIENT' | 'CARER' | null;
  myRole: 'PATIENT' | 'CARER' | 'ADMIN';
  open: boolean;
}

function mapRow(r: any, bookingUuid: string): ChatMessage {
  return {
    id: r.uuid,
    bookingId: bookingUuid,
    senderRole: r.sender_role,
    senderId: r.sender_uuid ?? null,
    body: r.body,
    createdAt: new Date(r.created_at).toISOString(),
    readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
  };
}

async function getCtx(bookingUuid: string, user: AuthUser): Promise<ChatCtx> {
  const b = await one<any>('SELECT id, uuid, status, customer_user_id, carer_id FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const isAdmin = user.roles.includes('ADMIN') || user.roles.includes('SUPPORT');
  const isCustomer = Number(b.customer_user_id) === user.id;
  const isCarer = b.carer_id !== null && Number(b.carer_id) === user.id;
  if (!isAdmin && !isCustomer && !isCarer) throw new ApiError(403, 'FORBIDDEN', 'You are not part of this booking');
  const myRole = isCustomer ? 'PATIENT' : isCarer ? 'CARER' : 'ADMIN';
  return {
    id: Number(b.id),
    uuid: b.uuid,
    status: b.status,
    customerId: Number(b.customer_user_id),
    carerId: b.carer_id === null ? null : Number(b.carer_id),
    myRole,
    peerRole: myRole === 'PATIENT' ? 'CARER' : myRole === 'CARER' ? 'PATIENT' : null,
    open: CHAT_OPEN_STATUSES.includes(b.status) && b.carer_id !== null,
  };
}

function participants(ctx: ChatCtx): number[] {
  return [ctx.customerId, ctx.carerId].filter((x): x is number => x !== null);
}

export async function listMessages(bookingUuid: string, user: AuthUser, afterId?: string) {
  const ctx = await getCtx(bookingUuid, user);
  const rows = await query<any>(
    `SELECT m.uuid, m.sender_role, m.body, m.created_at, m.read_at, su.uuid AS sender_uuid
     FROM booking_messages m LEFT JOIN users su ON su.id = m.sender_user_id
     WHERE m.booking_id = :bid
     ORDER BY m.id ASC LIMIT 500`,
    { bid: ctx.id },
  );
  const messages = rows.map((r) => mapRow(r, ctx.uuid));
  const idx = afterId ? messages.findIndex((m) => m.id === afterId) : -1;
  const unread = rows.filter((r) => !r.read_at && ctx.peerRole && r.sender_role === ctx.peerRole).length;
  return {
    open: ctx.open,
    canSend: ctx.open && ctx.myRole !== 'ADMIN',
    status: ctx.status,
    myRole: ctx.myRole,
    unread,
    messages: idx >= 0 ? messages.slice(idx + 1) : messages,
  };
}

// Light in-memory flood guard: max 12 messages per 10 seconds per user.
const recentSends = new Map<number, number[]>();
function assertRate(userId: number) {
  const now = Date.now();
  const arr = (recentSends.get(userId) ?? []).filter((t) => now - t < 10_000);
  if (arr.length >= 12) throw new ApiError(429, 'CHAT_RATE_LIMITED', 'You are sending messages too fast. Please slow down');
  arr.push(now);
  recentSends.set(userId, arr);
}

export async function sendMessage(bookingUuid: string, user: AuthUser, rawText: string, clientId?: string) {
  const text = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw new ApiError(400, 'EMPTY_MESSAGE', 'Type a message first');
  if (text.length > MAX_LEN) throw new ApiError(400, 'MESSAGE_TOO_LONG', `Messages can be at most ${MAX_LEN} characters`);

  const ctx = await getCtx(bookingUuid, user);
  if (ctx.myRole === 'ADMIN') throw new ApiError(403, 'CHAT_READ_ONLY', 'Admins can view conversations but not send messages');
  if (!ctx.open) throw new ApiError(409, 'CHAT_CLOSED', 'Chat opens when a caregiver accepts and closes when the visit ends');
  assertRate(user.id);

  const uuid = randomUUID();
  await exec(
    'INSERT INTO booking_messages (uuid, booking_id, sender_user_id, sender_role, body) VALUES (:uuid, :bid, :uid, :role, :body)',
    { uuid, bid: ctx.id, uid: user.id, role: ctx.myRole, body: text },
  );
  const row = await one<any>(
    `SELECT m.uuid, m.sender_role, m.body, m.created_at, m.read_at, su.uuid AS sender_uuid
     FROM booking_messages m LEFT JOIN users su ON su.id = m.sender_user_id WHERE m.uuid = :u`,
    { u: uuid },
  );
  const message = mapRow(row, ctx.uuid);
  emitToUsers(participants(ctx), { type: 'chat.message', bookingId: ctx.uuid, message, clientId }, false);
  return message;
}

/** Posts an automatic notice (e.g. "chat is now open") into the conversation. */
export async function postSystemMessage(bookingId: number, bookingUuid: string, text: string) {
  const b = await one<any>('SELECT customer_user_id, carer_id FROM bookings WHERE id = :id', { id: bookingId });
  if (!b) return;
  const uuid = randomUUID();
  await exec(
    "INSERT INTO booking_messages (uuid, booking_id, sender_user_id, sender_role, body) VALUES (:uuid, :bid, NULL, 'SYSTEM', :body)",
    { uuid, bid: bookingId, body: text },
  );
  const row = await one<any>(
    'SELECT uuid, sender_role, body, created_at, read_at, NULL AS sender_uuid FROM booking_messages WHERE uuid = :u',
    { u: uuid },
  );
  const ids = [Number(b.customer_user_id), b.carer_id === null ? null : Number(b.carer_id)].filter((x): x is number => x !== null);
  emitToUsers(ids, { type: 'chat.message', bookingId: bookingUuid, message: mapRow(row, bookingUuid) }, false);
}

export async function markRead(bookingUuid: string, user: AuthUser) {
  const ctx = await getCtx(bookingUuid, user);
  if (!ctx.peerRole) return { updated: 0 };
  const r = await exec(
    'UPDATE booking_messages SET read_at = UTC_TIMESTAMP(3) WHERE booking_id = :bid AND sender_role = :peer AND read_at IS NULL',
    { bid: ctx.id, peer: ctx.peerRole },
  );
  if (r.affectedRows > 0) {
    emitToUsers(participants(ctx), { type: 'chat.read', bookingId: ctx.uuid, by: ctx.myRole }, false);
  }
  return { updated: r.affectedRows };
}

export async function notifyTyping(bookingUuid: string, user: AuthUser) {
  const ctx = await getCtx(bookingUuid, user);
  if (!ctx.open || ctx.myRole === 'ADMIN') return;
  const peer = ctx.myRole === 'PATIENT' ? ctx.carerId : ctx.customerId;
  if (peer !== null) emitToUsers([peer], { type: 'chat.typing', bookingId: ctx.uuid, by: ctx.myRole }, false);
}
