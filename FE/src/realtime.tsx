import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { refreshAccessToken, tokens } from './api';
import { useAuth } from './auth';

export interface RealtimeEvent {
  type: 'booking.updated' | 'offer.updated' | 'kyc.updated' | 'connected' | 'pong'
    | 'chat.message' | 'chat.typing' | 'chat.read' | 'chat.error'
    | 'tracking.location';
  message?: any;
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

type Listener = (ev: RealtimeEvent) => void;

interface RealtimeCtx {
  connected: boolean;
  send: (payload: Record<string, unknown>) => boolean;
  subscribe: (fn: Listener) => () => void;
}

const Ctx = createContext<RealtimeCtx>({ connected: false, send: () => false, subscribe: () => () => {} });

function buildWsUrl(token: string): string {
  const apiUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (apiUrl) {
    const base = apiUrl.replace(/^http/, 'ws').replace(/\/$/, '');
    return `${base}/ws?token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const listenersRef = useRef(new Set<Listener>());
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!user) {
      setConnected(false);
      return;
    }

    let closedByCleanup = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    };

    const connect = async (tryTokenRefresh = false) => {
      if (closedByCleanup) return;
      clearTimers();
      if (tryTokenRefresh) await refreshAccessToken().catch(() => false);
      const token = tokens.access;
      if (!token) { setConnected(false); return; }

      try {
        ws = new WebSocket(buildWsUrl(token));
        wsRef.current = ws;
      } catch {
        scheduleReconnect(false);
        return;
      }

      const openedAt = Date.now();
      ws.onopen = () => {
        if (closedByCleanup) { ws?.close(); return; }
        attempt = 0;
        setConnected(true);
        pingTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            try { ws.send('ping'); } catch {}
          }
        }, 25_000);
      };

      ws.onmessage = (msg) => {
        try {
          const ev = JSON.parse(String(msg.data)) as RealtimeEvent;
          if (ev.type === 'pong') return;
          for (const fn of listenersRef.current) fn(ev);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        clearTimers();
        setConnected(false);
        if (closedByCleanup) return;
        // If rejected immediately before opening, refresh JWT in case the 15-min token expired.
        const rejectedFast = Date.now() - openedAt < 1500;
        scheduleReconnect(rejectedFast);
      };

      ws.onerror = () => {
        try { ws?.close(); } catch {}
      };
    };

    const scheduleReconnect = (refreshFirst: boolean) => {
      if (closedByCleanup) return;
      const delay = Math.min(1000 * Math.pow(2, attempt), 8000);
      attempt += 1;
      reconnectTimer = setTimeout(() => { connect(refreshFirst); }, delay);
    };

    const onWake = () => {
      if (document.visibilityState === 'hidden') return;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        attempt = 0;
        connect(false);
      }
    };

    connect(false);
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);

    return () => {
      closedByCleanup = true;
      clearTimers();
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
      try { ws?.close(); } catch {}
      wsRef.current = null;
      setConnected(false);
    };
  }, [user?.id]);

  const subscribe = (fn: Listener) => {
    listenersRef.current.add(fn);
    return () => { listenersRef.current.delete(fn); };
  };

  const send = (payload: Record<string, unknown>) => {
    const w = wsRef.current;
    if (!w || w.readyState !== WebSocket.OPEN) return false;
    try { w.send(JSON.stringify(payload)); return true; } catch { return false; }
  };

  return <Ctx.Provider value={{ connected, send, subscribe }}>{children}</Ctx.Provider>;
}

export function useRealtimeStatus(): boolean {
  return useContext(Ctx).connected;
}

export function useRealtimeSend() {
  return useContext(Ctx).send;
}

export function useRealtimeEvent(handler: Listener) {
  const { subscribe } = useContext(Ctx);
  const ref = useRef(handler);
  ref.current = handler;

  useEffect(() => subscribe((ev) => ref.current(ev)), [subscribe]);
}
