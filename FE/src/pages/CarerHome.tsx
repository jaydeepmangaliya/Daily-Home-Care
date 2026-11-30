import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle, AlertTriangle, ArrowRight, Bell, Calendar, Check, CheckCircle2, ChevronRight, Clock, Copy, ExternalLink, Eye, FileText, History,
  LocateFixed, Lock, MapPin, MessageCircle, Power, Radio, RefreshCw, ShieldCheck, UserCheck, Users, X, Zap,
} from 'lucide-react';
import { api } from '../api';
import { DOC_TYPE_LABELS, DocumentPreviewModal, type KycDocItem } from '../components/DocumentViewer';
import { useI18n } from '../i18n';
import { useLiveLocation } from '../location';
import { useRealtimeEvent, useRealtimeStatus } from '../realtime';
import { Header } from '../components/Header';
import { formatCountdown, formatDateTime, rupees, STATUS_LABELS, statusBadgeClass } from '../utils';

interface CarerProfile {
  slug?: string | null;
  publicViewsCount?: number;
  fullName: string | null;
  bio: string | null;
  experienceYears: number;
  serviceRadiusKm: number;
  isOnline: boolean;
  verificationStatus: 'draft' | 'pending' | 'approved' | 'rejected' | 'suspended';
  rejectionReason?: string | null;
  submittedAt?: string | null;
  rating: number;
  reviewCount: number;
  jobsCompleted: number;
  services: { id: number; name: { en: string; hi: string; gu: string }; ratePaise: number }[];
  documents?: KycDocItem[];
}

interface Offer {
  offerId: string; bookingId: string; rankNo: number; distanceKm: number;
  carerEarningPaise: number; remainingSeconds: number; startAt: string; durationMin: number;
  isEmergency: boolean; paymentMode: string; notes: string | null; area: string;
  bookedFor?: 'self' | 'other'; recipientRelation?: string | null;
  service: { id: number; name: { en: string; hi: string; gu: string } };
}

interface RecentOffer {
  offerId: string; bookingId: string; bookingStatus: string; offerStatus: string;
  rankNo: number; distanceKm: number; carerEarningPaise: number; offeredAt: string;
  startAt: string; durationMin: number; area: string;
  bookedFor?: 'self' | 'other'; recipientRelation?: string | null;
  service: { id: number; name: { en: string; hi: string; gu: string } };
}

const LIVE_JOB_STATUSES = ['accepted', 'on_the_way', 'in_progress'];

const PROFILE_BADGE_LABEL: Record<CarerProfile['verificationStatus'], string> = {
  approved: 'KYC VERIFIED',
  pending: 'UNDER REVIEW',
  draft: 'DRAFT PROFILE',
  rejected: 'ACTION NEEDED',
  suspended: 'SUSPENDED',
};

