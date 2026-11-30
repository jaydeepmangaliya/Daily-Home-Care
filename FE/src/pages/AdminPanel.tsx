import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertCircle, Calendar, Check, CheckCircle2, IndianRupee, Layers,
  Plus, Power, RefreshCw, ScrollText, Search, Settings, ShieldCheck,
  Sliders, UserCheck, Users, X,
} from 'lucide-react';
import { api } from '../api';
import { useRealtimeEvent, useRealtimeStatus } from '../realtime';
import { Header } from '../components/Header';
import { AdminUsersTab } from '../components/admin/AdminUsersTab';
import { AdminServicesTab } from '../components/admin/AdminServicesTab';
import { AdminSettingsTab } from '../components/admin/AdminSettingsTab';
import { AdminBookingModal } from '../components/admin/AdminBookingModal';
import { AdminCreateCarerModal } from '../components/admin/AdminCreateCarerModal';
import { AdminCarerKycModal } from '../components/admin/AdminCarerKycModal';
import { formatDateTime, formatPhone, rupees, STATUS_LABELS, statusBadgeClass } from '../utils';

type Tab = 'ops' | 'bookings' | 'carers' | 'users' | 'services' | 'settings' | 'audit';

export default function AdminPanel() {
  const wsConnected = useRealtimeStatus();
  const [tab, setTab] = useState<Tab>('ops');
  const [ops, setOps] = useState<any>(null);
  const [carers, setCarers] = useState<any[]>([]);
  const [carerFilter, setCarerFilter] = useState('');
  const [carerSearch, setCarerSearch] = useState('');
  const [bookings, setBookings] = useState<any[]>([]);
  const [bookingFilter, setBookingFilter] = useState('');
  const [bookingSearch, setBookingSearch] = useState('');
  const [logs, setLogs] = useState<any[]>([]);
  const [auditEntity, setAuditEntity] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);

  // Carer KYC review & edit modal
  const [reviewCarer, setReviewCarer] = useState<any>(null);
  const [createCarerOpen, setCreateCarerOpen] = useState(false);

  // Booking assign + full override modals
  const [assignBooking, setAssignBooking] = useState<any>(null);
  const [nearestForAssign, setNearestForAssign] = useState<any[]>([]);
  const [includeAllCarers, setIncludeAllCarers] = useState(false);
  const [overrideBooking, setOverrideBooking] = useState<any>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [oRes, cRes, bRes, aRes] = await Promise.all([
        api('/admin/live-ops'),
        api('/admin/carers', { query: { status: carerFilter || undefined } }),
        api('/admin/bookings', { query: { status: bookingFilter || undefined, q: bookingSearch.trim() || undefined } }),
        api('/admin/audit-logs', { query: { entityType: auditEntity || undefined, q: auditSearch.trim() || undefined } }),
      ]);
      setOps(oRes.data);
      setCarers(cRes.data);
      setBookings(bRes.data);
      setLogs(aRes.data);
    } catch (e: any) {
      setError(e.message);
    }
  }, [carerFilter, bookingFilter, bookingSearch, auditEntity, auditSearch]);

  useEffect(() => {
    const t = setTimeout(loadAll, bookingSearch || auditSearch ? 250 : 0);
    return () => clearTimeout(t);
  }, [loadAll, bookingSearch, auditSearch]);

  // Real-time WebSocket auto-refresh whenever bookings, offers, or KYC documents/applications change!
  useRealtimeEvent((ev) => {
    if (ev.type === 'booking.updated' || ev.type === 'offer.updated' || ev.type === 'kyc.updated' || ev.type === 'connected') {
      loadAll();
      if (ev.type === 'kyc.updated' && reviewCarer?.id) {
        api(`/admin/carers/${reviewCarer.id}`).then((r) => setReviewCarer(r.data)).catch(() => {});
      }
    }
  });

  async function openReview(carerId: string) {
    setError('');
    try {
      const { data } = await api(`/admin/carers/${carerId}`);
      setReviewCarer(data);
    } catch (e: any) { setError(e.message); }
  }

  async function toggleCarerOnline(carer: any) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api(`/admin/carers/${carer.id}`, {
        method: 'PATCH',
        body: { isOnline: !carer.isOnline, note: `Admin forced ${!carer.isOnline ? 'online' : 'offline'}` },
      });
      setMsg(`${carer.fullName || carer.phone} forced ${!carer.isOnline ? 'ONLINE' : 'OFFLINE'}.`);
      await loadAll();
      if (reviewCarer?.id === carer.id) await openReview(carer.id);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  async function openAssign(booking: any, all = false) {
    setError('');
    setAssignBooking(booking);
    setIncludeAllCarers(all);
    setNearestForAssign([]);
    try {
      const { data } = await api(`/admin/bookings/${booking.id}/nearest-carers`, { query: { includeAll: all ? 'true' : undefined } });
      setNearestForAssign(data);
    } catch (e: any) { setError(e.message); }
  }

  async function confirmAssign(carerId: string, force = false) {
    if (!assignBooking) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api(`/admin/bookings/${assignBooking.id}/assign`, {
        method: 'POST',
        body: { carerId, force, note: force ? 'Force-assigned by Super-Admin' : 'Assigned from Admin panel' },
      });
      setMsg(force ? 'Booking force-assigned to caregiver.' : 'Booking assigned to caregiver.');
      setAssignBooking(null);
      await loadAll();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const visibleCarers = carers.filter((c) => {
    const q = carerSearch.trim().toLowerCase();
    if (!q) return true;
    return (c.fullName || '').toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q);
  });

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
        {/* Top Bar */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Super-Admin Command Center</h1>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                wsConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                <span className={`h-2 w-2 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                {wsConnected ? 'Live · WebSocket' : 'Reconnecting…'}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Full system control over users, roles, caregivers, bookings, payments, services, and platform settings.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCreateCarerOpen(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-2xs hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" /> Onboard Caregiver
            </button>
            <button type="button" onClick={loadAll} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 shadow-2xs hover:border-brand-600">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
        </div>

        {/* 6 Clickable KPI Cards */}
        {ops && (
          <div className="mt-6 grid grid-cols-2 gap-3.5 md:grid-cols-3 lg:grid-cols-6">
            <button type="button" onClick={() => setTab('bookings')} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-brand-400">
              <div className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500"><IndianRupee className="h-3.5 w-3.5 text-brand-600" /> Revenue (GMV)</div>
              <div className="tnum mt-1 text-2xl font-extrabold text-slate-900">{rupees(ops.counts.totalGmvPaise ?? 0)}</div>
              <div className="tnum text-[11px] font-semibold text-brand-700">20% fee: {rupees(ops.counts.platformRevenuePaise ?? 0)}</div>
            </button>
            <button
              type="button"
              onClick={() => { setCarerFilter('pending'); setTab('carers'); }}
              className={`rounded-2xl border p-4 text-left shadow-2xs transition ${
                ops.counts.pendingCarers > 0
                  ? 'border-amber-300 bg-amber-50/50 hover:border-amber-500'
                  : 'border-slate-200 bg-white hover:border-brand-400'
              }`}
            >
              <div className="text-[11px] font-bold text-slate-500">Pending KYC</div>
              <div className={`tnum mt-1 text-2xl font-extrabold ${ops.counts.pendingCarers > 0 ? 'text-amber-600' : 'text-brand-700'}`}>{ops.counts.pendingCarers}</div>
              <div className="text-[11px] font-bold text-amber-700">{ops.counts.pendingCarers > 0 ? 'Click to review KYC →' : 'All caught up'}</div>
            </button>
            <button type="button" onClick={() => { setCarerFilter('approved'); setTab('carers'); }} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-brand-400">
              <div className="text-[11px] font-bold text-slate-500">Verified Caregivers</div>
              <div className="tnum mt-1 text-2xl font-extrabold text-brand-700">{ops.counts.approvedCarers}</div>
              <div className="tnum text-[11px] font-semibold text-emerald-700">{ops.counts.onlineCarers} online now</div>
            </button>
            <button type="button" onClick={() => { setBookingFilter(''); setTab('bookings'); }} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-brand-400">
              <div className="text-[11px] font-bold text-slate-500">Active Visits</div>
              <div className="tnum mt-1 text-2xl font-extrabold text-slate-900">{ops.counts.activeBookings}</div>
              <div className="tnum text-[11px] text-slate-400">{ops.counts.completedBookings ?? 0} completed</div>
            </button>
            <button type="button" onClick={() => setTab('ops')} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-brand-400">
              <div className="text-[11px] font-bold text-slate-500">Unassigned / Late</div>
              <div className={`tnum mt-1 text-2xl font-extrabold ${ops.counts.unassignedBookings + ops.counts.lateBookings > 0 ? 'text-rose-600' : 'text-brand-700'}`}>
                {ops.counts.unassignedBookings} / {ops.counts.lateBookings}
              </div>
              <div className="text-[11px] text-slate-400">Needs attention</div>
            </button>
            <button type="button" onClick={() => setTab('users')} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-brand-400">
              <div className="text-[11px] font-bold text-slate-500">Total Users</div>
              <div className="tnum mt-1 text-2xl font-extrabold text-slate-900">{ops.counts.totalUsers ?? 0}</div>
              <div className="tnum text-[11px] text-slate-400">{ops.counts.blockedUsers ?? 0} blocked · {ops.counts.activeServices ?? 0} services</div>
            </button>
          </div>
        )}

        {/* Section Tabs — sleek horizontal scroll on phones, wrapped pill bar on desktop */}
        <div className="mt-6 flex flex-nowrap gap-1 overflow-x-auto no-scrollbar rounded-2xl bg-slate-200/70 p-1 sm:flex-wrap">
          {([
            ['ops', 'Live Ops', Activity],
            ['bookings', `Bookings (${bookings.length})`, Calendar],
            ['carers', `Caregivers & KYC${ops?.counts?.pendingCarers ? ` (${ops.counts.pendingCarers} pending)` : ''}`, UserCheck],
            ['users', 'Users & Roles', Users],
            ['services', 'Services', Layers],
            ['settings', 'Settings & System', Settings],
            ['audit', 'Audit Log', ScrollText],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-xs font-bold transition ${
                tab === key ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700">
            <span className="flex items-center gap-2"><AlertCircle className="h-5 w-5 shrink-0" /> {error}</span>
            <button type="button" onClick={() => setError('')}><X className="h-4 w-4" /></button>
          </div>
        )}
        {msg && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm font-bold text-brand-800">
            <span className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 shrink-0" /> {msg}</span>
            <button type="button" onClick={() => setMsg('')}><X className="h-4 w-4" /></button>
          </div>
        )}

        {/* TAB 1: LIVE OPS */}
        {tab === 'ops' && ops && (
          <div className="mt-5 space-y-5">
            {/* Pending KYC Quick Banner right inside Live Ops */}
            {ops.counts.pendingCarers > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-amber-300 bg-amber-50/90 p-5 shadow-2xs">
                <div>
                  <div className="text-sm font-extrabold text-amber-950">
                    {ops.counts.pendingCarers} caregiver{ops.counts.pendingCarers > 1 ? 's' : ''} waiting for KYC approval
                  </div>
                  <p className="mt-0.5 text-xs text-amber-900/80">
                    Inspect uploaded Aadhaar/PAN/certificates and approve or reject in one click.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setCarerFilter('pending'); setTab('carers'); }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-extrabold text-white shadow-xs hover:bg-amber-700"
                >
                  <ShieldCheck className="h-4 w-4" /> Review Pending KYC ({ops.counts.pendingCarers})
                </button>
              </div>
            )}

            {/* Unassigned / Expired */}
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="text-base font-extrabold text-slate-900">Unassigned / Expired bookings ({ops.unassignedBookings.length})</h2>
              {ops.unassignedBookings.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">All bookings currently have an assigned caregiver.</p>
              ) : (
                <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
                      <tr><th className="px-4 py-3">Service</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Area</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ops.unassignedBookings.map((b: any) => (
                        <tr key={b.uuid} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-bold">{b.is_emergency ? '🚨 ' : ''}{b.service_name}</td>
                          <td className="px-4 py-3">{b.customer_name || b.customer_phone}</td>
                          <td className="px-4 py-3">{b.area}</td>
                          <td className="tnum px-4 py-3">{formatDateTime(b.start_at)}</td>
                          <td className="px-4 py-3"><span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusBadgeClass(b.status)}`}>{b.status}</span> <span className="text-xs text-slate-400">({b.tries} tries)</span></td>
                          <td className="px-4 py-3">
                            <div className="flex gap-1.5">
                              <button onClick={() => openAssign({ id: b.uuid, serviceName: b.service_name, area: b.area })} className="rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700">Assign</button>
                              <Link to={`/admin/bookings/${b.uuid}`} className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600">Open</Link>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Active Visits */}
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="text-base font-extrabold text-slate-900">Live Active Visits ({ops.activeBookings.length})</h2>
              {ops.activeBookings.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">No active visits in progress right now.</p>
              ) : (
                <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
                      <tr><th className="px-4 py-3">Service &amp; Area</th><th className="px-4 py-3">Customer / Recipient</th><th className="px-4 py-3">Assigned Caregiver</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ops.activeBookings.map((b: any) => (
                        <tr key={b.uuid} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3"><b>{b.service_name}</b><div className="text-xs text-slate-500">{b.area}</div></td>
                          <td className="px-4 py-3">
                            <div>{b.customer_name || b.customer_phone}</div>
                            {b.booked_for === 'other' && b.recipient_name && (
                              <div className="text-xs font-bold text-brand-700">For {b.recipient_name} ({b.recipient_relation})</div>
                            )}
                          </td>
                          <td className="px-4 py-3"><b>{b.carer_name}</b><div className="tnum text-xs text-slate-500">{formatPhone(b.carer_phone)}</div></td>
                          <td className="tnum px-4 py-3">{formatDateTime(b.start_at)}</td>
                          <td className="px-4 py-3"><span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusBadgeClass(b.status)}`}>{STATUS_LABELS[b.status] ?? b.status}</span></td>
                          <td className="px-4 py-3">
                            <div className="flex gap-1.5">
                              <Link to={`/admin/bookings/${b.uuid}`} className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600">Open</Link>
                              <button
                                onClick={() => {
                                  const match = bookings.find((x) => x.id === b.uuid);
                                  if (match) setOverrideBooking(match);
                                  else setTab('bookings');
                                }}
                                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
                              >
                                <Sliders className="h-3 w-3" /> Control
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: BOOKINGS FULL CONTROL */}
        {tab === 'bookings' && (
          <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-0 w-full flex-1 sm:min-w-64 sm:w-auto">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={bookingSearch}
                  onChange={(e) => setBookingSearch(e.target.value)}
                  placeholder="Search booking ID, customer, caregiver, recipient, or area…"
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm font-medium focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[['', 'All'], ['requested', 'Requested'], ['accepted', 'Accepted'], ['on_the_way', 'On the way'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['expired', 'Expired']].map(([v, label]) => (
                  <button key={label} onClick={() => setBookingFilter(v)} className={`rounded-full border px-3 py-1 text-xs font-bold transition ${bookingFilter === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-600'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
                  <tr><th className="px-4 py-3">Service &amp; Area</th><th className="px-4 py-3">Customer / For</th><th className="px-4 py-3">Caregiver</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Total &amp; Pay</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <b>{b.isEmergency ? '🚨 ' : ''}{b.serviceName}</b>
                        <div className="text-xs text-slate-500">{b.area}</div>
                        <div className="font-mono text-[10px] text-slate-400">#{b.id.slice(0, 8)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{b.customerName}</div>
                        {b.bookedFor === 'other' && b.recipientName && (
                          <div className="text-xs font-bold text-brand-700">For {b.recipientName} ({b.recipientRelation})</div>
                        )}
                      </td>
                      <td className="px-4 py-3">{b.carerName || <span className="text-slate-400">Unassigned</span>}</td>
                      <td className="tnum px-4 py-3 text-xs">{formatDateTime(b.startAt)}<div className="text-slate-400">{b.durationMin / 60}h</div></td>
                      <td className="tnum px-4 py-3">
                        <b className="text-slate-900">{rupees(b.totalPaise)}</b>
                        <div className="text-[11px] font-semibold text-slate-500">{b.paymentStatus}</div>
                      </td>
                      <td className="px-4 py-3"><span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusBadgeClass(b.status)}`}>{STATUS_LABELS[b.status] ?? b.status}</span></td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button onClick={() => setOverrideBooking(b)} className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-brand-700">
                            <Sliders className="h-3 w-3" /> Control
                          </button>
                          {['requested', 'expired', 'accepted', 'on_the_way'].includes(b.status) && (
                            <button onClick={() => openAssign(b)} className="rounded-xl bg-brand-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-brand-700">
                              {b.carerName ? 'Swap' : 'Assign'}
                            </button>
                          )}
                          <Link to={`/admin/bookings/${b.id}`} className="rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600">Open</Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {bookings.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No bookings found.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: CARERS FULL MANAGEMENT */}
        {tab === 'carers' && (
          <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-0 w-full flex-1 sm:min-w-64 sm:w-auto">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={carerSearch}
                  onChange={(e) => setCarerSearch(e.target.value)}
                  placeholder="Search caregiver name or phone…"
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm font-medium focus:border-brand-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setCreateCarerOpen(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white hover:bg-brand-700"
              >
                <Plus className="h-4 w-4" /> Add Caregiver in Any City
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {[['', 'All'], ['pending', `Pending KYC (${ops?.counts?.pendingCarers ?? 0})`], ['approved', 'Approved'], ['rejected', 'Rejected'], ['suspended', 'Suspended'], ['draft', 'Draft']].map(([v, label]) => (
                <button key={label} onClick={() => setCarerFilter(v)} className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${carerFilter === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-600'}`}>
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
                  <tr><th className="px-4 py-3">Caregiver</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Status &amp; Online</th><th className="px-4 py-3">Exp &amp; Radius</th><th className="px-4 py-3">Services &amp; Docs</th><th className="px-4 py-3">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleCarers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3"><b className="text-slate-900">{c.fullName || 'Unnamed'}</b><div className="text-xs text-slate-400">{c.gender ?? ''} · {c.jobsCompleted} visits</div></td>
                      <td className="tnum px-4 py-3 font-medium text-slate-700">{formatPhone(c.phone)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${statusBadgeClass(c.verificationStatus)}`}>{c.verificationStatus.toUpperCase()}</span>
                          {c.isOnline && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">LIVE</span>}
                        </div>
                        {c.verificationStatus === 'rejected' && c.rejectionReason && (
                          <div className="mt-1 max-w-xs truncate text-[11px] font-semibold text-rose-600" title={c.rejectionReason}>
                            Feedback: {c.rejectionReason}
                          </div>
                        )}
                      </td>
                      <td className="tnum px-4 py-3 text-slate-600">{c.experienceYears} yrs · {c.serviceRadiusKm} km</td>
                      <td className="tnum px-4 py-3 text-slate-600">
                        <div>{c.servicesCount} services · <b>{c.docsCount} doc{c.docsCount === 1 ? '' : 's'}</b></div>
                        <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] font-bold">
                          {(c.pendingDocsCount ?? 0) > 0 && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-amber-700">{c.pendingDocsCount} to review</span>}
                          {(c.approvedDocsCount ?? 0) > 0 && <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-emerald-700">{c.approvedDocsCount} verified</span>}
                          {(c.rejectedDocsCount ?? 0) > 0 && <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-rose-700">{c.rejectedDocsCount} rejected</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            onClick={() => openReview(c.id)}
                            className={`rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                              c.verificationStatus === 'pending'
                                ? 'bg-amber-600 text-white shadow-2xs hover:bg-amber-700'
                                : 'bg-brand-50 text-brand-800 hover:bg-brand-100'
                            }`}
                          >
                            {c.verificationStatus === 'pending' ? 'Inspect KYC Docs →' : 'Review / Edit'}
                          </button>
                          {c.verificationStatus === 'approved' && (
                            <button disabled={busy} onClick={() => toggleCarerOnline(c)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600">
                              <Power className="h-3 w-3" /> {c.isOnline ? 'Set Offline' : 'Set Online'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {visibleCarers.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No matching caregivers.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: USERS & ROLES */}
        {tab === 'users' && <AdminUsersTab onSuccess={setMsg} onError={setError} onChanged={loadAll} />}

        {/* TAB 5: SERVICES CATALOG */}
        {tab === 'services' && <AdminServicesTab onSuccess={setMsg} onError={setError} onChanged={loadAll} />}

        {/* TAB 6: SETTINGS & SYSTEM */}
        {tab === 'settings' && <AdminSettingsTab ops={ops} onSuccess={setMsg} onError={setError} onChanged={loadAll} />}

        {/* TAB 7: AUDIT LOGS */}
        {tab === 'audit' && (
          <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-60 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search action, entity ID, admin, or note…"
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm font-medium focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[['', 'All'], ['booking', 'Bookings'], ['caregiver', 'Caregivers'], ['user', 'Users'], ['service', 'Services'], ['settings', 'Settings'], ['document', 'Documents']].map(([v, label]) => (
                  <button key={label} onClick={() => setAuditEntity(v)} className={`rounded-full border px-3 py-1 text-xs font-bold ${auditEntity === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-700'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
                  <tr><th className="px-4 py-3">Time</th><th className="px-4 py-3">Admin</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Entity</th><th className="px-4 py-3">Note &amp; Diff</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="tnum px-4 py-3 text-xs text-slate-600">{formatDateTime(l.createdAt)}</td>
                      <td className="px-4 py-3 font-medium">{l.actor}</td>
                      <td className="px-4 py-3 font-extrabold text-slate-900">{l.action}</td>
                      <td className="tnum px-4 py-3 text-xs text-slate-600">{l.entityType} ({String(l.entityId).slice(0, 8)})</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>{l.note ?? '—'}</div>
                        {(l.before || l.after) && (
                          <button type="button" onClick={() => setExpandedLogId(expandedLogId === l.id ? null : l.id)} className="mt-1 font-bold text-brand-700 hover:underline">
                            {expandedLogId === l.id ? 'Hide JSON' : 'Inspect change'}
                          </button>
                        )}
                        {expandedLogId === l.id && (
                          <pre className="mt-2 max-w-md overflow-x-auto rounded-xl bg-slate-900 p-2.5 text-[11px] text-emerald-300">
                            {JSON.stringify({ before: l.before, after: l.after }, null, 2)}
                          </pre>
                        )}
                      </td>
                    </tr>
                  ))}
                  {logs.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No admin actions logged yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CARER KYC VERIFICATION & EDIT MODAL */}
        {reviewCarer && (
          <AdminCarerKycModal
            carer={reviewCarer}
            onClose={() => setReviewCarer(null)}
            onUpdated={(nextCarer, message, closeModal) => {
              setMsg(message);
              if (closeModal) setReviewCarer(null);
              else setReviewCarer(nextCarer);
              loadAll();
            }}
            onError={setError}
          />
        )}

        {/* MANUAL ASSIGN / REASSIGN MODAL (with Force Override Option) */}
        {assignBooking && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" role="dialog" aria-modal="true" onClick={() => setAssignBooking(null)}>
            <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    {assignBooking.carerName ? 'Reassign / Swap Caregiver' : 'Assign Caregiver'}
                  </h2>
                  <p className="text-xs font-semibold text-slate-500">{assignBooking.serviceName} · {assignBooking.area}</p>
                </div>
                <button type="button" onClick={() => setAssignBooking(null)} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
              </div>

              <label className="mt-3 flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-700">
                <span>Show ALL verified caregivers (allow force-override)</span>
                <input
                  type="checkbox"
                  checked={includeAllCarers}
                  onChange={(e) => openAssign(assignBooking, e.target.checked)}
                  className="h-4 w-4 accent-brand-600"
                />
              </label>

              {nearestForAssign.length === 0 ? (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-800">
                  No eligible verified caregivers found for this slot. Toggle “Show ALL verified caregivers” above to force-assign.
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {nearestForAssign.map((c) => (
                    <div key={c.carerId} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <b className="text-sm text-slate-900">{c.fullName}</b>
                          {!c.eligible && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">OVERRIDE</span>}
                        </div>
                        <div className="tnum text-xs font-semibold text-slate-500">{c.distanceKm} km · ⭐ {c.rating.toFixed(1)} · {rupees(c.ratePaise)}/hr</div>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => confirmAssign(c.carerId, !c.eligible)}
                        className={`inline-flex min-h-9 items-center gap-1 rounded-xl px-3.5 text-xs font-bold text-white ${
                          c.eligible ? 'bg-brand-600 hover:bg-brand-700' : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" /> {c.eligible ? 'Assign' : 'Force Assign'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* BOOKING FULL OVERRIDE MODAL */}
        {overrideBooking && (
          <AdminBookingModal
            booking={overrideBooking}
            onClose={() => setOverrideBooking(null)}
            onSaved={(m) => { setMsg(m); loadAll(); }}
            onError={setError}
            onOpenAssign={(b) => openAssign(b)}
          />
        )}

        {/* ONBOARD NEW CARER IN ANY CITY MODAL */}
        <AdminCreateCarerModal
          open={createCarerOpen}
          onClose={() => setCreateCarerOpen(false)}
          onCreated={(m) => { setMsg(m); loadAll(); }}
          onError={setError}
        />
      </main>
    </div>
  );
}
