import type http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { AuthUser, verifyAccessToken } from '../common/auth';
import { logger } from '../common/logger';

export type ClientMessageHandler = (
  user: AuthUser,
  msg: any,
  reply: (payload: Record<string, unknown>) => void,
) => void | Promise<void>;

let clientMessageHandler: ClientMessageHandler | null = null;
/** Lets feature modules (e.g. chat) handle JSON messages sent by browsers over the socket. */
export function registerClientMessageHandler(fn: ClientMessageHandler) {
  clientMessageHandler = fn;
}

export interface RealtimeEvent {
  type: 'booking.updated' | 'offer.updated' | 'kyc.updated' | 'connected'
    | 'chat.message' | 'chat.typing' | 'chat.read' | 'chat.error'
    | 'tracking.location';
  message?: unknown;
  clientId?: string;
  by?: string;
  bookingId?: string;
  offerId?: string;
  carerId?: string;
  docId?: string;
  status?: string;
  note?: string;
  location?: { lat: number; lng: number; heading?: number | null; speedKmh?: number | null; updatedAt: string };
  at?: string;
}

interface AuthedSocket extends WebSocket {
  user?: AuthUser;
  isAlive?: boolean;
}

// Active sockets indexed by internal numeric user ID (supports multiple open tabs/devices per user).
const socketsByUser = new Map<number, Set<AuthedSocket>>();
const adminSockets = new Set<AuthedSocket>();

export function getRealtimeStats() {
  let totalConnections = 0;
  for (const set of socketsByUser.values()) totalConnections += set.size;
  return {
    connectedUsers: socketsByUser.size,
    totalConnections,
    connectedAdmins: adminSockets.size,
  };
}

function registerSocket(ws: AuthedSocket, user: AuthUser) {
  ws.user = user;
  ws.isAlive = true;
  let set = socketsByUser.get(user.id);
  if (!set) {
    set = new Set();
    socketsByUser.set(user.id, set);
  }
  set.add(ws);
  if (user.roles.includes('ADMIN') || user.roles.includes('SUPPORT')) {
    adminSockets.add(ws);
  }
}

function unregisterSocket(ws: AuthedSocket) {
  const uid = ws.user?.id;
  if (uid !== undefined) {
    const set = socketsByUser.get(uid);
    if (set) {
      set.delete(ws);
      if (set.size === 0) socketsByUser.delete(uid);
    }
  }
  adminSockets.delete(ws);
}

function safeSend(ws: AuthedSocket, payload: string) {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(payload);
    } catch {
      // Ignore send errors on closing sockets; close handler cleans up.
    }
  }
}

/**
 * Push a minimal, privacy-safe event signal to specific users (and connected admins).
 * Clients respond by fetching fresh authorized data via REST — no PII is ever pushed over WS.
 */
export function emitToUsers(userIds: Array<number | null | undefined>, event: RealtimeEvent, includeAdmins = true) {
  const payload = JSON.stringify({ ...event, at: event.at ?? new Date().toISOString() });
  const sent = new Set<AuthedSocket>();

  for (const rawId of userIds) {
    if (rawId === null || rawId === undefined) continue;
    const set = socketsByUser.get(Number(rawId));
    if (!set) continue;
    for (const ws of set) {
      if (!sent.has(ws)) {
        sent.add(ws);
        safeSend(ws, payload);
      }
    }
  }

  if (includeAdmins) {
    for (const ws of adminSockets) {
      if (!sent.has(ws)) {
        sent.add(ws);
        safeSend(ws, payload);
      }
    }
  }
}

export function attachWebSocketServer(server: http.Server): () => void {
  const wss = new WebSocketServer({ noServer: true });

  const onUpgrade = (req: http.IncomingMessage, socket: any, head: Buffer) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      // Let Socket.io handle its own /socket.io upgrade path without interference.
      if (url.pathname.startsWith('/socket.io')) return;
      if (url.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const token =
        url.searchParams.get('token') ||
        (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);

      const user = token ? verifyAccessToken(token) : null;
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        const authed = ws as AuthedSocket;
        registerSocket(authed, user);
        authed.on('pong', () => { authed.isAlive = true; });
        authed.on('close', () => unregisterSocket(authed));
        authed.on('error', () => unregisterSocket(authed));
        // Optional client ping JSON for browser keep-alive
        authed.on('message', (data) => {
          const raw = String(data);
          if (raw === 'ping') {
            safeSend(authed, JSON.stringify({ type: 'pong', at: new Date().toISOString() }));
            return;
          }
          if (!clientMessageHandler || raw.length > 4000 || !authed.user) return;
          let parsed: any;
          try { parsed = JSON.parse(raw); } catch { return; }
          const reply = (payload: Record<string, unknown>) => safeSend(authed, JSON.stringify({ ...payload, at: new Date().toISOString() }));
          Promise.resolve(clientMessageHandler(authed.user, parsed, reply)).catch((err) => {
            logger.warn({ err }, 'WS client message handler failed');
          });
        });
        safeSend(authed, JSON.stringify({ type: 'connected', at: new Date().toISOString() }));
      });
    } catch (err) {
      logger.warn({ err }, 'WebSocket upgrade error');
      try { socket.destroy(); } catch {}
    }
  };

  server.on('upgrade', onUpgrade);

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients as Set<AuthedSocket>) {
      if (ws.isAlive === false) {
        unregisterSocket(ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, 25_000);
  heartbeat.unref();

  return () => {
    clearInterval(heartbeat);
    server.off('upgrade', onUpgrade);
    for (const ws of wss.clients as Set<AuthedSocket>) {
      unregisterSocket(ws);
      try { ws.close(); } catch {}
    }
    wss.close();
  };
}