export default function CarerHome() {
  const { t, lang } = useI18n();
  const { location: liveLoc, status: locStatus, detectLiveGps } = useLiveLocation();
  const wsConnected = useRealtimeStatus();
  const nav = useNavigate();

  const [profile, setProfile] = useState<CarerProfile | null | undefined>(undefined);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [recentOffers, setRecentOffers] = useState<RecentOffer[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [tab, setTab] = useState<'requests' | 'jobs' | 'missed'>('requests');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [copiedPublicLink, setCopiedPublicLink] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<KycDocItem | null>(null);

  const load = useCallback(async () => {
    try {
      const [pRes, oRes, rRes, jRes] = await Promise.all([
        api('/carer/profile'),
        api('/offers'),
        api('/offers/recent'),
        api('/bookings'),
      ]);
      setProfile(pRes.data);
      setOffers(oRes.data);
      setRecentOffers(rRes.data);
      setJobs(jRes.data);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Real-time WebSocket push: incoming booking requests & KYC verification decisions pop in immediately!
  useRealtimeEvent((ev) => {
    if (ev.type === 'offer.updated' || ev.type === 'booking.updated' || ev.type === 'kyc.updated' || ev.type === 'connected') {
      load();
      if (ev.type === 'kyc.updated') {
        if (ev.status === 'approved') {
          setError('');
          setInfo('Your KYC verification was approved by Admin! You can now go Online and accept visits.');
        } else if (ev.status === 'rejected') {
          setInfo('');
          setError(ev.note ? `Admin KYC feedback: ${ev.note}` : 'Admin sent KYC feedback — please review and re-upload your documents.');
        }
      }
    }
  });

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    const iv = setInterval(load, wsConnected ? 30_000 : 5_000);
    return () => clearInterval(iv);
  }, [wsConnected, load]);

  // Send live GPS heartbeat every 60 seconds while online.
  useEffect(() => {
    if (!profile?.isOnline || !liveLoc) return;
    const iv = setInterval(() => {
      api('/carer/location', { method: 'POST', body: { lat: liveLoc.lat, lng: liveLoc.lng } }).catch(() => {});
    }, 60_000);
    return () => clearInterval(iv);
  }, [profile?.isOnline, liveLoc]);

  useEffect(() => {
    if (offers.length === 0) return;
    const iv = setInterval(() => {
      setOffers((prev) => prev.map((o) => ({ ...o, remainingSeconds: Math.max(0, o.remainingSeconds - 1) })).filter((o) => o.remainingSeconds > 0));
    }, 1000);
    return () => clearInterval(iv);
  }, [offers.length]);

  async function toggleOnline(online: boolean) {
    setError('');
    setBusy(true);
    try {
      if (online) {
        const loc = liveLoc ?? (await detectLiveGps());
        if (!loc) {
          setError('Allow live GPS location access before going online.');
          return;
        }
        await api('/carer/online', { method: 'POST', body: { online: true, lat: loc.lat, lng: loc.lng } });
      } else {
        await api('/carer/online', { method: 'POST', body: { online: false } });
      }
      await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  async function accept(offer: Offer) {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      const { data } = await api(`/offers/${offer.offerId}/accept`, { method: 'POST' });
      nav(`/carer/jobs/${data.id}`);
    } catch (e: any) {
      setError(e.message);
      await load();
    } finally { setBusy(false); }
  }

  async function reject(offer: Offer) {
    setError('');
    setBusy(true);
    try {
      await api(`/offers/${offer.offerId}/reject`, { method: 'POST', body: { reason: 'Not available' } });
      setInfo(`Request declined — automatically sent to the next nearest ${t('term.caregiver').toLowerCase()}.`);
      await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const liveJobs = jobs.filter((j) => LIVE_JOB_STATUSES.includes(j.status));
  const pastJobs = jobs.filter((j) => !LIVE_JOB_STATUSES.includes(j.status));
  const missedOrDeclined = recentOffers.filter((r) => r.offerStatus !== 'accepted');

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {profile?.fullName ? `${t('welcomeCarePartner')}, ${profile.fullName}` : t('welcomeCarePartner')}
            </h1>
            <p className="mt-1 text-sm text-slate-600">Accept or decline nearby visits, manage live jobs, and keep 80% of every visit.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {profile?.slug && (
              <a
                href={`/c/${profile.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-xs hover:bg-brand-700"
              >
                <ExternalLink className="h-4 w-4" /> Open My Website
              </a>
            )}
            <Link to="/carer/onboarding" className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-50 px-4 text-xs font-bold text-brand-800 hover:bg-brand-100">
              <UserCheck className="h-4 w-4" /> Edit profile &amp; schedule
            </Link>
          </div>
        </div>

        {error && <div role="alert" className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700"><AlertCircle className="h-5 w-5" /> {error}</div>}
        {info && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm font-bold text-brand-800"><CheckCircle2 className="h-5 w-5" /> {info}</div>}

        {profile === undefined && <div className="mt-6 h-40 animate-pulse rounded-3xl bg-slate-200/70" />}

        {profile === null && (
          <div className="mt-6 rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-xs">
            <h2 className="text-xl font-extrabold text-slate-900">Complete your {t('term.caregiverPartner')} registration</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
              Set your home location, services, hourly rates, weekly availability, and masked KYC documents to get verified.
            </p>
            <Link to="/carer/onboarding" className="mt-5 inline-flex min-h-12 items-center rounded-xl bg-brand-600 px-6 text-sm font-bold text-white hover:bg-brand-700">
              Start {t('term.caregiverPartner')} registration
            </Link>
          </div>
        )}

        {profile && (
          <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
            {/* Left Status Column */}
            <aside className="space-y-4 lg:sticky lg:top-20 lg:col-span-4">
              {/* My Public Caregiver Page Card */}
              {profile.slug && (
                <div className="rounded-3xl border border-brand-200 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold tracking-wide text-brand-700 uppercase">{t('myPublicPageTitle')}</span>
                    {typeof profile.publicViewsCount === 'number' && (
                      <span className="tnum rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
                        {profile.publicViewsCount} views
                      </span>
                    )}
                  </div>
                  <div className="mt-2 truncate rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
                    {typeof window !== 'undefined' ? `${window.location.origin}/c/${profile.slug}` : `/c/${profile.slug}`}
                  </div>
                  {profile.verificationStatus !== 'approved' ? (
                    <p className="mt-2 text-xs text-slate-500">
                      Your public page goes live automatically once Admin approves your verification.
                    </p>
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/c/${profile.slug}`;
                          navigator.clipboard?.writeText(url).then(() => {
                            setCopiedPublicLink(true);
                            setTimeout(() => setCopiedPublicLink(false), 2000);
                          }).catch(() => {});
                        }}
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:border-brand-600"
                      >
                        {copiedPublicLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedPublicLink ? t('linkCopied') : t('copyLink')}
                      </button>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(`Book me directly as your verified caregiver on DailyHomeCare:\n${window.location.origin}/c/${profile.slug}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                      >
                        <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                      </a>
                      <a
                        href={`/c/${profile.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-50 px-3 text-xs font-extrabold text-brand-800 hover:bg-brand-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Preview Public Page
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">Profile KYC</span>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-extrabold ${statusBadgeClass(profile.verificationStatus)}`}>
                    {profile.verificationStatus === 'approved' && <ShieldCheck className="h-3.5 w-3.5" />}
                    {PROFILE_BADGE_LABEL[profile.verificationStatus]}
                  </span>
                </div>
                {profile.verificationStatus === 'approved' && (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Your caregiver profile is verified. New visit requests appear on the right with Accept &amp; Decline buttons.
                  </p>
                )}

                {profile.verificationStatus === 'rejected' && profile.rejectionReason && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">
                    <div className="text-[10px] font-extrabold uppercase tracking-wide text-rose-600">Admin Feedback</div>
                    <div className="mt-0.5">{profile.rejectionReason}</div>
                  </div>
                )}

                {profile.verificationStatus !== 'approved' ? (
                  <div className="mt-4 space-y-3">
                    <p className="text-xs leading-relaxed text-slate-600">
                      {profile.verificationStatus === 'rejected'
                        ? 'Please address the Admin feedback and upload replacement KYC document(s) to get verified.'
                        : profile.verificationStatus === 'suspended'
                          ? 'Your account is currently suspended. Contact our support team for assistance.'
                          : t('pendingApproval')}
                    </p>
                    <Link
                      to={profile.verificationStatus === 'rejected' ? '/carer/onboarding?step=docs' : '/carer/onboarding'}
                      className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-extrabold text-white ${
                        profile.verificationStatus === 'rejected' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-brand-600 hover:bg-brand-700'
                      }`}
                    >
                      {profile.verificationStatus === 'rejected' ? 'Fix KYC & Re-upload Docs' : 'Manage profile & KYC docs'}
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                ) : (
                  <div className="mt-4 space-y-3">
                    <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                      <span className={`h-3 w-3 rounded-full ${profile.isOnline ? 'bg-emerald-500 ring-4 ring-emerald-500/20' : 'bg-slate-400'}`} />
                      <b className="text-sm text-slate-900">{profile.isOnline ? t('carerOnline') : t('carerOffline')}</b>
                    </div>

                    <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                        <MapPin className="h-3.5 w-3.5 text-brand-600" />
                        {liveLoc ? liveLoc.displayName : locStatus === 'detecting' ? 'Detecting GPS…' : 'GPS needed'}
                      </span>
                      <button type="button" onClick={() => detectLiveGps()} className="inline-flex items-center gap-1 font-bold text-brand-700 hover:underline">
                        <LocateFixed className="h-3.5 w-3.5" /> Refresh
                      </button>
                    </div>

                    <button
                      disabled={busy}
                      onClick={() => toggleOnline(!profile.isOnline)}
                      className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold transition ${
                        profile.isOnline
                          ? 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                          : 'bg-brand-600 text-white shadow-sm hover:bg-brand-700'
                      }`}
                    >
                      <Power className="h-4 w-4" /> {profile.isOnline ? t('goOffline') : t('goOnline')}
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-slate-50 p-3.5">
                    <div className="text-xs font-semibold text-slate-500">Visits done</div>
                    <div className="tnum mt-0.5 text-2xl font-extrabold text-slate-900">{profile.jobsCompleted}</div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3.5">
                    <div className="text-xs font-semibold text-slate-500">Service radius</div>
                    <div className="tnum mt-0.5 text-2xl font-extrabold text-slate-900">{profile.serviceRadiusKm} km</div>
                  </div>
                </div>
                {profile.services.length > 0 && (
                  <div className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-200 px-3.5">
                    {profile.services.map((s) => (
                      <div key={s.id} className="flex justify-between py-2.5 text-xs font-semibold">
                        <span className="text-slate-700">{s.name[lang]}</span>
                        <b className="tnum text-slate-900">{rupees(s.ratePaise)}/hr</b>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            {/* Right Requests, Active/Previous Jobs & Missed Offers */}
            <section className="space-y-4 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
                  <button
                    type="button"
                    onClick={() => setTab('requests')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                      tab === 'requests' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Bell className="h-3.5 w-3.5" /> Incoming ({offers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('jobs')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                      tab === 'jobs' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" /> My jobs ({jobs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('missed')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                      tab === 'missed' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" /> Timed out / Declined ({missedOrDeclined.length})
                  </button>
                </div>
                <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${wsConnected ? 'text-emerald-700' : 'text-amber-700'}`}>
                  <span className={`h-2 w-2 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                  {wsConnected ? 'Live · WebSocket' : 'Reconnecting…'}
                </span>
              </div>

              {tab === 'requests' && (
                profile.verificationStatus !== 'approved' ? (
                  <div className="space-y-4">
                    {/* Actionable KYC Verification Status & Document Feedback Card */}
                    <div className={`rounded-3xl border-2 bg-white p-6 shadow-xs ${
                      profile.verificationStatus === 'rejected'
                        ? 'border-rose-200'
                        : profile.verificationStatus === 'pending'
                          ? 'border-amber-200'
                          : 'border-slate-200'
                    }`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wide uppercase text-slate-500">
                            <FileText className="h-3.5 w-3.5 text-brand-600" /> KYC Verification Status
                          </div>
                          <h2 className="mt-1 text-lg font-extrabold text-slate-900">
                            {profile.verificationStatus === 'rejected'
                              ? 'Action needed — Admin requested updates on your KYC'
                              : profile.verificationStatus === 'pending'
                                ? 'Your KYC documents are under Admin review'
                                : profile.verificationStatus === 'suspended'
                                  ? 'Account suspended by Admin'
                                  : 'Complete KYC verification to start receiving visit requests'}
                          </h2>
                          {profile.submittedAt && profile.verificationStatus === 'pending' && (
                            <p className="mt-1 text-xs font-semibold text-slate-500">
                              Submitted on {formatDateTime(profile.submittedAt)} · This page updates live once reviewed.
                            </p>
                          )}
                        </div>
                        <Link
                          to="/carer/onboarding?step=docs"
                          className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold text-white ${
                            profile.verificationStatus === 'rejected' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-brand-600 hover:bg-brand-700'
                          }`}
                        >
                          {profile.verificationStatus === 'rejected' ? 'Fix & Resubmit KYC' : 'Upload / Manage Docs'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>

                      {profile.rejectionReason && ['rejected', 'suspended'].includes(profile.verificationStatus) && (
                        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
                          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                          <div>
                            <div className="text-[11px] font-extrabold uppercase tracking-wide text-rose-600">
                              Admin Feedback Reason
                            </div>
                            <div className="mt-0.5 text-sm font-bold">{profile.rejectionReason}</div>
                          </div>
                        </div>
                      )}

                      {/* Submitted Documents List with Live Status + Per-Doc Admin Feedback */}
                      <div className="mt-4">
                        <div className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                          Your Submitted KYC Documents ({profile.documents?.length ?? 0})
                        </div>
                        {(!profile.documents || profile.documents.length === 0) ? (
                          <div className="mt-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs font-semibold text-slate-500">
                            No KYC documents uploaded yet. Upload your Masked Aadhaar or PAN card to submit for verification.
                          </div>
                        ) : (
                          <div className="mt-2.5 space-y-2.5">
                            {profile.documents.map((d) => (
                              <div
                                key={d.id}
                                className={`rounded-2xl border p-3.5 ${
                                  d.status === 'rejected'
                                    ? 'border-rose-300 bg-rose-50/50'
                                    : d.status === 'approved'
                                      ? 'border-emerald-200 bg-emerald-50/40'
                                      : 'border-slate-200 bg-slate-50/80'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <b className="text-sm text-slate-900">
                                        {DOC_TYPE_LABELS[d.docType] ?? d.docType.toUpperCase()}
                                        {d.idLast4 ? ` (••••${d.idLast4})` : ''}
                                      </b>
                                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBadgeClass(d.status)}`}>
                                        {d.status === 'pending' ? 'Under review' : d.status}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 text-xs text-slate-500">{d.originalName}</div>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setPreviewDoc(d)}
                                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600"
                                    >
                                      <Eye className="h-3.5 w-3.5" /> View
                                    </button>
                                    {d.status === 'rejected' && (
                                      <Link
                                        to={`/carer/onboarding?step=docs&docType=${d.docType}`}
                                        className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-rose-700"
                                      >
                                        <RefreshCw className="h-3.5 w-3.5" /> Re-upload
                                      </Link>
                                    )}
                                  </div>
                                </div>
                                {d.status === 'rejected' && (
                                  <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-800">
                                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                    <span>Admin feedback: {d.rejectReason || 'Please upload a clearer replacement document.'}</span>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : offers.length === 0 ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center">
                    <p className="font-extrabold text-slate-900">No pending requests waiting right now</p>
                    <p className="mt-1 text-sm text-slate-500">
                      New bookings appear here with a <b>5-minute countdown</b> and <b>Accept / Decline</b> buttons.
                    </p>
                    {missedOrDeclined.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTab('missed')}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        <History className="h-3.5 w-3.5" /> View {missedOrDeclined.length} timed-out / past request{missedOrDeclined.length > 1 ? 's' : ''}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {offers.map((o) => {
                      const maxSec = o.isEmergency ? 120 : 300;
                      const pct = Math.min(100, Math.round((o.remainingSeconds / maxSec) * 100));
                      return (
                        <div key={o.offerId} className={`rounded-3xl border-2 bg-white p-6 shadow-md ${o.isEmergency ? 'border-rose-500' : 'border-brand-600'}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {o.isEmergency && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-extrabold text-rose-700">
                                  <Zap className="h-3.5 w-3.5" /> EMERGENCY
                                </span>
                              )}
                              <h3 className="text-lg font-extrabold text-slate-900">{o.service.name[lang]}</h3>
                            </div>
                            <span className="tnum inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs font-extrabold text-amber-800">
                              <Clock className="h-3.5 w-3.5" /> {formatCountdown(o.remainingSeconds)} left
                            </span>
                          </div>

                          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-gradient-to-r from-brand-600 to-amber-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                              <MapPin className="h-4 w-4 text-brand-600" /> {o.area}
                            </span>
                            <span className="tnum rounded-full bg-brand-50 px-3 py-1 text-xs font-extrabold text-brand-800">{o.distanceKm} km away</span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">
                            <span>{formatDateTime(o.startAt)} · {o.durationMin / 60} hrs · {o.paymentMode === 'cash' ? 'Cash' : 'Online (Test)'}</span>
                            {o.bookedFor === 'other' && o.recipientRelation && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 font-bold text-brand-700">
                                <Users className="h-3 w-3" /> Family booking · For {o.recipientRelation}
                              </span>
                            )}
                          </div>

                          <div className="mt-4 flex items-center justify-between rounded-2xl bg-brand-50/70 px-4 py-3">
                            <span className="text-xs font-bold text-brand-800">Your net earning (80%)</span>
                            <span className="tnum text-lg font-extrabold text-brand-800">{rupees(o.carerEarningPaise)}</span>
                          </div>

                          {o.notes && <p className="mt-3 text-xs text-slate-600"><b>Note:</b> {o.notes}</p>}

                          <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                            <Lock className="h-3.5 w-3.5" /> Full street address &amp; patient contact unlock immediately after you accept.
                          </div>

                          <div className="mt-5 flex gap-2.5">
                            <button disabled={busy} onClick={() => accept(o)} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 text-sm font-extrabold text-white shadow-sm hover:bg-brand-700">
                              <Check className="h-5 w-5" /> Accept visit
                            </button>
                            <button disabled={busy} onClick={() => reject(o)} className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-5 text-sm font-bold text-rose-700 hover:bg-rose-50">
                              <X className="h-4 w-4" /> Decline
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {tab === 'jobs' && (
                <div className="space-y-5">
                  <div>
                    <h3 className="mb-2.5 text-xs font-extrabold tracking-wider text-slate-600 uppercase">
                      Live &amp; Upcoming Jobs ({liveJobs.length})
                    </h3>
                    {liveJobs.length === 0 ? (
                      <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-6 text-center text-sm text-slate-500">
                        No active accepted jobs right now.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {liveJobs.map((j) => (
                          <Link key={j.id} to={`/carer/jobs/${j.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-white p-4 shadow-2xs transition hover:border-brand-500">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <b className="text-sm text-slate-900">{j.service.name[lang]}</b>
                                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${statusBadgeClass(j.status)}`}>{STATUS_LABELS[j.status] ?? j.status}</span>
                              </div>
                              <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold text-slate-500">
                                <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5 text-brand-600" /> {formatDateTime(j.startAt)}</span>
                                <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-brand-600" /> {j.address.area}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <b className="tnum text-sm text-brand-700">{rupees(j.pricing.carerEarningPaise)}</b>
                              <ChevronRight className="h-4 w-4 text-slate-400" />
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="mb-2.5 text-xs font-extrabold tracking-wider text-slate-500 uppercase">
                      Previous Jobs ({pastJobs.length})
                    </h3>
                    {pastJobs.length === 0 ? (
                      <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-6 text-center text-sm text-slate-500">
                        Completed and cancelled visits will appear here.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {pastJobs.map((j) => (
                          <Link key={j.id} to={`/carer/jobs/${j.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-slate-300">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <b className="text-sm text-slate-900">{j.service.name[lang]}</b>
                                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${statusBadgeClass(j.status)}`}>{STATUS_LABELS[j.status] ?? j.status}</span>
                              </div>
                              <div className="mt-1 text-xs text-slate-500">{formatDateTime(j.startAt)} · {j.address.area}</div>
                            </div>
                            <div className="flex items-center gap-2">
                              <b className="tnum text-sm text-slate-700">{rupees(j.pricing.carerEarningPaise)}</b>
                              <ChevronRight className="h-4 w-4 text-slate-400" />
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'missed' && (
                missedOrDeclined.length === 0 ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    No timed-out or declined requests.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {missedOrDeclined.map((o) => (
                      <div key={o.offerId} className="rounded-2xl border border-slate-200 bg-white p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <b className="text-sm text-slate-900">{o.service.name[lang]}</b>
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                            {o.offerStatus === 'expired' ? 'Timed out · Moved to next caregiver' : o.offerStatus === 'rejected' ? 'Declined' : 'Cancelled'}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {o.area} ({o.distanceKm} km)</span>
                          <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" /> {formatDateTime(o.startAt)} ({o.durationMin / 60}h)</span>
                        </div>
                        <div className="mt-2 text-[11px] text-slate-400">
                          Sent at {formatDateTime(o.offeredAt)} · Est. earning {rupees(o.carerEarningPaise)}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}
            </section>
          </div>
        )}
      </main>
      <DocumentPreviewModal
        doc={previewDoc}
        filePath={previewDoc ? `/carer/documents/${previewDoc.id}/file` : null}
        onClose={() => setPreviewDoc(null)}
      />
    </div>
  );
}
