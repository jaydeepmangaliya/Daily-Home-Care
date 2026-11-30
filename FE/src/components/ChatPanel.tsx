import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, Check, CheckCheck, Lock, MessageCircle, Minus, RefreshCw, Send, ShieldCheck, X,
} from 'lucide-react';
import { api } from '../api';
import { useRealtimeEvent, useRealtimeSend, useRealtimeStatus } from '../realtime';

interface Msg {
  id: string;
  senderRole: 'PATIENT' | 'CARER' | 'SYSTEM';
  body: string;
  createdAt: string;
  readAt: string | null;
  clientId?: string;
  pending?: boolean;
  failed?: boolean;
}

const MAX_LEN = 1000;

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/**
 * Floating bottom-right live visit chat widget (Intercom / WhatsApp launcher style).
 * Opens when clicked, tracks unread messages with a preview bubble while minimized,
 * and runs over the shared WebSocket with REST fallback.
 */
export function ChatPanel({ bookingId, bookingStatus, peerName }: { bookingId: string; bookingStatus: string; peerName: string }) {
  const wsConnected = useRealtimeStatus();
  const sendWs = useRealtimeSend();
  const [open, setOpen] = useState(false);
  const [bubbleVisible, setBubbleVisible] = useState(true);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [myRole, setMyRole] = useState<'PATIENT' | 'CARER' | 'ADMIN'>('PATIENT');
  const [canSend, setCanSend] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [peerTyping, setPeerTyping] = useState(false);
  const [error, setError] = useState('');
  const [unseen, setUnseen] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const myRoleRef = useRef(myRole);
  myRoleRef.current = myRole;
  const openRef = useRef(open);
  openRef.current = open;

  const peerRole = myRole === 'PATIENT' ? 'CARER' : myRole === 'CARER' ? 'PATIENT' : null;

  const markRead = useCallback(() => {
    if (!openRef.current || document.visibilityState !== 'visible' || myRoleRef.current === 'ADMIN') return;
    setUnseen(0);
    if (!sendWs({ type: 'chat.read', bookingId })) {
      api(`/chat/${bookingId}/read`, { method: 'POST' }).catch(() => {});
    }
  }, [bookingId, sendWs]);

  const load = useCallback(async () => {
    try {
      const { data } = await api(`/chat/${bookingId}/messages`);
      setMyRole(data.myRole);
      myRoleRef.current = data.myRole;
      setCanSend(data.canSend);
      setMessages((prev) => {
        const pendings = prev.filter((m) => m.pending || m.failed);
        return [...data.messages, ...pendings];
      });
      setLoaded(true);
      if (data.unread > 0) {
        if (openRef.current && document.visibilityState === 'visible') markRead();
        else setUnseen(data.unread);
      }
    } catch (e: any) {
      setError(e.message);
      setLoaded(true);
    }
  }, [bookingId, markRead]);

  // (Re)load history on mount, when visit status changes, and after socket reconnects.
  useEffect(() => { load(); }, [load, bookingStatus, wsConnected]);

  // Mark messages read & scroll to bottom whenever the floating drawer opens.
  useEffect(() => {
    if (!open) return;
    setUnseen(0);
    markRead();
    stickRef.current = true;
    const t = setTimeout(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 30);
    return () => clearTimeout(t);
  }, [open, markRead]);

  useRealtimeEvent((ev) => {
    if (ev.bookingId !== bookingId) return;
    if (ev.type === 'chat.message' && ev.message) {
      const m = ev.message as Msg;
      setMessages((prev) => {
        if (prev.some((x) => x.id === m.id)) return prev;
        const withoutPending = ev.clientId ? prev.filter((x) => x.clientId !== ev.clientId) : prev;
        return [...withoutPending, { ...m, clientId: ev.clientId }];
      });
      if (m.senderRole !== myRoleRef.current && m.senderRole !== 'SYSTEM') {
        setPeerTyping(false);
        if (openRef.current && document.visibilityState === 'visible') {
          markRead();
        } else {
          setUnseen((n) => n + 1);
          setBubbleVisible(true);
        }
      }
    } else if (ev.type === 'chat.typing') {
      setPeerTyping(true);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setPeerTyping(false), 3000);
    } else if (ev.type === 'chat.read') {
      if (ev.by && ev.by !== myRoleRef.current) {
        const now = new Date().toISOString();
        setMessages((prev) => prev.map((m) => (m.senderRole === myRoleRef.current && !m.readAt ? { ...m, readAt: now } : m)));
      }
    } else if (ev.type === 'chat.error' && ev.clientId) {
      setMessages((prev) => prev.map((m) => (m.clientId === ev.clientId ? { ...m, pending: false, failed: true } : m)));
      setError(ev.note || 'Message could not be sent');
    }
  });

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (openRef.current) markRead();
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load, markRead]);

  // Keep view pinned to newest message when open unless user scrolled up.
  useEffect(() => {
    const el = listRef.current;
    if (open && el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, peerTyping, open]);

  async function deliver(clientId: string, body: string) {
    const viaWs = sendWs({ type: 'chat.send', bookingId, text: body, clientId });
    if (viaWs) return;
    try {
      const { data } = await api(`/chat/${bookingId}/messages`, { method: 'POST', body: { text: body, clientId } });
      setMessages((prev) => {
        if (prev.some((x) => x.id === data.id)) return prev.filter((x) => x.clientId !== clientId);
        return prev.map((x) => (x.clientId === clientId ? { ...data, clientId } : x));
      });
    } catch (e: any) {
      setMessages((prev) => prev.map((m) => (m.clientId === clientId ? { ...m, pending: false, failed: true } : m)));
      setError(e.message);
    }
  }

  function submit() {
    const body = text.trim();
    if (!body || !canSend) return;
    setError('');
    const clientId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    stickRef.current = true;
    setMessages((prev) => [...prev, {
      id: clientId, clientId, senderRole: myRole as 'PATIENT' | 'CARER', body, createdAt: new Date().toISOString(), readAt: null, pending: true,
    }]);
    setText('');
    deliver(clientId, body);
  }

  function retry(m: Msg) {
    if (!m.clientId) return;
    setError('');
    setMessages((prev) => prev.map((x) => (x.clientId === m.clientId ? { ...x, failed: false, pending: true } : x)));
    deliver(m.clientId, m.body);
  }

  function onType(v: string) {
    setText(v.slice(0, MAX_LEN));
    const now = Date.now();
    if (v && now - lastTypingSent.current > 2000) {
      lastTypingSent.current = now;
      sendWs({ type: 'chat.typing', bookingId });
    }
  }

  const grouped = useMemo(() => {
    const out: { day: string; items: Msg[] }[] = [];
    for (const m of messages) {
      const day = dayLabel(m.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(m);
      else out.push({ day, items: [m] });
    }
    return out;
  }, [messages]);

  const latestPeerMsg = useMemo(
    () => [...messages].reverse().find((m) => m.senderRole !== 'SYSTEM' && m.senderRole !== myRole),
    [messages, myRole],
  );

  const closedReason = ['completed', 'cancelled', 'expired'].includes(bookingStatus)
    ? 'This visit has ended, so the chat is now read-only.'
    : bookingStatus === 'requested'
      ? 'Chat opens as soon as a caregiver accepts your booking.'
      : '';

  const launcherTitle = myRole === 'ADMIN'
    ? 'Visit Chat Log'
    : canSend
      ? `Chat with ${peerName}`
      : bookingStatus === 'requested'
        ? 'Live Visit Chat'
        : `Chat with ${peerName}`;

  const launcherSub = peerTyping
    ? `${peerName} is typing…`
    : unseen > 0 && latestPeerMsg
      ? latestPeerMsg.body
      : canSend
        ? 'Live now · Tap to message'
        : bookingStatus === 'requested'
          ? 'Opens once caregiver accepts'
          : 'Visit ended · View history';

  // ── COLLAPSED FLOATING BOTTOM-RIGHT LAUNCHER ─────────────────────────────
  if (!open) {
    return (
      <div className="fixed right-4 bottom-4 z-40 flex items-center gap-3 sm:right-6 sm:bottom-6">
        {bubbleVisible && (
          <div className="relative flex max-w-[240px] items-center gap-2 rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-xl shadow-slate-900/10 transition hover:-translate-y-0.5 sm:max-w-[270px]">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="min-w-0 flex-1 text-left"
            >
              <div className="flex items-center gap-1.5">
                {canSend && (
                  <span className={`h-2 w-2 shrink-0 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                )}
                <span className="truncate text-sm font-extrabold text-slate-900">{launcherTitle}</span>
              </div>
              <p className={`mt-0.5 truncate text-xs font-medium ${unseen > 0 || peerTyping ? 'font-bold text-brand-700' : 'text-slate-500'}`}>
                {launcherSub}
              </p>
            </button>
            <button
              type="button"
              aria-label="Hide chat prompt"
              onClick={(e) => { e.stopPropagation(); setBubbleVisible(false); }}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            {/* Right-pointing speech-bubble tail */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 -right-1.5 h-3 w-3 -translate-y-1/2 rotate-45 border-t border-r border-slate-200/90 bg-white"
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={launcherTitle}
          className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow-xl shadow-brand-700/35 ring-4 ring-white transition hover:scale-105 hover:bg-brand-700 active:scale-95"
        >
          <MessageCircle className="h-6 w-6" />
          {unseen > 0 && (
            <span className="tnum absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1.5 text-[11px] font-extrabold text-white ring-2 ring-white">
              {unseen > 9 ? '9+' : unseen}
            </span>
          )}
          {unseen === 0 && canSend && (
            <span
              className={`absolute right-0.5 bottom-0.5 h-3.5 w-3.5 rounded-full ring-2 ring-white ${
                wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
          )}
        </button>
      </div>
    );
  }

  // ── EXPANDED FLOATING BOTTOM-RIGHT CHAT DRAWER ───────────────────────────
  return (
    <div
      role="dialog"
      aria-label={launcherTitle}
      className="fixed right-3 bottom-3 z-50 flex max-h-[82vh] w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/20 sm:right-6 sm:bottom-6 sm:w-[390px]"
    >
      {/* Emerald Header */}
      <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-brand-700 to-brand-600 px-4 py-3.5 text-white">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-sm font-extrabold text-white ring-1 ring-white/25">
            {myRole === 'ADMIN' ? <MessageCircle className="h-5 w-5" /> : (peerName[0] || 'C').toUpperCase()}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-extrabold">
              {myRole === 'ADMIN' ? 'Conversation (read-only)' : `Chat with ${peerName}`}
            </h2>
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-brand-100">
              {peerTyping ? (
                <span className="text-white">typing…</span>
              ) : canSend ? (
                <>
                  <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'bg-emerald-300' : 'bg-amber-300'}`} />
                  {wsConnected ? 'Live · instant messages' : 'Reconnecting…'}
                </>
              ) : (
                <>
                  <Lock className="h-3 w-3" /> {bookingStatus === 'requested' ? 'Locked until accepted' : 'Read-only history'}
                </>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Minimize chat"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white/15 text-white transition hover:bg-white/25"
        >
          <Minus className="h-4 w-4" />
        </button>
      </div>

      {/* Subtle privacy strip */}
      <div className="flex items-center justify-center gap-1.5 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[10px] font-bold text-slate-500">
        <ShieldCheck className="h-3 w-3 text-brand-600" /> Private to this booking
      </div>

      {/* Messages */}
      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="h-[340px] flex-1 space-y-1 overflow-y-auto bg-[#f7faf9] px-3.5 py-3.5"
        aria-live="polite"
      >
        {!loaded && <div className="py-10 text-center text-xs font-semibold text-slate-400">Loading conversation…</div>}
        {loaded && messages.length === 0 && (
          <div className="grid h-full place-items-center px-4 text-center">
            <div>
              <MessageCircle className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-xs font-bold text-slate-500">{closedReason || 'No messages yet — say hello 👋'}</p>
            </div>
          </div>
        )}

        {grouped.map((g) => (
          <div key={g.day}>
            <div className="my-2 text-center"><span className="rounded-full bg-slate-200/70 px-3 py-0.5 text-[10px] font-bold text-slate-500">{g.day}</span></div>
            {g.items.map((m) => {
              if (m.senderRole === 'SYSTEM') {
                return (
                  <div key={m.id} className="my-2 flex justify-center">
                    <span className="max-w-[92%] rounded-2xl bg-brand-50 px-3 py-1.5 text-center text-[11px] font-bold text-brand-800">{m.body}</span>
                  </div>
                );
              }
              const mine = m.senderRole === myRole;
              const leftAlignedAdminView = myRole === 'ADMIN';
              const alignRight = leftAlignedAdminView ? m.senderRole === 'CARER' : mine;
              return (
                <div key={m.id} className={`mb-1.5 flex ${alignRight ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm shadow-2xs ${
                    alignRight ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md border border-slate-200 bg-white text-slate-900'
                  } ${m.failed ? 'ring-2 ring-rose-300' : ''}`}>
                    {leftAlignedAdminView && (
                      <div className={`mb-0.5 text-[10px] font-extrabold uppercase ${alignRight ? 'text-brand-100' : 'text-slate-400'}`}>{m.senderRole === 'CARER' ? 'Caregiver' : 'Patient'}</div>
                    )}
                    <p className="break-words whitespace-pre-wrap">{m.body}</p>
                    <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] font-semibold ${alignRight ? 'text-brand-100' : 'text-slate-400'}`}>
                      {m.failed ? (
                        <button type="button" onClick={() => retry(m)} className="inline-flex items-center gap-1 font-extrabold text-rose-200 underline">
                          <RefreshCw className="h-3 w-3" /> Not sent · Retry
                        </button>
                      ) : (
                        <>
                          {timeLabel(m.createdAt)}
                          {mine && (m.pending ? <Check className="h-3 w-3 opacity-60" /> : m.readAt ? <CheckCheck className="h-3.5 w-3.5 text-sky-200" /> : <Check className="h-3 w-3" />)}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        {peerTyping && peerRole && (
          <div className="flex justify-start">
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-2.5">
              {[0, 150, 300].map((d) => (
                <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${d}ms` }} />
              ))}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 border-t border-rose-100 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          <button type="button" className="ml-auto underline" onClick={() => setError('')}>Dismiss</button>
        </div>
      )}

      {/* Composer */}
      {canSend ? (
        <form
          className="flex items-end gap-2 border-t border-slate-100 bg-white p-3"
          onSubmit={(e) => { e.preventDefault(); submit(); }}
        >
          <textarea
            value={text}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            }}
            rows={1}
            maxLength={MAX_LEN}
            placeholder={`Message ${peerName}…`}
            aria-label="Type a message"
            className="max-h-24 min-h-10 flex-1 resize-none rounded-2xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm font-medium focus:border-brand-600 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!text.trim()}
            aria-label="Send message"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0" /> {myRole === 'ADMIN' ? 'Admins can read conversations but not send messages.' : closedReason}
        </div>
      )}
    </div>
  );
}
