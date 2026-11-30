import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Calendar, Check, CheckCircle2, Clock, Copy,
  KeyRound, Lock, MapPin, Navigation, Phone, ShieldCheck, Users, X,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useLiveLocation } from '../location';
import { useRealtimeEvent, useRealtimeStatus } from '../realtime';
import { Header } from '../components/Header';
import { ChatPanel } from '../components/ChatPanel';
import { RatingCard } from '../components/RatingCard';
import { LiveTrackingMap } from '../components/LiveTrackingMap';
import {
  formatCountdown, formatDateTime, formatPhone, rupees, STATUS_LABELS, statusBadgeClass, toDatetimeLocalValue,
} from '../utils';

const FLOW = [
  { key: 'requested', label: 'Requested' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'on_the_way', label: 'On the way' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'completed', label: 'Completed' },
];

export default function BookingDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { lang, t } = useI18n();
  const { location: liveLoc } = useLiveLocation();
  const wsConnected = useRealtimeStatus();

  const [booking, setBooking] = useState<any>(null);
  const [tickSec, setTickSec] = useState(0);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [cancelPreview, setCancelPreview] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [rescheduling, setRescheduling] = useState(false);
  const [newStart, setNewStart] = useState('');
  const [newHours, setNewHours] = useState(2);

  const [otpInput, setOtpInput] = useState('');
  const [completeNote, setCompleteNote] = useState('');
  const [showTrackingConsent, setShowTrackingConsent] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const { data } = await api(`/bookings/${id}`);
      setBooking(data);
      setTickSec(data.activeOffer?.remainingSeconds ?? 0);
    } catch (e: any) {
      setError(e.message);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Real-time WebSocket push: update immediately when carer accepts, starts travel, checks in, or completes.
  useRealtimeEvent((ev) => {
    if (ev.type === 'booking.updated' && (!ev.bookingId || ev.bookingId === id)) {
      if (ev.note) setInfo(ev.note);
      load();
    } else if (ev.type === 'connected') {
      load();
    }
  });

  // Sync immediately when returning to this browser tab + light fallback only if WS is disconnected.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (!booking || ['completed', 'cancelled', 'expired'].includes(booking.status)) return;
    const iv = setInterval(load, wsConnected ? 30_000 : 5_000);
    return () => clearInterval(iv);
  }, [booking?.status, wsConnected, load]);

  useEffect(() => {
    if (tickSec <= 0) return;
    const t = setTimeout(() => setTickSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [tickSec]);

  async function runAction(fn: () => Promise<any>, okMsg?: string) {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      await fn();
      if (okMsg) setInfo(okMsg);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openCancelPreview() {
    setError('');
    try {
      const { data } = await api(`/bookings/${id}/cancel-preview`);
      setCancelPreview(data);
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function confirmCancel() {
    await runAction(async () => {
      await api(`/bookings/${id}/cancel`, { method: 'POST', body: { reason: cancelReason || undefined } });
      setCancelPreview(null);
      setCancelReason('');
    }, 'Booking updated.');
  }

  async function submitReschedule() {
    await runAction(async () => {
      await api(`/bookings/${id}/reschedule`, {
        method: 'POST',
        body: { startAt: new Date(newStart).toISOString(), durationMin: newHours * 60 },
      });
      setRescheduling(false);
    }, 'Rescheduled! Offer sent to the nearest available caregiver.');
  }

  const isCustomer = booking && user && booking.customer?.id === user.id;
  const isAssignedCarer = booking && user && booking.carer?.id === user.id;
  const stepIdx = booking ? FLOW.findIndex((f) => f.key === booking.status) : -1;
  const maxOfferSec = booking?.isEmergency ? 120 : 300;
  const pct = Math.min(100, Math.round((tickSec / maxOfferSec) * 100));

  const isAdmin = !!user?.roles.includes('ADMIN');
  const isCarerRole = !!user?.roles.includes('CARER');
  const backLink = isAdmin ? { to: '/admin', label: 'Back to Command Center' } : isCarerRole ? { to: '/carer/jobs', label: 'All my jobs' } : { to: '/bookings', label: 'All bookings' };

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-3xl overflow-x-hidden px-4 pt-8 pb-32 sm:px-6">
        <div className="mb-4 flex items-center justify-between">
          <Link to={backLink.to} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-brand-500">
            <ArrowLeft className="h-4 w-4" /> {backLink.label}
          </Link>
          <div className="flex items-center gap-2.5">
            {booking && !['completed', 'cancelled', 'expired'].includes(booking.status) && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                wsConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                <span className={`h-2 w-2 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                {wsConnected ? 'Live' : 'Reconnecting…'}
              </span>
            )}
            {booking && <span className="tnum text-xs font-bold text-slate-400">#{booking.id.slice(0, 8)}</span>}
          </div>
        </div>

        {error && <div role="alert" className="mb-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700"><AlertCircle className="h-5 w-5 shrink-0" /> {error}</div>}
        {info && <div className="mb-4 flex items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm font-bold text-brand-800"><CheckCircle2 className="h-5 w-5 shrink-0" /> {info}</div>}
        {!booking && !error && <div className="h-48 animate-pulse rounded-3xl bg-slate-200/70" />}

        {booking && (
          <div className="space-y-5">
            {/* Live Progress & Offer/OTP Card */}
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{booking.service.name[lang]}</h1>
                  <div className="mt-1 flex items-center gap-1.5 text-sm font-medium text-slate-500">
                    <Calendar className="h-4 w-4 text-brand-600" /> {formatDateTime(booking.startAt)} · {booking.durationMin / 60} hrs
                  </div>
                </div>
                <span className={`inline-flex items-center rounded-full border px-3.5 py-1 text-xs font-extrabold ${statusBadgeClass(booking.status)}`}>
                  {STATUS_LABELS[booking.status] ?? booking.status}
                </span>
              </div>

              {stepIdx >= 0 && (
                <div className="mt-6 grid grid-cols-5 gap-1 sm:gap-2" aria-label="Booking progress">
                  {FLOW.map((st, idx) => {
                    const done = idx < stepIdx || booking.status === 'completed';
                    const now = idx === stepIdx && booking.status !== 'completed';
                    return (
                      <div key={st.key} className="flex flex-col items-center text-center">
                        <div className={`grid h-8 w-8 sm:h-9 sm:w-9 place-items-center rounded-full border-2 text-xs font-extrabold transition ${
                          done
                            ? 'border-brand-600 bg-brand-600 text-white'
                            : now
                              ? 'border-brand-600 bg-brand-50 text-brand-700 ring-4 ring-brand-600/15'
                              : 'border-slate-200 bg-slate-50 text-slate-400'
                        }`}>
                          {done ? <Check className="h-4 w-4" /> : idx + 1}
                        </div>
                        <span className={`mt-1.5 text-[10px] leading-tight font-bold sm:text-xs ${done || now ? 'text-slate-900' : 'text-slate-400'}`}>
                          {st.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {booking.status === 'requested' && booking.activeOffer && (
                <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/90 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-sm text-slate-900">Waiting for {booking.activeOffer.carerName}</b>
                    <span className="tnum inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-extrabold text-amber-800 shadow-2xs">
                      <Clock className="h-3.5 w-3.5" /> {formatCountdown(tickSec)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-amber-900/80">
                    Try {booking.activeOffer.rankNo} of {booking.activeOffer.maxTries} ({booking.activeOffer.distanceKm} km away) — auto-offers to next nearest caregiver on timeout.
                  </p>
                  <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-amber-200/70">
                    <div className="h-full rounded-full bg-gradient-to-r from-brand-600 to-amber-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                  </div>
                  {booking.offerAttempts?.length > 1 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-amber-200/70 pt-2.5">
                      {booking.offerAttempts.map((a: any) => (
                        <span
                          key={a.rankNo}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            a.status === 'pending'
                              ? 'bg-amber-200/80 text-amber-950'
                              : 'bg-white/80 text-slate-500 line-through'
                          }`}
                        >
                          #{a.rankNo} {a.carerName} ({a.status === 'pending' ? 'waiting' : a.status === 'expired' ? 'timed out' : a.status})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {booking.status === 'expired' && (
                <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
                  No caregiver accepted this request. Use Reschedule below to pick another slot.
                </div>
              )}

              {booking.checkinOtp && (
                <div className="mt-5 rounded-2xl border-2 border-brand-500 bg-gradient-to-br from-brand-50 to-white p-5 text-center">
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wider text-brand-700 uppercase">
                    <KeyRound className="h-4 w-4" /> Visit Check-In OTP
                  </div>
                  <div className="tnum my-1 text-4xl font-extrabold tracking-[0.35em] text-brand-800">{booking.checkinOtp}</div>
                  <p className="text-xs font-medium text-slate-600">
                    {booking.bookedFor === 'other' && booking.recipient
                      ? `Share this 4-digit code with your ${booking.recipient.relation.toLowerCase()} (${booking.recipient.name}) to give the caregiver on arrival.`
                      : 'Share this 4-digit code with your caregiver at the door when they arrive.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => { navigator.clipboard?.writeText(booking.checkinOtp); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700"
                  >
                    {copied ? <><Check className="h-3.5 w-3.5" /> Copied</> : <><Copy className="h-3.5 w-3.5" /> Copy OTP</>}
                  </button>
                </div>
              )}
            </div>

            {/* Live Uber/Rapido-Style Road Route Tracking Map (ONLY while Caregiver is on_the_way) */}
            {booking.status === 'on_the_way' && booking.carer && (
              <LiveTrackingMap
                bookingId={booking.id}
                carerName={booking.carer.name}
                carerPhone={booking.carer.phone}
                carerPhoneMasked={booking.carer.contactMasked}
                patientLabel={booking.bookedFor === 'other' && booking.recipient ? `${booking.recipient.name} (${booking.recipient.relation})` : (booking.customer?.name || 'Patient')}
                isCarer={!!isAssignedCarer}
                onOpenChat={() => {
                  const btn = document.querySelector<HTMLButtonElement>('button[aria-label*="chat" i], button[title*="chat" i]');
                  btn?.click();
                }}
                onTrackingStopped={load}
                onRequestCheckIn={() => {
                  const el = document.getElementById('caregiver-checkin-section');
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  el?.querySelector<HTMLInputElement>('input')?.focus();
                }}
              />
            )}

            {/* Arrived confirmation banner once caregiver checks in (tracking auto-stopped) */}
            {booking.status === 'in_progress' && booking.carer && (
              <div className="flex items-center gap-3 rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-5 text-emerald-900">
                <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" />
                <div>
                  <div className="text-lg font-extrabold">{t('trackingStateArrived')}</div>
                  <div className="text-sm font-semibold text-emerald-800">
                    {booking.carer.name} has checked in. Live location sharing has stopped automatically.
                  </div>
                </div>
              </div>
            )}

            {/* Post-Visit Caregiver Rating Prompt / Submitted Review */}
            {booking.status === 'completed' && booking.carer && (
              <RatingCard
                bookingId={booking.id}
                carerName={booking.carer.name}
                review={booking.review ?? null}
                isCustomer={!!isCustomer}
                isCarer={!!isAssignedCarer}
                onSubmitted={(updated) => {
                  setBooking(updated);
                  setInfo(`Thank you! You rated ${booking.carer.name} ${updated.review?.rating}/5 ★`);
                }}
              />
            )}

            {/* Visit Details, Address, Price & Actions */}
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
              {booking.carer && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center gap-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-base font-extrabold text-white">{booking.carer.name[0]}</div>
                    <div>
                      <div className="flex items-center gap-2">
                        <b className="text-sm text-slate-900">{booking.carer.name}</b>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><ShieldCheck className="h-3 w-3" /> Verified</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-500">⭐ {booking.carer.rating.toFixed(1)} rating</div>
                    </div>
                  </div>

                  {isCustomer && (
                    booking.carer.phone ? (
                      <a
                        href={`tel:${booking.carer.phone}`}
                        className="tnum inline-flex min-h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-xs transition hover:bg-brand-700"
                      >
                        <Phone className="h-3.5 w-3.5" /> Call {formatPhone(booking.carer.phone)}
                      </a>
                    ) : (
                      <span className="tnum inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500">
                        <Lock className="h-3.5 w-3.5 text-slate-400" /> {booking.carer.contactMasked || 'Phone'} · Hidden after visit
                      </span>
                    )
                  )}
                </div>
              )}

              {isAssignedCarer && booking.customer && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <div>
                    <div className="text-[11px] font-extrabold tracking-wider text-slate-500 uppercase">Booked by</div>
                    <div className="text-sm font-extrabold text-slate-900">{booking.customer.name}</div>
                  </div>
                  {booking.customer.phone ? (
                    <a
                      href={`tel:${booking.customer.phone}`}
                      className="tnum inline-flex min-h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-xs transition hover:bg-brand-700"
                    >
                      <Phone className="h-3.5 w-3.5" /> Call {formatPhone(booking.customer.phone)}
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500">
                      <Lock className="h-3.5 w-3.5 text-slate-400" /> Contact hidden after visit
                    </span>
                  )}
                </div>
              )}

              {booking.bookedFor === 'other' && booking.recipient && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50/60 p-4">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white">
                      <Users className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-[11px] font-extrabold tracking-wider text-brand-700 uppercase">
                        Booked for {booking.recipient.relation}
                      </div>
                      <div className="text-sm font-extrabold text-slate-900">{booking.recipient.name}</div>
                    </div>
                  </div>
                  {booking.recipient.phone && (
                    <a
                      href={`tel:${booking.recipient.phone}`}
                      className="tnum inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-white px-3 py-1.5 text-xs font-bold text-brand-800 hover:border-brand-500"
                    >
                      <Phone className="h-3.5 w-3.5 text-brand-600" /> {formatPhone(booking.recipient.phone)}
                    </a>
                  )}
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-slate-600 uppercase">
                  {booking.address.released ? <MapPin className="h-4 w-4 text-brand-600" /> : <Lock className="h-4 w-4 text-amber-600" />}
                  Visit address
                </div>
                {booking.address.released ? (
                  <p className="mt-1.5 text-sm font-semibold text-slate-900">
                    {booking.address.label} — {booking.address.line1}
                    {booking.address.landmark ? `, ${booking.address.landmark}` : ''}
                    {booking.address.pincode ? ` (${booking.address.pincode})` : ''}
                  </p>
                ) : (
                  <p className="mt-1.5 text-sm text-slate-700">
                    <b>{booking.address.area}</b> · <span className="text-slate-500">Full street address releases only after acceptance.</span>
                  </p>
                )}
              </div>

              {booking.notes && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                  <b>Care notes:</b> {booking.notes}
                </div>
              )}

              <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-600">Total ({booking.paymentMode === 'cash' ? 'Cash' : 'Test online'})</span>
                  <b className="tnum text-slate-900">{rupees(booking.pricing.totalPaise)}</b>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>Payment status</span><span>{booking.paymentStatus}</span>
                </div>
                {isAssignedCarer && (
                  <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-brand-700">
                    <span>Your earning (80%)</span><span className="tnum">{rupees(booking.pricing.carerEarningPaise)}</span>
                  </div>
                )}
              </div>

              {/* Patient Controls */}
              {isCustomer && ['requested', 'accepted', 'on_the_way', 'expired'].includes(booking.status) && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  {['requested', 'accepted', 'expired'].includes(booking.status) && (
                    <button
                      type="button"
                      onClick={() => { setNewStart(toDatetimeLocalValue(booking.startAt)); setNewHours(Math.max(1, Math.round(booking.durationMin / 60))); setRescheduling((v) => !v); }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:border-brand-600 hover:text-brand-700"
                    >
                      <Calendar className="h-4 w-4" /> Reschedule
                    </button>
                  )}
                  {['requested', 'accepted', 'on_the_way'].includes(booking.status) && (
                    <button
                      type="button"
                      onClick={openCancelPreview}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 text-sm font-bold text-rose-700 hover:bg-rose-50"
                    >
                      <X className="h-4 w-4" /> Cancel booking
                    </button>
                  )}
                </div>
              )}

              {rescheduling && (
                <div className="space-y-3 rounded-2xl border border-brand-200 bg-brand-50/60 p-4">
                  <div className="text-sm font-extrabold text-slate-900">Choose a new date &amp; time</div>
                  <input type="datetime-local" value={newStart} onChange={(e) => setNewStart(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold" />
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 2, 3, 4, 6, 8, 12].map((h) => (
                      <button key={h} type="button" onClick={() => setNewHours(h)} className={`tnum rounded-full border px-3 py-1 text-xs font-bold ${newHours === h ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{h}h</button>
                    ))}
                  </div>
                  <button disabled={busy || !newStart} onClick={submitReschedule} className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50">
                    Confirm reschedule
                  </button>
                </div>
              )}

              {/* Caregiver Visit Lifecycle Actions */}
              {isAssignedCarer && booking.status === 'accepted' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      disabled={busy}
                      onClick={() => setShowTrackingConsent(true)}
                      className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-bold text-white hover:bg-brand-700"
                    >
                      <Navigation className="h-4 w-4" /> I am on the way
                    </button>
                    <button type="button" onClick={openCancelPreview} className="min-h-12 rounded-xl border border-rose-200 px-4 text-sm font-bold text-rose-700 hover:bg-rose-50">
                      Cancel &amp; re-offer
                    </button>
                  </div>

                  {showTrackingConsent && (
                    <div
                      role="dialog"
                      aria-modal="true"
                      className="space-y-3 rounded-2xl border-2 border-brand-500 bg-brand-50/90 p-5"
                    >
                      <div className="text-base font-extrabold text-slate-900">{t('trackingConsentTitle')}</div>
                      <p className="text-sm font-medium leading-relaxed text-slate-700">
                        {t('trackingConsentBody')}
                      </p>
                      <div className="flex flex-wrap gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runAction(async () => {
                            // 1. Record DPDP location-sharing consent for the carer
                            await api('/me/consents', {
                              method: 'POST',
                              body: { type: 'location', version: 'v1', granted: true },
                            }).catch(() => {});

                            // 2. Request live GPS permission & capture starting fix if available
                            let coords: { lat: number; lng: number } | undefined = liveLoc
                              ? { lat: liveLoc.lat, lng: liveLoc.lng }
                              : undefined;
                            if ('geolocation' in navigator) {
                              coords = await new Promise<{ lat: number; lng: number } | undefined>((resolve) => {
                                navigator.geolocation.getCurrentPosition(
                                  (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
                                  () => resolve(coords),
                                  { enableHighAccuracy: true, timeout: 6_000 },
                                );
                              });
                            }

                            await api(`/bookings/${id}/on-the-way`, {
                              method: 'POST',
                              body: coords,
                            });
                            setShowTrackingConsent(false);
                          }, 'Marked On the way — live route tracking started!')}
                          className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
                        >
                          <Navigation className="h-4 w-4" /> {t('trackingConsentAgree')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowTrackingConsent(false)}
                          className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                        >
                          {t('close')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isAssignedCarer && ['accepted', 'on_the_way'].includes(booking.status) && (
                <div id="carer-checkin-section" className="space-y-2.5 rounded-2xl border border-brand-200 bg-brand-50/50 p-4">
                  <b className="text-sm text-slate-900">Arrived? Enter patient’s 4-digit check-in OTP</b>
                  <div className="flex gap-2">
                    <input
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="1234"
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                      className="tnum min-h-12 flex-1 rounded-xl border border-slate-300 bg-white px-4 text-center text-lg font-extrabold tracking-widest focus:border-brand-600 focus:outline-none"
                    />
                    <button
                      disabled={busy || otpInput.length !== 4}
                      onClick={() => runAction(() => api(`/bookings/${id}/check-in`, { method: 'POST', body: { otp: otpInput } }), 'Checked in! Visit is now in progress.')}
                      className="min-h-12 rounded-xl bg-brand-600 px-6 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50"
                    >
                      Check in
                    </button>
                  </div>
                </div>
              )}

              {isAssignedCarer && booking.status === 'in_progress' && (
                <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                  <b className="text-sm text-slate-900">Complete visit &amp; add care notes</b>
                  <input
                    placeholder="e.g. Medicines given, vitals normal, short walk done"
                    value={completeNote}
                    onChange={(e) => setCompleteNote(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
                  />
                  <button
                    disabled={busy}
                    onClick={() => runAction(() => api(`/bookings/${id}/complete`, { method: 'POST', body: { note: completeNote || undefined } }), 'Visit completed!')}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Complete visit
                  </button>
                </div>
              )}
            </div>

            {/* Live Chat (opens when a caregiver accepts; read-only after the visit) */}
            {(booking.carer || (isCustomer && booking.status === 'requested')) && !(booking.status === 'cancelled' && !booking.carer) && (
              <ChatPanel
                bookingId={booking.id}
                bookingStatus={booking.status}
                peerName={isAssignedCarer ? (booking.customer?.name || 'Patient') : (booking.carer?.name || 'your caregiver')}
              />
            )}

            {/* Activity Timeline */}
            {booking.history?.length > 0 && (() => {
              const cleanHistory = booking.history.filter((h: any, idx: number, arr: any[]) => {
                // Hide noisy transient browser/GPS pause logs (tab_hidden / gps_lost) from the user-facing timeline
                if (
                  h.fromStatus === h.toStatus &&
                  typeof h.note === 'string' &&
                  /tab_hidden|gps_lost/i.test(h.note)
                ) {
                  return false;
                }
                // Deduplicate identical consecutive status+note entries
                const prev = arr[idx - 1];
                if (prev && prev.toStatus === h.toStatus && prev.note === h.note) return false;
                return true;
              });
              return cleanHistory.length > 0 ? (
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                  <h2 className="text-sm font-extrabold tracking-wide text-slate-500 uppercase">Activity timeline</h2>
                  <ol className="mt-4 space-y-3 border-l-2 border-brand-200 pl-4">
                    {cleanHistory.map((h: any, idx: number) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-600" />
                        <div className="text-sm font-bold text-slate-900">
                          {STATUS_LABELS[h.toStatus] ?? h.toStatus}
                          <span className="ml-2 text-xs font-medium text-slate-400">{formatDateTime(h.at)}</span>
                        </div>
                        {h.note && <div className="text-xs text-slate-500">{h.note}</div>}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null;
            })()}
          </div>
        )}

        {/* Cancel Fee Preview Modal */}
        {cancelPreview && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" role="dialog" aria-modal="true" onClick={() => setCancelPreview(null)}>
            <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold text-slate-900">Confirm cancellation</h2>
                <button type="button" onClick={() => setCancelPreview(null)} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
              </div>
              <p className="mt-2 text-sm text-slate-600">{cancelPreview.policyNote}</p>
              <div className="mt-4 space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="flex justify-between"><span>Cancellation fee ({cancelPreview.feePct}%)</span><b className="tnum">{rupees(cancelPreview.feePaise)}</b></div>
                <div className="flex justify-between"><span>Estimated refund</span><b className="tnum text-brand-700">{rupees(cancelPreview.refundPaise)}</b></div>
              </div>
              <div className="mt-4">
                <label htmlFor="c-reason" className="block text-xs font-bold text-slate-600 uppercase">Reason (optional)</label>
                <input id="c-reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Why are you cancelling?" className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm" />
              </div>
              <div className="mt-5 flex gap-2">
                <button disabled={busy || !cancelPreview.canCancel} onClick={confirmCancel} className="min-h-11 flex-1 rounded-xl bg-rose-600 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                  Confirm cancel
                </button>
                <button type="button" onClick={() => setCancelPreview(null)} className="min-h-11 flex-1 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50">
                  Keep booking
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
