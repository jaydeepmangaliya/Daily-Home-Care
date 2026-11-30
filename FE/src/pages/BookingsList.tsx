import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, Calendar, ChevronRight, Clock, History, MapPin, Phone, Plus, Radio, RotateCcw, Star, Users,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useRealtimeEvent, useRealtimeStatus } from '../realtime';
import { Header } from '../components/Header';
import { formatCountdown, formatDateTime, formatPhone, rupees, STATUS_LABELS, statusBadgeClass } from '../utils';

const LIVE_STATUSES = ['requested', 'accepted', 'on_the_way', 'in_progress'];

function BookingCard({ b, lang, isCarer }: { b: any; lang: 'en' | 'hi' | 'gu'; isCarer: boolean }) {
  const isLive = LIVE_STATUSES.includes(b.status);
  return (
    <div className={`rounded-3xl border bg-white p-5 shadow-2xs transition hover:-translate-y-0.5 hover:shadow-md ${
      isLive ? 'border-brand-300/90 ring-1 ring-brand-500/10' : 'border-slate-200 hover:border-slate-300'
    }`}>
      <Link to={isCarer ? `/carer/jobs/${b.id}` : `/bookings/${b.id}`} className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {isLive && <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />}
              <h3 className="text-base font-extrabold text-slate-900">{b.service.name[lang]}</h3>
            </div>
            <span className={`inline-flex rounded-full border px-3 py-0.5 text-xs font-extrabold ${statusBadgeClass(b.status)}`}>
              {STATUS_LABELS[b.status] ?? b.status}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-semibold text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-brand-600" /> {formatDateTime(b.startAt)} ({b.durationMin / 60}h)
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-brand-600" /> {b.address.area}
            </span>
            {b.bookedFor === 'other' && b.recipient && (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 font-bold text-brand-700">
                <Users className="h-3 w-3" /> For {b.recipient.name} ({b.recipient.relation})
              </span>
            )}
          </div>

          {/* Live offer waiting banner inside card */}
          {b.status === 'requested' && b.activeOffer && (
            <div className="mt-2.5 inline-flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900">
              <Clock className="h-3.5 w-3.5 text-amber-600" />
              <span>
                Waiting for <b>{b.activeOffer.carerName}</b> (Try {b.activeOffer.rankNo}/{b.activeOffer.maxTries})
              </span>
              <span className="tnum rounded-full bg-white px-2 py-0.5 text-[11px] font-extrabold text-amber-800">
                {formatCountdown(b.activeOffer.remainingSeconds)} left
              </span>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              {isCarer ? (
                <span>Patient: <b>{b.bookedFor === 'other' && b.recipient ? `${b.recipient.name} (${b.recipient.relation})` : b.customer.name}</b></span>
              ) : b.carer ? (
                <span className="inline-flex items-center gap-2">
                  <span>Carer: <b className="text-slate-900">{b.carer.name}</b></span>
                  {b.carer.phone && (
                    <span className="tnum inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
                      <Phone className="h-3 w-3" /> {formatPhone(b.carer.phone)}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-slate-500">
                  {b.status === 'expired' ? 'No caregiver accepted' : b.status === 'cancelled' ? 'Cancelled' : 'Matching nearest caregiver…'}
                </span>
              )}
            </div>
            <b className="tnum text-slate-900">
              {isCarer ? `${rupees(b.pricing.carerEarningPaise)} earning` : rupees(b.pricing.totalPaise)}
            </b>
          </div>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
      </Link>

      {!isLive && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div>
            {b.status === 'completed' && b.review && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-amber-800">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> {b.review.rating}/5 Rated
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isCarer && b.status === 'completed' && b.carer && !b.review && (
              <Link
                to={`/bookings/${b.id}#rate`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-2xs transition hover:bg-amber-600"
              >
                <Star className="h-3.5 w-3.5 fill-white" /> Rate caregiver
              </Link>
            )}
            {!isCarer && (
              <Link
                to={`/search?service=${encodeURIComponent(b.service.code)}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Book again
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function BookingsList() {
  const { lang } = useI18n();
  const { user } = useAuth();
  const wsConnected = useRealtimeStatus();
  const isCarer = !!user?.roles.includes('CARER');

  const [items, setItems] = useState<any[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'live' | 'previous'>('all');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api('/bookings');
      setItems(r.data);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Real-time WebSocket push: instantly update booking list when status changes.
  useRealtimeEvent((ev) => {
    if (ev.type === 'booking.updated' || ev.type === 'connected') load();
  });

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Fallback sync only when WebSocket is disconnected.
  useEffect(() => {
    const hasLive = (items ?? []).some((b) => LIVE_STATUSES.includes(b.status));
    if (!hasLive) return;
    const iv = setInterval(load, wsConnected ? 30_000 : 5_000);
    return () => clearInterval(iv);
  }, [items, wsConnected, load]);

  const liveBookings = (items ?? []).filter((b) => LIVE_STATUSES.includes(b.status));
  const prevBookings = (items ?? []).filter((b) => !LIVE_STATUSES.includes(b.status));

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {isCarer ? 'My jobs' : 'My bookings'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {isCarer
                ? 'Track your live accepted visits and completed job history.'
                : 'Track live & upcoming care visits alongside all your previous bookings.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
              {([
                ['all', `All (${items?.length ?? 0})`],
                ['live', `Live (${liveBookings.length})`],
                ['previous', `Previous (${prevBookings.length})`],
              ] as const).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setFilter(k)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    filter === k ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {!isCarer && (
              <Link
                to="/search"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 text-xs font-bold text-white shadow-2xs hover:bg-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> New booking
              </Link>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700">
            <AlertCircle className="h-5 w-5" /> {error}
          </div>
        )}

        {items === null && !error && (
          <div className="mt-6 space-y-3">
            <div className="h-28 animate-pulse rounded-3xl bg-slate-200/70" />
            <div className="h-28 animate-pulse rounded-3xl bg-slate-200/70" />
          </div>
        )}

        {items !== null && items.length === 0 && (
          <div className="mt-6 rounded-3xl border border-slate-200 bg-white p-10 text-center">
            <p className="font-extrabold text-slate-900">
              {isCarer ? 'No accepted jobs yet.' : 'You have no bookings yet.'}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {isCarer
                ? 'Accept an incoming request from your Requests dashboard to start your first visit.'
                : 'Book a verified caregiver near you or for a family member in any city.'}
            </p>
            <Link
              to={isCarer ? '/carer' : '/search'}
              className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-5 text-sm font-bold text-white hover:bg-brand-700"
            >
              {isCarer ? 'Go to incoming requests' : 'Find a verified caregiver'}
            </Link>
          </div>
        )}

        {items !== null && items.length > 0 && (
          <div className="mt-6 space-y-8">
            {/* Live & Upcoming Bookings Section */}
            {(filter === 'all' || filter === 'live') && (
              <section>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="inline-flex items-center gap-2 text-sm font-extrabold tracking-wide text-slate-800 uppercase">
                    <Radio className="h-4 w-4 text-emerald-600" />
                    Live &amp; Upcoming ({liveBookings.length})
                  </h2>
                  {liveBookings.length > 0 && (
                    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${wsConnected ? 'text-emerald-700' : 'text-amber-700'}`}>
                      <span className={`h-2 w-2 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                      {wsConnected ? 'Live updates connected' : 'Reconnecting…'}
                    </span>
                  )}
                </div>

                {liveBookings.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-6 text-center text-sm text-slate-500">
                    No live bookings right now.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {liveBookings.map((b) => <BookingCard key={b.id} b={b} lang={lang} isCarer={isCarer} />)}
                  </div>
                )}
              </section>
            )}

            {/* Previous Bookings Section */}
            {(filter === 'all' || filter === 'previous') && (
              <section>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="inline-flex items-center gap-2 text-sm font-extrabold tracking-wide text-slate-600 uppercase">
                    <History className="h-4 w-4 text-slate-500" />
                    Previous Bookings ({prevBookings.length})
                  </h2>
                </div>

                {prevBookings.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-6 text-center text-sm text-slate-500">
                    Completed, cancelled, or expired bookings will appear here.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {prevBookings.map((b) => <BookingCard key={b.id} b={b} lang={lang} isCarer={isCarer} />)}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
