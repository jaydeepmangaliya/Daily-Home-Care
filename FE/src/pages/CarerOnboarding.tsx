import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, AlertTriangle, ArrowLeft, ArrowRight, Award, Briefcase, Camera, Check,
  CheckCircle2, Eye, FileText, LocateFixed, Lock, MapPin, Plus, RefreshCw, ShieldCheck,
  Sparkles, Trash2, Upload, User, Wrench,
} from 'lucide-react';
import { api, apiUpload, tokens } from '../api';
import { CarerPublicProfileCard, type PublicCarerSkill } from '../components/CarerPublicProfileCard';
import { DOC_TYPE_LABELS, DocumentPreviewModal, type KycDocItem } from '../components/DocumentViewer';
import { Header } from '../components/Header';
import { SquarePhotoCropModal } from '../components/SquarePhotoCropModal';
import { useI18n } from '../i18n';
import { useLiveLocation } from '../location';
import { useRealtimeEvent, useRealtimeStatus } from '../realtime';
import { formatDateTime, statusBadgeClass } from '../utils';

interface CatalogService {
  id: number; code: string; name: { en: string; hi: string; gu: string };
  minRatePaise: number; maxRatePaise: number;
}

interface PastRoleDraft {
  title: string;
  placeType: 'hospital' | 'clinic' | 'home_care' | 'nursing_home' | 'ngo' | 'other';
  years: number;
}

interface QualificationDraft {
  id?: number;
  name: string;
  institute: string;
  year: number;
  verified?: boolean;
  rejectReason?: string | null;
}

interface ReferenceDraft {
  name: string;
  phone: string;
  relation: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LANG_OPTIONS = [
  ['gu', 'ગુજરાતી'],
  ['hi', 'हिन्दी'],
  ['en', 'English'],
  ['mr', 'मराठी'],
  ['pa', 'ਪੰਜਾਬੀ'],
] as const;

type DocType = 'aadhaar' | 'pan' | 'certificate' | 'police' | 'photo';
const VALID_DOC_TYPES: DocType[] = ['aadhaar', 'pan', 'certificate', 'police', 'photo'];

function toShortName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Caregiver';
  return parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0];
}

export default function CarerOnboarding() {
  const { lang, t } = useI18n();
  const { location: liveLoc, status: locStatus, detectLiveGps } = useLiveLocation();
  const wsConnected = useRealtimeStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  const uploadFormRef = useRef<HTMLFormElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const stepInitializedRef = useRef(false);

  const paramStep = Number(searchParams.get('step'));
  const [step, setStep] = useState<number>(paramStep >= 1 && paramStep <= 5 ? paramStep : 1);
  const [profile, setProfile] = useState<any>(null);
  const [catalog, setCatalog] = useState<CatalogService[]>([]);
  const [allSkills, setAllSkills] = useState<PublicCarerSkill[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Step 1: Photo & Basics
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<'female' | 'male' | 'other'>('female');
  const [dob, setDob] = useState('');
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [serviceAreaName, setServiceAreaName] = useState('');
  const [radiusKm, setRadiusKm] = useState(8);
  const [homeLat, setHomeLat] = useState<number | null>(null);
  const [homeLng, setHomeLng] = useState<number | null>(null);
  const [homeLabel, setHomeLabel] = useState('');
  const [emergencyContact, setEmergencyContact] = useState<ReferenceDraft>({ name: '', phone: '', relation: '' });
  const [references, setReferences] = useState<ReferenceDraft[]>([]);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [ownPhotoUrl, setOwnPhotoUrl] = useState<string | null>(null);

  // Step 2: Experience, Skills, Qualifications & Languages
  const [experienceYears, setExperienceYears] = useState(2);
  const [selectedSkillIds, setSelectedSkillIds] = useState<number[]>([]);
  const [pastRoles, setPastRoles] = useState<PastRoleDraft[]>([]);
  const [qualifications, setQualifications] = useState<QualificationDraft[]>([]);
  const [languages, setLanguages] = useState<string[]>(['gu', 'hi']);

  // Step 3: Services, Rates & Schedule
  const [svcRates, setSvcRates] = useState<Record<number, { enabled: boolean; rupees: number }>>({});
  const [days, setDays] = useState<Record<number, { enabled: boolean; start: string; end: string }>>(() =>
    Object.fromEntries(DAYS.map((_, i) => [i, { enabled: i >= 1 && i <= 6, start: '08:00', end: '20:00' }])),
  );

  // Step 4: DPDP Consent & Documents
  const [dpdpConsentGiven, setDpdpConsentGiven] = useState(false);
  const paramDocType = searchParams.get('docType') as DocType | null;
  const [docType, setDocType] = useState<DocType>(
    paramDocType && VALID_DOC_TYPES.includes(paramDocType) ? paramDocType : 'aadhaar',
  );
  const [idLast4, setIdLast4] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewDoc, setPreviewDoc] = useState<KycDocItem | null>(null);

  const loadOwnPhoto = useCallback(async (hasPhoto: boolean) => {
    if (!hasPhoto) {
      setOwnPhotoUrl(null);
      return;
    }
    try {
      const token = tokens.access;
      const res = await fetch('/api/v1/carer/photo?size=full', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return;
      const blob = await res.blob();
      setOwnPhotoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
    } catch {
      // ignore preview fetch errors
    }
  }, []);

  const load = useCallback(async () => {
    const [svcRes, profRes, skillRes] = await Promise.all([
      api('/services', { auth: false }),
      api('/carer/profile'),
      api('/carer/skills'),
    ]);
    const list: CatalogService[] = svcRes.data;
    setCatalog(list);
    setAllSkills(skillRes.data ?? []);
    const p = profRes.data;
    setProfile(p);

    const rateInit: Record<number, { enabled: boolean; rupees: number }> = {};
    for (const s of list) {
      const existing = p?.services?.find((x: any) => x.id === s.id);
      rateInit[s.id] = {
        enabled: !!existing,
        rupees: existing ? Math.round(existing.ratePaise / 100) : Math.round(s.minRatePaise / 100),
      };
    }
    setSvcRates(rateInit);

    if (p) {
      setFullName(p.fullName ?? '');
      setGender(p.gender ?? 'female');
      setDob(p.dob ?? '');
      setHeadline(p.pendingHeadline ?? p.headline ?? '');
      setBio(p.pendingBio ?? p.bio ?? '');
      setServiceAreaName(p.serviceAreaName ?? '');
      setExperienceYears(p.experienceYears ?? 0);
      setRadiusKm(p.serviceRadiusKm ?? 8);
      setSelectedSkillIds((p.skills ?? []).map((s: any) => s.id));
      setPastRoles((p.pastRoles ?? []).map((r: any) => ({
        title: r.title,
        placeType: r.placeType || 'home_care',
        years: Number(r.years || 1),
      })));
      setQualifications((p.qualifications ?? []).map((q: any) => ({
        id: q.id,
        name: q.name,
        institute: q.institute,
        year: Number(q.year || new Date().getFullYear()),
        verified: Boolean(q.verified),
        rejectReason: q.rejectReason ?? null,
      })));
      if (p.languages?.length) setLanguages(p.languages);
      if (p.emergencyContact) setEmergencyContact(p.emergencyContact);
      if (Array.isArray(p.references)) setReferences(p.references);
      if (p.homeLat != null && p.homeLng != null) {
        setHomeLat(Number(p.homeLat));
        setHomeLng(Number(p.homeLng));
        api('/location/reverse', { query: { lat: p.homeLat, lng: p.homeLng }, auth: false })
          .then((r) => {
            setHomeLabel(r.data.displayName);
            if (!p.serviceAreaName && r.data.displayName) setServiceAreaName(r.data.displayName.slice(0, 80));
          })
          .catch(() => { });
      }
      if (p.availability?.length) {
        const nextDays = Object.fromEntries(DAYS.map((_, i) => [i, { enabled: false, start: '08:00', end: '20:00' }]));
        for (const sl of p.availability) nextDays[sl.weekday] = { enabled: true, start: sl.startTime, end: sl.endTime };
        setDays(nextDays);
      }
      if ((p.documents?.length ?? 0) > 0 || p.hasPhoto) {
        setDpdpConsentGiven(true);
      }
      loadOwnPhoto(Boolean(p.hasPhoto));

      // Resume where they left off if no explicit ?step= in URL
      if (!stepInitializedRef.current && !searchParams.get('step') && p.onboardingStep >= 1 && p.onboardingStep <= 5) {
        setStep(p.onboardingStep);
      }
      stepInitializedRef.current = true;
    }
  }, [loadOwnPhoto, searchParams]);

  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  useRealtimeEvent((ev) => {
    if (ev.type === 'kyc.updated' || ev.type === 'connected') {
      load().catch(() => { });
      if (ev.type === 'kyc.updated' && ev.status === 'approved') {
        setMsg(ev.note || 'Approved by Admin! You can now go Online when your profile is 100% complete.');
      } else if (ev.type === 'kyc.updated' && ev.status === 'rejected') {
        setMsg('');
        setError(ev.note ? `Admin feedback: ${ev.note}` : 'Admin requested updates. Please check feedback below.');
      }
    }
  });

  useEffect(() => {
    if (homeLat === null && liveLoc) {
      setHomeLat(liveLoc.lat);
      setHomeLng(liveLoc.lng);
      setHomeLabel(liveLoc.displayName);
      if (!serviceAreaName && liveLoc.displayName) setServiceAreaName(liveLoc.displayName.slice(0, 80));
    }
  }, [homeLat, liveLoc, serviceAreaName]);

  function changeStep(next: number) {
    setStep(next);
    setError('');
    setMsg('');
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('step', String(next));
    setSearchParams(nextParams, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function pickLiveHomeLocation() {
    const loc = await detectLiveGps();
    if (loc) {
      setHomeLat(loc.lat);
      setHomeLng(loc.lng);
      setHomeLabel(loc.displayName);
      if (!serviceAreaName && loc.displayName) setServiceAreaName(loc.displayName.slice(0, 80));
    }
  }

  async function run(fn: () => Promise<any>, okText: string, nextStep?: number) {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await fn();
      await load();
      setMsg(okText);
      if (nextStep) changeStep(nextStep);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function buildProfilePayload(targetStep: number) {
    const validRefs = references.filter((r) => r.name.trim() && r.phone.trim());
    const validEmg = emergencyContact.name.trim() && emergencyContact.phone.trim() ? emergencyContact : null;
    const validRoles = pastRoles.filter((r) => r.title.trim());
    const validQuals = qualifications.filter((q) => q.name.trim() && q.institute.trim());
    return {
      fullName: fullName.trim() || 'Caregiver',
      gender,
      dob: dob.trim() || null,
      headline: headline.trim() || undefined,
      bio: bio.trim(),
      serviceAreaName: serviceAreaName.trim() || homeLabel.slice(0, 80) || undefined,
      experienceYears: Math.max(0, Math.min(40, Number(experienceYears) || 0)),
      homeLat: homeLat ?? 22.3039,
      homeLng: homeLng ?? 70.8022,
      serviceRadiusKm: radiusKm,
      languages,
      skillIds: selectedSkillIds,
      pastRoles: validRoles,
      qualifications: validQuals,
      references: validRefs,
      emergencyContact: validEmg,
      onboardingStep: targetStep,
    };
  }

  async function handlePhotoCropped(croppedFile: File) {
    setCropFile(null);
    const fd = new FormData();
    fd.append('file', croppedFile);
    await run(async () => {
      if (!dpdpConsentGiven) {
        await api('/me/consents', { method: 'POST', body: { type: 'privacy', version: '2026-01', granted: true } }).catch(() => { });
        setDpdpConsentGiven(true);
      }
      await apiUpload('/carer/photo', fd);
    }, 'Photo uploaded (800×800, EXIF stripped) and saved to your profile!');
  }

  async function saveStep1(e: React.FormEvent) {
    e.preventDefault();
    if (homeLat === null || homeLng === null) return setError('Please tap "Use live GPS" to set your home base area.');
    await run(
      () => api('/carer/profile', { method: 'PUT', body: buildProfilePayload(2) }),
      'Basics saved!',
      2,
    );
  }

  async function saveStep2(e: React.FormEvent) {
    e.preventDefault();
    if (languages.length === 0) return setError('Select at least 1 language.');
    await run(
      () => api('/carer/profile', { method: 'PUT', body: buildProfilePayload(3) }),
      'Experience, skills & languages saved!',
      3,
    );
  }

  async function saveStep3(e: React.FormEvent) {
    e.preventDefault();
    const chosen = Object.entries(svcRates)
      .filter(([, v]) => v.enabled)
      .map(([id, v]) => ({ serviceId: Number(id), hourlyRatePaise: Math.round(v.rupees * 100) }));
    if (chosen.length === 0) return setError('Select at least one service.');
    const slots = Object.entries(days)
      .filter(([, v]) => v.enabled)
      .map(([wd, v]) => ({ weekday: Number(wd), startTime: v.start, endTime: v.end }));
    if (slots.length === 0) return setError('Select at least one working day.');
    await run(async () => {
      await api('/carer/services', { method: 'PUT', body: { services: chosen } });
      await api('/carer/availability', { method: 'PUT', body: { slots } });
      await api('/carer/profile', { method: 'PUT', body: buildProfilePayload(4) });
    }, 'Services & schedule saved!', 4);
  }

  async function acceptDpdpConsent() {
    await run(async () => {
      await api('/me/consents', { method: 'POST', body: { type: 'privacy', version: '2026-01', granted: true } });
      setDpdpConsentGiven(true);
    }, 'DPDP privacy consent recorded. You can now upload your verification documents.');
  }

  async function uploadDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!dpdpConsentGiven) return setError('Please agree to the DPDP privacy consent above before uploading.');
    if (!file) return setError('Choose a JPG, PNG, WebP, or PDF file.');
    const fd = new FormData();
    fd.append('docType', docType);
    if (idLast4.trim()) fd.append('idLast4', idLast4.trim());
    fd.append('file', file);
    await run(async () => {
      await apiUpload('/carer/documents', fd);
      setFile(null);
      setIdLast4('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }, `${DOC_TYPE_LABELS[docType]} uploaded securely.`);
  }

  function startReplacementUpload(type: string) {
    const safeType: DocType = VALID_DOC_TYPES.includes(type as DocType) ? (type as DocType) : 'aadhaar';
    setDocType(safeType);
    setFile(null);
    setIdLast4('');
    changeStep(4);
    setTimeout(() => {
      uploadFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      fileInputRef.current?.focus();
    }, 60);
  }

  const docs: KycDocItem[] = profile?.documents ?? [];
  const rejectedDocs = docs.filter((d) => d.status === 'rejected');
  const hasValidGovtId = docs.some((d) => (d.docType === 'aadhaar' || d.docType === 'pan') && d.status !== 'rejected');
  const hasValidCertificate = docs.some((d) => d.docType === 'certificate' && d.status !== 'rejected');
  const completeness = profile?.completeness ?? { score: 0, maxScore: 100, isComplete: false, breakdown: {}, tips: [] };
  const lockedDocForSelected = docs.find((d) => d.docType === docType && (d.status === 'pending' || d.status === 'approved'));
  const isSelectedDocLocked = !!lockedDocForSelected;

  const selectedSkillObjects = allSkills.filter((sk) => selectedSkillIds.includes(sk.id));
  const selectedServiceObjects = catalog
    .filter((s) => svcRates[s.id]?.enabled)
    .map((s) => ({ id: s.id, code: s.code, name: s.name, ratePaise: Math.round((svcRates[s.id]?.rupees ?? 0) * 100) }));

  const enabledDayNames = DAYS.filter((_, i) => days[i]?.enabled);
  const firstEnabledDay = Object.values(days).find((d) => d.enabled);
  const previewAvailSummary = enabledDayNames.length && firstEnabledDay
    ? `${enabledDayNames.length === 7 ? 'Daily' : enabledDayNames.join(', ')} · ${firstEnabledDay.start}–${firstEnabledDay.end}`
    : null;

  const stepsMeta = [
    { n: 1, label: t('stepPhotoBasics'), icon: User },
    { n: 2, label: t('stepExpSkills'), icon: Briefcase },
    { n: 3, label: t('stepServicesRates'), icon: Wrench },
    { n: 4, label: t('stepDocuments'), icon: FileText },
    { n: 5, label: t('stepPreviewSubmit'), icon: Eye },
  ];

  return (
    <div className="min-h-screen bg-[#f6f9f8] pb-16">
      <Header showLogout />
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        {/* Title & Live Status */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('carerOnboardingTitle')}</h1>
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${wsConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
                {wsConnected ? 'Live sync' : 'Connecting…'}
              </span>
            </div>
            <p className="mt-1 text-base text-slate-600">
              Complete all 5 steps to publish your verified caregiver profile card.
            </p>
          </div>
          {profile && (
            <span className={`inline-flex items-center gap-1 rounded-full border px-3.5 py-1.5 text-xs font-extrabold ${statusBadgeClass(profile.verificationStatus)}`}>
              {profile.verificationStatus === 'approved' && <ShieldCheck className="h-4 w-4" />}
              {profile.verificationStatus === 'rejected' ? 'ACTION NEEDED' : String(profile.verificationStatus).toUpperCase()}
            </span>
          )}
        </div>

        {/* Profile Completeness Meter */}
        <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Sparkles className="h-5 w-5 text-brand-600" />
              <span>{t('profileCompleteness')}</span>
            </div>
            <span className={`tnum rounded-full px-3 py-1 text-sm font-extrabold ${completeness.isComplete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
              {completeness.score}% / 100%
            </span>
          </div>
          <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all duration-300 ${completeness.isComplete ? 'bg-emerald-500' : 'bg-brand-600'}`}
              style={{ width: `${completeness.score}%` }}
            />
          </div>
          {completeness.tips?.length > 0 ? (
            <ul className="mt-3 space-y-1 text-sm text-slate-600">
              {completeness.tips.slice(0, 3).map((tip: string) => (
                <li key={tip} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          ) : completeness.isComplete ? (
            <p className="mt-2 text-sm font-bold text-emerald-700">
              Your profile is 100% complete! Once admin approves your KYC, you can go Online.
            </p>
          ) : (
            <p className="mt-2 text-sm font-medium text-slate-600">
              Complete the 5 steps below (photo, bio, skills, experience, qualifications, languages, and services) to reach 100%.
            </p>
          )}
        </div>

        {/* Rejection / Moderation Feedback */}
        {(profile?.verificationStatus === 'rejected' || rejectedDocs.length > 0 || profile?.photoRejectReason || profile?.bioRejectReason) && (
          <div className="mt-4 rounded-2xl border-2 border-rose-200 bg-rose-50 p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1 space-y-2">
                <h2 className="text-base font-extrabold text-rose-900">Admin Feedback — Action Needed</h2>
                {profile?.rejectionReason && <p className="rounded-xl bg-white p-3 text-sm font-bold text-rose-800">“{profile.rejectionReason}”</p>}
                {profile?.photoRejectReason && <p className="rounded-xl bg-white p-3 text-sm font-bold text-rose-800">Photo: {profile.photoRejectReason}</p>}
                {profile?.bioRejectReason && <p className="rounded-xl bg-white p-3 text-sm font-bold text-rose-800">Headline/Bio: {profile.bioRejectReason}</p>}
                {rejectedDocs.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3">
                    <span className="text-sm font-bold text-rose-800">
                      {DOC_TYPE_LABELS[d.docType] ?? d.docType}: {d.rejectReason || 'Please upload a clearer copy.'}
                    </span>
                    <button type="button" onClick={() => startReplacementUpload(d.docType)} className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-rose-600 px-3 text-sm font-bold text-white">
                      <RefreshCw className="h-4 w-4" /> Replace
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {profile?.verificationStatus === 'approved' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <div className="flex items-center gap-2 text-base font-bold text-emerald-900">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
              <span>Your KYC is verified!</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {profile.slug && (
                <a
                  href={`/c/${profile.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-4 text-sm font-extrabold text-emerald-800 hover:bg-emerald-100/60"
                >
                  Open My Website ↗
                </a>
              )}
              <Link to="/carer" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-700">
                Go to Dashboard <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-base font-bold text-rose-700">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /> <span>{error}</span>
          </div>
        )}
        {msg && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-base font-bold text-brand-800">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> <span>{msg}</span>
          </div>
        )}

        {/* 5-Step Progress Bar & Navigation Pills (flexible width for EN/HI/GU) */}
        <div className="mt-5 flex flex-wrap gap-2">
          {stepsMeta.map((s) => {
            const Icon = s.icon;
            const active = step === s.n;
            return (
              <button
                key={s.n}
                type="button"
                onClick={() => changeStep(s.n)}
                className={`inline-flex min-h-12 flex-1 basis-[calc(50%-0.5rem)] items-center justify-center gap-1.5 rounded-2xl border-2 px-3 py-2 text-sm font-extrabold transition sm:basis-auto ${active
                  ? 'border-brand-600 bg-brand-600 text-white shadow-xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300'
                  }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="text-center leading-tight">{s.label}</span>
              </button>
            );
          })}
        </div>

        {/* STEP 1: PHOTO & BASICS */}
        {step === 1 && (
          <form className="mt-5 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" onSubmit={saveStep1}>
            <h2 className="text-xl font-extrabold text-slate-900">{t('stepPhotoBasics')}</h2>

            {/* Square Photo Upload */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border-2 border-slate-200 bg-white">
                  {ownPhotoUrl ? (
                    <img src={ownPhotoUrl} alt="Your profile photo" className="h-full w-full object-cover" />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-slate-400">
                      <Camera className="h-8 w-8" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-slate-900">Profile Photo (Square)</span>
                    {profile?.photoStatus && profile.photoStatus !== 'none' && (
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold uppercase ${statusBadgeClass(profile.photoStatus)}`}>
                        {profile.photoStatus}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-600">
                    JPG/PNG, max 5 MB, at least 400×400 px. Saved directly to your profile — visible to patients once your KYC is approved.
                  </p>
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-slate-900 px-4 text-base font-bold text-white hover:bg-brand-700"
                  >
                    <Camera className="h-5 w-5" /> {ownPhotoUrl ? 'Change & Crop Photo' : 'Upload & Crop Photo'}
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setCropFile(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Public Headline + Bio with Live Counters */}
            {profile?.verificationStatus === 'approved' && (profile?.pendingBio || profile?.pendingHeadline) && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-sm font-bold text-amber-900">
                Your latest headline/bio edit is pending admin review. Your previous approved version stays live until approved.
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="hl" className="text-sm font-bold text-slate-700">Public Headline (shown on search cards)</label>
                <span className={`tnum text-xs font-bold ${headline.length > 60 ? 'text-rose-600' : 'text-slate-500'}`}>{headline.length}/60</span>
              </div>
              <input
                id="hl"
                maxLength={60}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g. Gentle elderly care & post-surgery helper"
                className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium focus:border-brand-600 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bio" className="text-sm font-bold text-slate-700">Short Bio (no phone numbers, emails, links, or UPI)</label>
                <span className={`tnum text-xs font-bold ${bio.length > 300 ? 'text-rose-600' : 'text-slate-500'}`}>{bio.length}/300</span>
              </div>
              <textarea
                id="bio"
                rows={4}
                maxLength={300}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Describe your care experience, strengths, and how you support patients at home."
                className="mt-1.5 w-full rounded-xl border border-slate-300 p-3.5 text-base font-medium focus:border-brand-600 focus:outline-none"
              />
            </div>

            {/* Service Area & Home Base GPS */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="area" className="block text-sm font-bold text-slate-700">Public Service Area (area name only)</label>
                <input
                  id="area"
                  maxLength={80}
                  value={serviceAreaName}
                  onChange={(e) => setServiceAreaName(e.target.value)}
                  placeholder="e.g. Kalawad Road, Rajkot"
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium"
                />
              </div>
              <div>
                <div className="flex justify-between text-sm font-bold text-slate-700">
                  <span>Travel Radius</span>
                  <span className="tnum text-brand-700">{radiusKm} km</span>
                </div>
                <input type="range" min={2} max={50} value={Math.min(50, Math.max(2, radiusKm))} onChange={(e) => setRadiusKm(Number(e.target.value))} className="mt-4 w-full accent-brand-600" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <MapPin className="h-4 w-4 shrink-0 text-brand-600" />
                <span>{homeLabel || (homeLat !== null && homeLng !== null ? `${homeLat.toFixed(4)}, ${homeLng.toFixed(4)}` : 'GPS location not set')}</span>
              </div>
              <button
                type="button"
                onClick={pickLiveHomeLocation}
                disabled={locStatus === 'detecting'}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                <LocateFixed className="h-4 w-4" /> {locStatus === 'detecting' ? 'Detecting…' : 'Use live GPS'}
              </button>
            </div>

            {/* Private Admin-Only Personal Details */}
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-800">
                <Lock className="h-4 w-4 text-slate-500" />
                <span>Private Details (Admin verification only — never shown to patients)</span>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="fn" className="block text-sm font-bold text-slate-700">Full Legal Name (matches ID)</label>
                  <input id="fn" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Meena Patel" className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-semibold" />
                </div>
                <div>
                  <label htmlFor="gen" className="block text-sm font-bold text-slate-700">Gender</label>
                  <select id="gen" value={gender} onChange={(e) => setGender(e.target.value as any)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold">
                    <option value="female">Female</option><option value="male">Male</option><option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="dob" className="block text-sm font-bold text-slate-700">Date of Birth</label>
                  <input id="dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium" />
                </div>
                <div>
                  <label htmlFor="emgName" className="block text-sm font-bold text-slate-700">Emergency Contact Name</label>
                  <input id="emgName" value={emergencyContact.name} onChange={(e) => setEmergencyContact({ ...emergencyContact, name: e.target.value })} placeholder="Family member name" className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium" />
                </div>
                <div>
                  <label htmlFor="emgPhone" className="block text-sm font-bold text-slate-700">Emergency Contact Phone</label>
                  <input id="emgPhone" value={emergencyContact.phone} onChange={(e) => setEmergencyContact({ ...emergencyContact, phone: e.target.value })} placeholder="+91 98765 43210" className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium" />
                </div>
                <div>
                  <label htmlFor="emgRel" className="block text-sm font-bold text-slate-700">Relation</label>
                  <input id="emgRel" value={emergencyContact.relation} onChange={(e) => setEmergencyContact({ ...emergencyContact, relation: e.target.value })} placeholder="e.g. Spouse / Brother" className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium" />
                </div>
              </div>

              {/* References (max 2) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-700">Personal References ({references.length}/2)</span>
                  {references.length < 2 && (
                    <button
                      type="button"
                      onClick={() => setReferences([...references, { name: '', phone: '', relation: '' }])}
                      className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700"
                    >
                      <Plus className="h-4 w-4" /> Add reference
                    </button>
                  )}
                </div>
                {references.map((ref, idx) => (
                  <div key={idx} className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3">
                    <input value={ref.name} onChange={(e) => setReferences(references.map((r, i) => i === idx ? { ...r, name: e.target.value } : r))} placeholder="Reference name" className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm" />
                    <input value={ref.phone} onChange={(e) => setReferences(references.map((r, i) => i === idx ? { ...r, phone: e.target.value } : r))} placeholder="Phone number" className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm" />
                    <div className="flex gap-2">
                      <input value={ref.relation} onChange={(e) => setReferences(references.map((r, i) => i === idx ? { ...r, relation: e.target.value } : r))} placeholder="Relation" className="min-h-11 flex-1 rounded-lg border border-slate-300 px-3 text-sm" />
                      <button type="button" onClick={() => setReferences(references.filter((_, i) => i !== idx))} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-rose-200 text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <button disabled={busy} className="min-h-12 w-full rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
              {t('saveAndContinue')}
            </button>
          </form>
        )}

        {/* STEP 2: EXPERIENCE, SKILLS, QUALIFICATIONS & LANGUAGES */}
        {step === 2 && (
          <form className="mt-5 space-y-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" onSubmit={saveStep2}>
            <h2 className="text-xl font-extrabold text-slate-900">{t('stepExpSkills')}</h2>

            {/* Experience Years */}
            <div>
              <label htmlFor="exp" className="block text-sm font-bold text-slate-700">Total Years of Care Experience (0–40)</label>
              <input
                id="exp"
                type="number"
                min={0}
                max={40}
                value={experienceYears}
                onChange={(e) => setExperienceYears(Math.max(0, Math.min(40, Number(e.target.value))))}
                className="tnum mt-1.5 min-h-12 w-36 rounded-xl border border-slate-300 px-3.5 text-base font-bold"
              />
            </div>

            {/* Languages (max 5) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-700">Languages Spoken</span>
                <span className="tnum text-xs font-bold text-slate-500">{languages.length}/5</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {LANG_OPTIONS.map(([code, label]) => {
                  const active = languages.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        if (active) setLanguages(languages.filter((x) => x !== code));
                        else if (languages.length < 5) setLanguages([...languages, code]);
                      }}
                      className={`min-h-12 rounded-full border-2 px-4 text-base font-bold transition ${active ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'
                        }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Skills (max 8 from fixed table) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-700">Care Skills (choose up to 8)</span>
                <span className="tnum text-xs font-bold text-slate-500">{selectedSkillIds.length}/8</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {allSkills.map((sk) => {
                  const active = selectedSkillIds.includes(sk.id);
                  const disabled = !active && selectedSkillIds.length >= 8;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        if (active) setSelectedSkillIds(selectedSkillIds.filter((id) => id !== sk.id));
                        else if (selectedSkillIds.length < 8) setSelectedSkillIds([...selectedSkillIds, sk.id]);
                      }}
                      className={`min-h-11 rounded-full border-2 px-3.5 text-sm font-bold transition ${active
                        ? 'border-brand-600 bg-brand-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-400 disabled:opacity-40'
                        }`}
                    >
                      {sk.name[lang] || sk.name.en}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Past Roles (max 3) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-700">Past Roles ({pastRoles.length}/3)</span>
                {pastRoles.length < 3 && (
                  <button
                    type="button"
                    onClick={() => setPastRoles([...pastRoles, { title: '', placeType: 'home_care', years: 1 }])}
                    className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-brand-300 bg-brand-50 px-3.5 text-sm font-bold text-brand-800"
                  >
                    <Plus className="h-4 w-4" /> Add past role
                  </button>
                )}
              </div>
              {pastRoles.map((r, idx) => (
                <div key={idx} className="grid gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3">
                  <input
                    maxLength={60}
                    value={r.title}
                    onChange={(e) => setPastRoles(pastRoles.map((x, i) => i === idx ? { ...x, title: e.target.value } : x))}
                    placeholder="Role title (e.g. Ward Nurse)"
                    className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 text-base"
                  />
                  <select
                    value={r.placeType}
                    onChange={(e) => setPastRoles(pastRoles.map((x, i) => i === idx ? { ...x, placeType: e.target.value as any } : x))}
                    className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 text-base"
                  >
                    <option value="home_care">Home Care</option>
                    <option value="hospital">Hospital</option>
                    <option value="clinic">Clinic</option>
                    <option value="nursing_home">Nursing Home</option>
                    <option value="ngo">NGO / Trust</option>
                    <option value="other">Other</option>
                  </select>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={r.years}
                      onChange={(e) => setPastRoles(pastRoles.map((x, i) => i === idx ? { ...x, years: Number(e.target.value) } : x))}
                      className="tnum min-h-12 w-24 rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                    />
                    <span className="text-sm font-semibold text-slate-600">yrs</span>
                    <button type="button" onClick={() => setPastRoles(pastRoles.filter((_, i) => i !== idx))} className="ml-auto grid h-11 w-11 place-items-center rounded-xl border border-rose-200 bg-white text-rose-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Qualifications (max 3) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-700">Qualifications &amp; Certificates ({qualifications.length}/3)</span>
                {qualifications.length < 3 && (
                  <button
                    type="button"
                    onClick={() => setQualifications([...qualifications, { name: '', institute: '', year: new Date().getFullYear() }])}
                    className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-brand-300 bg-brand-50 px-3.5 text-sm font-bold text-brand-800"
                  >
                    <Plus className="h-4 w-4" /> Add qualification
                  </button>
                )}
              </div>
              {qualifications.map((q, idx) => (
                <div key={idx} className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <input
                      maxLength={100}
                      value={q.name}
                      onChange={(e) => setQualifications(qualifications.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))}
                      placeholder="Certificate / Degree (e.g. GNM Nursing)"
                      className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 text-base"
                    />
                    <input
                      maxLength={120}
                      value={q.institute}
                      onChange={(e) => setQualifications(qualifications.map((x, i) => i === idx ? { ...x, institute: e.target.value } : x))}
                      placeholder="Institute name"
                      className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 text-base"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1970}
                        max={new Date().getFullYear() + 1}
                        value={q.year}
                        onChange={(e) => setQualifications(qualifications.map((x, i) => i === idx ? { ...x, year: Number(e.target.value) } : x))}
                        className="tnum min-h-12 w-28 rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                      />
                      <button type="button" onClick={() => setQualifications(qualifications.filter((_, i) => i !== idx))} className="ml-auto grid h-11 w-11 place-items-center rounded-xl border border-rose-200 bg-white text-rose-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {q.verified && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
                      <Award className="h-3.5 w-3.5" /> Admin Verified
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={() => changeStep(1)} className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 text-base font-bold text-slate-700">
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
              <button disabled={busy} className="min-h-12 flex-1 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
                {t('saveAndContinue')}
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: SERVICES, RATES & WEEKLY SCHEDULE */}
        {step === 3 && (
          <form className="mt-5 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" onSubmit={saveStep3}>
            <h2 className="text-xl font-extrabold text-slate-900">{t('stepServicesRates')}</h2>
            <p className="text-base text-slate-600">You keep <b>80%</b> of your hourly rate. Rates must stay within the allowed platform range.</p>

            <div className="space-y-3">
              {catalog.map((s) => {
                const st = svcRates[s.id] ?? { enabled: false, rupees: Math.round(s.minRatePaise / 100) };
                return (
                  <div key={s.id} className={`rounded-2xl border-2 p-4 transition ${st.enabled ? 'border-brand-600 bg-brand-50/50' : 'border-slate-200'}`}>
                    <label className="flex cursor-pointer items-center gap-3">
                      <input type="checkbox" checked={st.enabled} onChange={(e) => setSvcRates({ ...svcRates, [s.id]: { ...st, enabled: e.target.checked } })} className="h-6 w-6 accent-brand-600" />
                      <span className="flex-1 text-base font-bold text-slate-900">
                        {s.name[lang]} <span className="tnum font-medium text-slate-500">(₹{s.minRatePaise / 100}–₹{s.maxRatePaise / 100}/hr)</span>
                      </span>
                    </label>
                    {st.enabled && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 pl-9">
                        <span className="text-sm font-bold text-slate-600">Your rate (₹/hr):</span>
                        <input
                          type="number"
                          min={s.minRatePaise / 100}
                          max={s.maxRatePaise / 100}
                          value={st.rupees}
                          onChange={(e) => setSvcRates({ ...svcRates, [s.id]: { ...st, rupees: Number(e.target.value) } })}
                          className="tnum min-h-12 w-32 rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="border-t border-slate-200 pt-5">
              <h3 className="text-lg font-extrabold text-slate-900">Weekly Availability (IST)</h3>
              <div className="mt-3 space-y-2.5">
                {DAYS.map((dayName, idx) => {
                  const d = days[idx];
                  return (
                    <div key={dayName} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <label className="flex min-w-24 cursor-pointer items-center gap-2.5 text-base font-bold text-slate-900">
                        <input type="checkbox" checked={d.enabled} onChange={(e) => setDays({ ...days, [idx]: { ...d, enabled: e.target.checked } })} className="h-5 w-5 accent-brand-600" />
                        {dayName}
                      </label>
                      {d.enabled ? (
                        <div className="flex items-center gap-2">
                          <input type="time" value={d.start} onChange={(e) => setDays({ ...days, [idx]: { ...d, start: e.target.value } })} className="min-h-11 rounded-xl border border-slate-300 bg-white px-2.5 text-base font-semibold" />
                          <span className="text-xs font-bold text-slate-400">to</span>
                          <input type="time" value={d.end} onChange={(e) => setDays({ ...days, [idx]: { ...d, end: e.target.value } })} className="min-h-11 rounded-xl border border-slate-300 bg-white px-2.5 text-base font-semibold" />
                        </div>
                      ) : (
                        <span className="text-sm font-semibold text-slate-400">Day off</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={() => changeStep(2)} className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 text-base font-bold text-slate-700">
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
              <button disabled={busy} className="min-h-12 flex-1 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
                {t('saveAndContinue')}
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: DOCUMENTS + DPDP CONSENT */}
        {step === 4 && (
          <div className="mt-5 space-y-4">
            {/* DPDP Privacy Consent Gate */}
            {!dpdpConsentGiven ? (
              <div className="rounded-3xl border-2 border-brand-200 bg-white p-6 shadow-sm">
                <div className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                  <ShieldCheck className="h-6 w-6 text-brand-600" />
                  <span>{t('dpdpConsentTitle')}</span>
                </div>
                <p className="mt-3 text-base leading-relaxed text-slate-700">{t('dpdpConsentBody')}</p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="button" onClick={() => changeStep(3)} className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 text-base font-bold text-slate-700">
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={acceptDpdpConsent}
                    className="min-h-12 flex-1 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white hover:bg-brand-700"
                  >
                    {t('dpdpConsentAgree')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <form ref={uploadFormRef} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" onSubmit={uploadDoc}>
                  <h2 className="text-xl font-extrabold text-slate-900">{t('stepDocuments')}</h2>
                  <p className="text-base text-slate-600">
                    Upload a <b>masked</b> Aadhaar copy (hide the first 8 digits) and your care certificate. Stored privately with signed access.
                  </p>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="dt" className="block text-sm font-bold text-slate-700">Document Type</label>
                      <select id="dt" value={docType} onChange={(e) => { setDocType(e.target.value as DocType); setFile(null); }} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold">
                        <option value="aadhaar">Masked Aadhaar (Required)</option>
                        <option value="pan">PAN Card (Required)</option>
                        <option value="certificate">Care / Nursing Certificate (Required)</option>
                        <option value="police">Police Verification (Optional)</option>
                      </select>
                    </div>
                    {(docType === 'aadhaar' || docType === 'pan') && !isSelectedDocLocked && (
                      <div>
                        <label htmlFor="l4" className="block text-sm font-bold text-slate-700">Last 4 {docType === 'aadhaar' ? 'digits' : 'chars'}</label>
                        <input id="l4" maxLength={4} placeholder="4321" value={idLast4} onChange={(e) => setIdLast4(e.target.value)} className="tnum mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-bold" />
                      </div>
                    )}
                  </div>

                  {isSelectedDocLocked ? (
                    <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">
                      <Lock className="mt-0.5 h-5 w-5 shrink-0" />
                      <span>{DOC_TYPE_LABELS[docType]} is uploaded and locked while Admin reviews it.</span>
                    </div>
                  ) : (
                    <>
                      <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center transition hover:border-brand-600">
                        <Upload className="h-6 w-6 text-brand-600" />
                        <span className="mt-2 text-base font-bold text-slate-800">{file ? file.name : `Choose ${DOC_TYPE_LABELS[docType]} (JPG, PNG, PDF · max 5 MB)`}</span>
                        <input ref={fileInputRef} type="file" className="hidden" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                      </label>
                      <button disabled={busy || !file} className="min-h-12 w-full rounded-xl bg-slate-900 px-5 text-base font-extrabold text-white hover:bg-brand-700 disabled:opacity-40">
                        Upload Document
                      </button>
                    </>
                  )}

                  {docs.length > 0 && (
                    <div className="space-y-2.5 border-t border-slate-100 pt-4">
                      <div className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">Uploaded Documents ({docs.length})</div>
                      {docs.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <b className="text-sm text-slate-900">{DOC_TYPE_LABELS[d.docType] ?? d.docType}{d.idLast4 ? ` (••••${d.idLast4})` : ''}</b>
                              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${statusBadgeClass(d.status)}`}>{d.status}</span>
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500">{d.originalName} · {d.uploadedAt ? formatDateTime(d.uploadedAt) : ''}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => setPreviewDoc(d)} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700">
                              <Eye className="h-4 w-4" /> Preview
                            </button>
                            {d.status === 'rejected' && (
                              <button type="button" onClick={() => run(() => api(`/carer/documents/${d.id}`, { method: 'DELETE' }), 'Rejected document removed.')} className="grid h-10 w-10 place-items-center rounded-xl border border-rose-200 bg-white text-rose-600">
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-3 pt-2">
                    <button type="button" onClick={() => changeStep(3)} className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 text-base font-bold text-slate-700">
                      <ArrowLeft className="h-4 w-4" /> Back
                    </button>
                    <button type="button" onClick={() => changeStep(5)} className="min-h-12 flex-1 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white hover:bg-brand-700">
                      Preview Public Profile →
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        )}

        {/* STEP 5: LIVE PREVIEW & SUBMIT */}
        {step === 5 && (
          <div className="mt-5 space-y-5">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-extrabold text-slate-900">{t('publicProfilePreview')}</h2>
              <p className="mt-1 text-base text-slate-600">
                Your full legal name, phone, email, DOB, references, and exact address are <b>never</b> shown to patients.
              </p>

              <div className="mt-4">
                <CarerPublicProfileCard
                  previewNote={profile?.verificationStatus === 'approved' ? undefined : 'Preview note: Your public page goes live once Admin approves your KYC documents.'}
                  profile={{
                    name: toShortName(fullName),
                    photo: ownPhotoUrl,
                    headline,
                    bio,
                    verified: profile?.verificationStatus === 'approved',
                    verifiedBadges: profile?.verifiedBadges ?? [],
                    experienceYears,
                    rating: profile?.rating ?? 0,
                    reviewCount: profile?.reviewCount ?? 0,
                    jobsCompleted: profile?.jobsCompleted ?? 0,
                    serviceArea: serviceAreaName || homeLabel || null,
                    languages,
                    skills: selectedSkillObjects,
                    pastRoles: pastRoles.filter((r) => r.title.trim()),
                    qualifications: qualifications.filter((q) => q.name.trim()).map((q) => ({
                      id: q.id,
                      name: q.name,
                      institute: q.institute,
                      year: q.year,
                      verified: Boolean(q.verified),
                    })),
                    services: selectedServiceObjects,
                    availabilitySummary: previewAvailSummary,
                  }}
                />
              </div>

              <div className="mt-5 flex flex-wrap gap-2 text-xs font-bold">
                <span className={`rounded-full px-3 py-1 ${hasValidGovtId ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>Govt ID {hasValidGovtId ? '✓' : '✕'}</span>
                <span className={`rounded-full px-3 py-1 ${hasValidCertificate ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>Certificate {hasValidCertificate ? '✓' : '✕'}</span>
                <span className={`rounded-full px-3 py-1 ${completeness.isComplete ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>Completeness {completeness.score}%</span>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" onClick={() => changeStep(4)} className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 text-base font-bold text-slate-700">
                  <ArrowLeft className="h-4 w-4" /> Back
                </button>
                {profile && ['draft', 'rejected'].includes(profile.verificationStatus) && (
                  <button
                    type="button"
                    disabled={busy || !hasValidGovtId || !hasValidCertificate}
                    onClick={() => run(() => api('/carer/submit-verification', { method: 'POST' }), 'Application submitted for Admin KYC review!')}
                    className="min-h-12 flex-1 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white shadow-sm hover:bg-brand-700 disabled:opacity-40"
                  >
                    {profile.verificationStatus === 'rejected' ? 'Resubmit for Admin Review' : 'Submit Profile for Verification'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {cropFile && (
        <SquarePhotoCropModal
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onCropped={handlePhotoCropped}
        />
      )}

      {previewDoc && (
        <DocumentPreviewModal doc={previewDoc} filePath={`/carer/documents/${previewDoc.id}/file`} onClose={() => setPreviewDoc(null)} />
      )}
    </div>
  );
}
