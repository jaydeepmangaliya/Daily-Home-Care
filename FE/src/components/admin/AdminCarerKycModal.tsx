import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, AlertTriangle, Award, Camera, Check, CheckCircle2, ExternalLink, Eye, FileText, Lock, MapPin, Search, ShieldAlert, ShieldCheck,
  Sliders, Sparkles, X, XCircle,
} from 'lucide-react';
import { api, tokens } from '../../api';
import { CarerPublicProfileCard } from '../CarerPublicProfileCard';
import { DOC_TYPE_LABELS, InlineDocumentPreview, type KycDocItem } from '../DocumentViewer';
import { formatDateTime, formatPhone, rupees, statusBadgeClass } from '../../utils';

const VERIFIED_BADGE_OPTIONS: [string, string][] = [
  ['id_verified', 'ID Verified'],
  ['cert_verified', 'Certificate Verified'],
  ['police_verified', 'Police Verified'],
  ['photo_verified', 'Photo Verified'],
  ['reference_checked', 'References Checked'],
];

const CHECKLIST_ITEMS: [string, string][] = [
  ['photoMatchesId', 'Photo is clear and matches government ID'],
  ['idValid', 'Government ID (masked Aadhaar / PAN) verified'],
  ['certificateValid', 'Care / qualification certificate verified'],
  ['policeVerified', 'Police verification checked (within 12 months)'],
  ['referencesCalled', '2 references called'],
  ['inPersonDone', 'In-person verification interview completed'],
  ['agreementSigned', 'Caregiver agreement & code of conduct signed'],
];

const DOC_QUICK_REASONS = [
  'Document image is blurry or unreadable',
  'First 8 digits of Aadhaar must be masked',
  'Name on document does not match profile',
  'Document edges are cut off / incomplete',
  'Document is expired — upload a valid copy',
  'Wrong document type uploaded',
];

const APP_QUICK_REASONS = [
  'Uploaded ID document is unclear — please upload a sharp masked Aadhaar or PAN',
  'Aadhaar must be masked (hide first 8 digits) before uploading',
  'Profile name does not match the submitted government ID',
  'Please upload a valid qualification / care certificate to complete verification',
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const QUICK_WORKING_AREAS: [string, number, number][] = [
  ['Bhanvad, Gujarat', 21.9298, 69.7807],
  ['Rajkot, Gujarat', 22.3039, 70.8022],
  ['Jamnagar, Gujarat', 22.4707, 70.0577],
  ['Porbandar, Gujarat', 21.6417, 69.6293],
  ['Ahmedabad, Gujarat', 23.0225, 72.5714],
  ['Surat, Gujarat', 21.1702, 72.8311],
  ['Junagadh, Gujarat', 21.5222, 70.4579],
];

interface AdminCarerKycModalProps {
  carer: any;
  onClose: () => void;
  onUpdated: (nextCarer: any, message: string, closeModal?: boolean) => void;
  onError: (message: string) => void;
}

export function AdminCarerKycModal({ carer, onClose, onUpdated, onError }: AdminCarerKycModalProps) {
  const [modalTab, setModalTab] = useState<'kyc' | 'review' | 'profile'>('kyc');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  // Per-item moderation state (Photo, Bio/Headline, Qualifications, Verified Badges)
  const [adminPhotoUrl, setAdminPhotoUrl] = useState<string | null>(null);
  const [photoRejectReason, setPhotoRejectReason] = useState('');
  const [bioRejectReason, setBioRejectReason] = useState('');
  const [qualRejectReasons, setQualRejectReasons] = useState<Record<number, string>>({});
  const [selectedBadges, setSelectedBadges] = useState<string[]>(carer.verifiedBadges ?? []);

  // Per-document inline reject composer
  const [rejectingDocId, setRejectingDocId] = useState<string | null>(null);
  const [docRejectReason, setDocRejectReason] = useState('');
  const [alsoRejectApp, setAlsoRejectApp] = useState(true);

  // Overall checklist + carer decision
  const [checklist, setChecklist] = useState<Record<string, boolean>>(carer.verificationChecklist ?? {});
  const [decisionNote, setDecisionNote] = useState('');

  // Profile edit state (including Working Area / Base City)
  const [carerEdit, setCarerEdit] = useState({
    fullName: carer.fullName || '',
    experienceYears: String(carer.experienceYears ?? 0),
    serviceRadiusKm: String(carer.serviceRadiusKm ?? 8),
    level: carer.level || 'bronze',
    bio: carer.bio || '',
    homeLat: Number(carer.homeLat),
    homeLng: Number(carer.homeLng),
  });
  const [workingAreaLabel, setWorkingAreaLabel] = useState('');
  const [areaQuery, setAreaQuery] = useState('');
  const [areaResults, setAreaResults] = useState<any[]>([]);
  const [areaSearching, setAreaSearching] = useState(false);

  const [busy, setBusy] = useState(false);
  const [localErr, setLocalErr] = useState('');

  const docs: KycDocItem[] = carer.documents ?? [];

  // Sync local state whenever carer detail refreshes
  useEffect(() => {
    setChecklist(carer.verificationChecklist ?? {});
    setSelectedBadges(carer.verifiedBadges ?? []);
    setCarerEdit({
      fullName: carer.fullName || '',
      experienceYears: String(carer.experienceYears ?? 0),
      serviceRadiusKm: String(carer.serviceRadiusKm ?? 8),
      level: carer.level || 'bronze',
      bio: carer.bio || '',
      homeLat: Number(carer.homeLat),
      homeLng: Number(carer.homeLng),
    });
    setAlsoRejectApp(carer.verificationStatus === 'pending');
  }, [carer.id, carer.verificationStatus, carer.homeLat, carer.homeLng, carer.verifiedBadges]);

  // Fetch carer's pending or approved photo with admin auth token for side-by-side inspection
  useEffect(() => {
    const kind = carer.hasPendingPhoto ? 'pending' : carer.hasApprovedPhoto ? 'approved' : null;
    if (!kind) {
      setAdminPhotoUrl(null);
      return;
    }
    let cancelled = false;
    const token = tokens.access;
    fetch(`/api/v1/admin/carers/${carer.id}/photo?kind=${kind}&size=full`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (!cancelled && blob) {
          setAdminPhotoUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [carer.id, carer.hasPendingPhoto, carer.hasApprovedPhoto, carer.photoStatus]);

  // Reverse-geocode carer's working area coordinates into a human-readable city/area name
  useEffect(() => {
    if (Number.isNaN(carerEdit.homeLat) || Number.isNaN(carerEdit.homeLng)) return;
    let cancelled = false;
    api('/location/reverse', { query: { lat: carerEdit.homeLat, lng: carerEdit.homeLng }, auth: false })
      .then((r) => {
        if (!cancelled && r.data?.displayName) setWorkingAreaLabel(r.data.displayName);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [carerEdit.homeLat, carerEdit.homeLng]);

  // Search any working area / city in India
  useEffect(() => {
    const q = areaQuery.trim();
    if (q.length < 2) { setAreaResults([]); return; }
    let cancelled = false;
    setAreaSearching(true);
    const t = setTimeout(() => {
      api('/location/search', { query: { q }, auth: false })
        .then((r) => { if (!cancelled) setAreaResults(r.data ?? []); })
        .catch(() => { if (!cancelled) setAreaResults([]); })
        .finally(() => { if (!cancelled) setAreaSearching(false); });
    }, 220);
    return () => { cancelled = true; clearTimeout(t); };
  }, [areaQuery]);

  // Auto-select first pending (or first available) document for immediate inline inspection
  useEffect(() => {
    if (docs.length === 0) {
      setSelectedDocId(null);
      return;
    }
    if (!selectedDocId || !docs.some((d) => d.id === selectedDocId)) {
      const preferred = docs.find((d) => d.status === 'pending') ?? docs.find((d) => d.status === 'rejected') ?? docs[0];
      setSelectedDocId(preferred.id);
    }
  }, [docs, selectedDocId]);

  const selectedDoc = useMemo(() => docs.find((d) => d.id === selectedDocId) ?? null, [docs, selectedDocId]);
  const rejectedDocs = useMemo(() => docs.filter((d) => d.status === 'rejected'), [docs]);
  const pendingDocs = useMemo(() => docs.filter((d) => d.status === 'pending'), [docs]);
  const approvedDocs = useMemo(() => docs.filter((d) => d.status === 'approved'), [docs]);
  const hasGovtId = useMemo(
    () => docs.some((d) => (d.docType === 'aadhaar' || d.docType === 'pan') && d.status !== 'rejected'),
    [docs],
  );
  const checkedCount = CHECKLIST_ITEMS.filter(([k]) => !!checklist[k]).length;

  async function refreshCarer() {
    const { data } = await api(`/admin/carers/${carer.id}`);
    return data;
  }

  async function approveDoc(doc: KycDocItem) {
    setBusy(true);
    setLocalErr('');
    try {
      await api(`/admin/documents/${doc.id}`, { method: 'PATCH', body: { status: 'approved' } });
      // Auto-check matching checklist item for convenience
      const nextChk = { ...checklist };
      if (doc.docType === 'aadhaar' || doc.docType === 'pan') nextChk.idValid = true;
      if (doc.docType === 'certificate') nextChk.certificateValid = true;
      if (doc.docType === 'police') nextChk.policeVerified = true;
      if (doc.docType === 'photo') nextChk.photoMatchesId = true;
      setChecklist(nextChk);
      if (rejectingDocId === doc.id) {
        setRejectingDocId(null);
        setDocRejectReason('');
      }
      const fresh = await refreshCarer();
      onUpdated(fresh, `${(DOC_TYPE_LABELS[doc.docType] ?? doc.docType)} approved.`);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmRejectDoc(doc: KycDocItem) {
    const reason = docRejectReason.trim();
    if (reason.length < 3) {
      setLocalErr('Enter clear feedback (at least 3 characters) explaining why this document is rejected.');
      return;
    }
    setBusy(true);
    setLocalErr('');
    try {
      const res = await api(`/admin/documents/${doc.id}`, {
        method: 'PATCH',
        body: { status: 'rejected', rejectReason: reason, rejectApplication: alsoRejectApp },
      });
      setRejectingDocId(null);
      setDocRejectReason('');
      const fresh = await refreshCarer();
      const msg = res.data?.applicationRejected
        ? `Document rejected & caregiver KYC returned with feedback: "${reason}"`
        : `Document rejected with feedback: "${reason}"`;
      onUpdated(fresh, msg, false);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function decideCarer(action: 'approve' | 'reject' | 'suspend') {
    let reason = decisionNote.trim();
    // Auto-build rejection feedback from rejected documents if admin already gave per-doc reasons
    if (action === 'reject' && reason.length < 3 && rejectedDocs.length > 0) {
      reason = rejectedDocs
        .map((d) => `${d.docType.toUpperCase()}: ${d.rejectReason || 'Needs re-upload'}`)
        .join('; ')
        .slice(0, 300);
      setDecisionNote(reason);
    }
    if ((action === 'reject' || action === 'suspend') && reason.length < 3) {
      setLocalErr('Enter clear feedback (at least 3 characters) so the caregiver knows exactly what to fix.');
      return;
    }

    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}/${action}`, {
        method: 'POST',
        body: action === 'approve' ? { note: reason || 'Approved after KYC review', checklist } : { reason },
      });
      const label = action === 'approve' ? 'verified & approved' : action === 'reject' ? 'rejected with feedback' : 'suspended';
      onUpdated(data, `${carer.fullName || carer.phone} ${label}.`, true);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function reviewPhoto(decision: 'approved' | 'rejected') {
    if (decision === 'rejected' && photoRejectReason.trim().length < 3) {
      setLocalErr('Enter a rejection reason for the photo (at least 3 characters).');
      return;
    }
    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}/review-photo`, {
        method: 'POST',
        body: { decision, reason: decision === 'rejected' ? photoRejectReason.trim() : undefined },
      });
      setPhotoRejectReason('');
      onUpdated(data, `Caregiver photo ${decision}.`);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function reviewBio(decision: 'approved' | 'rejected') {
    if (decision === 'rejected' && bioRejectReason.trim().length < 3) {
      setLocalErr('Enter a rejection reason for the headline/bio (at least 3 characters).');
      return;
    }
    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}/review-bio`, {
        method: 'POST',
        body: { decision, reason: decision === 'rejected' ? bioRejectReason.trim() : undefined },
      });
      setBioRejectReason('');
      onUpdated(data, `Caregiver headline/bio ${decision}.`);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function reviewQual(qualId: number, decision: 'approved' | 'rejected') {
    const reason = (qualRejectReasons[qualId] ?? '').trim();
    if (decision === 'rejected' && reason.length < 3) {
      setLocalErr('Enter a rejection reason for this qualification (at least 3 characters).');
      return;
    }
    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}/qualifications/${qualId}/review`, {
        method: 'POST',
        body: { decision, reason: decision === 'rejected' ? reason : undefined },
      });
      setQualRejectReasons((prev) => ({ ...prev, [qualId]: '' }));
      onUpdated(data, `Qualification ${decision}.`);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveVerifiedBadges() {
    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}/badges`, {
        method: 'POST',
        body: { badges: selectedBadges, note: 'Updated verified badges from Admin review' },
      });
      onUpdated(data, 'Verified badges updated.');
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveCarerEdits() {
    setBusy(true);
    setLocalErr('');
    try {
      const { data } = await api(`/admin/carers/${carer.id}`, {
        method: 'PATCH',
        body: {
          fullName: carerEdit.fullName.trim() || undefined,
          experienceYears: Number(carerEdit.experienceYears),
          serviceRadiusKm: Number(carerEdit.serviceRadiusKm),
          homeLat: carerEdit.homeLat,
          homeLng: carerEdit.homeLng,
          level: carerEdit.level,
          bio: carerEdit.bio.trim(),
          note: decisionNote.trim() || `Updated profile & working area (${workingAreaLabel || 'custom'}) from Super-Admin`,
        },
      });
      onUpdated(data, `Saved profile changes for ${data.fullName || data.phone}.`, false);
    } catch (e: any) {
      setLocalErr(e.message);
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/55 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-6 sm:py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold text-slate-900">{carer.fullName || carer.phone}</h2>
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${statusBadgeClass(carer.verificationStatus)}`}>
                {carer.verificationStatus.toUpperCase()}
              </span>
              {carer.isOnline && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">ONLINE</span>
              )}
              {carer.slug && carer.verificationStatus === 'approved' && (
                <a
                  href={`/c/${carer.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-0.5 text-[11px] font-extrabold text-brand-800 hover:bg-brand-100"
                >
                  <ExternalLink className="h-3 w-3" /> View public page
                </a>
              )}
            </div>
            <p className="mt-1 text-xs font-semibold text-slate-500">
              {formatPhone(carer.phone)} · {(carer.languages ?? []).join(', ').toUpperCase()} · {carer.experienceYears} yrs exp · {carer.serviceRadiusKm} km around <b className="text-slate-700">{workingAreaLabel || `${Number(carer.homeLat).toFixed(3)}, ${Number(carer.homeLng).toFixed(3)}`}</b>
              {carer.submittedAt ? ` · Submitted ${formatDateTime(carer.submittedAt)}` : ''}
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto">
            <div className="flex flex-wrap rounded-xl bg-slate-200/75 p-1">
              <button
                type="button"
                onClick={() => setModalTab('kyc')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  modalTab === 'kyc' ? 'bg-white text-brand-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" /> KYC &amp; Docs ({docs.length})
              </button>
              <button
                type="button"
                onClick={() => setModalTab('review')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  modalTab === 'review' ? 'bg-white text-brand-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Profile Review
              </button>
              <button
                type="button"
                onClick={() => setModalTab('profile')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  modalTab === 'profile' ? 'bg-white text-brand-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sliders className="h-3.5 w-3.5" /> Edit Profile
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {localErr && (
            <div role="alert" className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700">
              <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" /> {localErr}</span>
              <button type="button" onClick={() => setLocalErr('')}><X className="h-4 w-4" /></button>
            </div>
          )}

          {carer.verificationStatus === 'rejected' && carer.rejectionReason && (
            <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <div className="font-extrabold uppercase tracking-wide text-[10px] text-rose-600">Current Rejection Feedback Visible to Caregiver</div>
                <div className="mt-0.5 text-sm font-bold">{carer.rejectionReason}</div>
              </div>
            </div>
          )}

          {modalTab === 'kyc' ? (
            <div className="grid gap-6 lg:grid-cols-12">
              {/* LEFT PANE: Documents List + Inline Per-Doc Reject Feedback */}
              <div className="space-y-4 lg:col-span-6">
                {/* Quick Doc Summary Pills */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                    Uploaded KYC Documents ({docs.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                    {approvedDocs.length > 0 && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">{approvedDocs.length} approved</span>}
                    {pendingDocs.length > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">{pendingDocs.length} pending</span>}
                    {rejectedDocs.length > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">{rejectedDocs.length} rejected</span>}
                  </div>
                </div>

                {docs.length === 0 ? (
                  <div className="rounded-2xl border-2 border-dashed border-amber-200 bg-amber-50/60 p-6 text-center">
                    <FileText className="mx-auto h-7 w-7 text-amber-500" />
                    <div className="mt-2 text-sm font-extrabold text-amber-950">No KYC documents uploaded yet</div>
                    <p className="mt-1 text-xs text-amber-800">
                      Ask the caregiver to upload a masked Aadhaar or PAN card from their Caregiver Registration → KYC Docs tab before approving.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {docs.map((d) => {
                      const isSelected = selectedDocId === d.id;
                      const isRejecting = rejectingDocId === d.id;
                      return (
                        <div
                          key={d.id}
                          className={`rounded-2xl border-2 p-3.5 transition ${
                            isSelected
                              ? 'border-brand-500 bg-brand-50/40 shadow-xs'
                              : d.status === 'rejected'
                                ? 'border-rose-200 bg-rose-50/30'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedDocId(d.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-extrabold text-slate-900">
                                  {DOC_TYPE_LABELS[d.docType] ?? d.docType.toUpperCase()}
                                </span>
                                {d.idLast4 && (
                                  <span className="tnum rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                                    ••••{d.idLast4}
                                  </span>
                                )}
                                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBadgeClass(d.status)}`}>
                                  {d.status}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-xs text-slate-500">
                                {d.originalName} · {Math.max(1, Math.round(d.sizeBytes / 1024))} KB
                                {d.uploadedAt ? ` · ${formatDateTime(d.uploadedAt)}` : ''}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedDocId(d.id)}
                                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                                  isSelected
                                    ? 'bg-brand-600 text-white'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:border-brand-500'
                                }`}
                              >
                                <Eye className="h-3.5 w-3.5" /> {isSelected ? 'Viewing' : 'View'}
                              </button>
                              <button
                                type="button"
                                disabled={busy || d.status === 'approved'}
                                onClick={() => approveDoc(d)}
                                title="Approve this document"
                                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                              >
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setSelectedDocId(d.id);
                                  if (isRejecting) {
                                    setRejectingDocId(null);
                                  } else {
                                    setRejectingDocId(d.id);
                                    setDocRejectReason(d.rejectReason || '');
                                  }
                                }}
                                title="Reject with feedback"
                                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Reject
                              </button>
                            </div>
                          </div>

                          {/* Existing per-document rejection reason */}
                          {d.status === 'rejected' && d.rejectReason && !isRejecting && (
                            <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                              <span><b>Feedback sent to carer:</b> {d.rejectReason}</span>
                            </div>
                          )}

                          {/* Inline Reject Feedback Composer */}
                          {isRejecting && (
                            <div className="mt-3 space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                              <div className="text-xs font-extrabold text-rose-900">
                                Why are you rejecting this document? (Caregiver will see this message)
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {DOC_QUICK_REASONS.map((chip) => (
                                  <button
                                    key={chip}
                                    type="button"
                                    onClick={() => setDocRejectReason(chip)}
                                    className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                                      docRejectReason === chip
                                        ? 'border-rose-600 bg-rose-600 text-white'
                                        : 'border-rose-200 bg-white text-rose-800 hover:border-rose-400'
                                    }`}
                                  >
                                    {chip}
                                  </button>
                                ))}
                              </div>
                              <textarea
                                rows={2}
                                value={docRejectReason}
                                onChange={(e) => setDocRejectReason(e.target.value)}
                                placeholder="Write specific feedback (e.g., Aadhaar image is blurry — please upload a clear masked copy showing last 4 digits)"
                                className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-rose-600 focus:outline-none"
                              />
                              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-rose-900">
                                <input
                                  type="checkbox"
                                  checked={alsoRejectApp}
                                  onChange={(e) => setAlsoRejectApp(e.target.checked)}
                                  className="h-4 w-4 accent-rose-600"
                                />
                                Also mark caregiver KYC as Rejected &amp; ask caregiver to re-upload immediately
                              </label>
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => { setRejectingDocId(null); setDocRejectReason(''); }}
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy || docRejectReason.trim().length < 3}
                                  onClick={() => confirmRejectDoc(d)}
                                  className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Confirm Reject &amp; Send Feedback
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Verification Checklist */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between">
                    <b className="text-xs font-extrabold tracking-wide text-slate-600 uppercase">Verification Checklist</b>
                    <span className="tnum rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-extrabold text-brand-800">
                      {checkedCount} / {CHECKLIST_ITEMS.length}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5">
                    {CHECKLIST_ITEMS.map(([key, label]) => (
                      <label
                        key={key}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                          checklist[key] ? 'border-brand-500 bg-brand-50/80 text-brand-900' : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={!!checklist[key]}
                          onChange={(e) => setChecklist({ ...checklist, [key]: e.target.checked })}
                          className="h-4 w-4 accent-brand-600"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* RIGHT PANE: Live Inline Document Preview + Final Decision Panel */}
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                      Live Document Viewer
                    </span>
                    {selectedDoc && (
                      <span className="text-xs font-bold text-brand-700">
                        {DOC_TYPE_LABELS[selectedDoc.docType] ?? selectedDoc.docType.toUpperCase()}
                        {selectedDoc.idLast4 ? ` · ••••${selectedDoc.idLast4}` : ''}
                      </span>
                    )}
                  </div>

                  {selectedDoc ? (
                    <InlineDocumentPreview
                      filePath={`/admin/documents/${selectedDoc.id}/file`}
                      fileName={selectedDoc.originalName}
                      mimeType={selectedDoc.mimeType}
                      heightClass="h-[240px] sm:h-[340px]"
                    />
                  ) : (
                    <div className="flex h-[260px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-xs font-semibold text-slate-400">
                      <FileText className="mb-2 h-8 w-8 text-slate-300" />
                      Select any uploaded document on the left to inspect it inline here.
                    </div>
                  )}
                </div>

                {/* Final Application Decision Card */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                  <div className="text-xs font-extrabold tracking-wide text-slate-600 uppercase">
                    Final KYC Decision &amp; Caregiver Feedback
                  </div>

                  {(!hasGovtId || rejectedDocs.length > 0) && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>
                        {!hasGovtId
                          ? 'No valid (non-rejected) Government ID uploaded yet.'
                          : `${rejectedDocs.length} document${rejectedDocs.length > 1 ? 's are' : ' is'} currently rejected.`}
                        {' '}You should normally Reject with feedback so the caregiver re-uploads (or approve only if verified offline).
                      </span>
                    </div>
                  )}

                  <div className="mt-3">
                    <label htmlFor="adm-final-note" className="block text-[11px] font-bold text-slate-600 uppercase">
                      Feedback / Note for Caregiver (required to reject or suspend)
                    </label>
                    <textarea
                      id="adm-final-note"
                      rows={2}
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder="Explain clearly what the caregiver needs to fix if rejecting, or add an approval note…"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {APP_QUICK_REASONS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setDecisionNote(chip)}
                          className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-brand-500 hover:text-brand-800"
                        >
                          + {chip.slice(0, 42)}…
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => decideCarer('approve')}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-extrabold text-white shadow-xs hover:bg-brand-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Approve &amp; Verify KYC
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => decideCarer('reject')}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-rose-200 bg-rose-50 px-4 text-sm font-extrabold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" /> Reject &amp; Send Feedback
                    </button>
                    {carer.verificationStatus === 'approved' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => decideCarer('suspend')}
                        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <ShieldAlert className="h-4 w-4" /> Suspend
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : modalTab === 'review' ? (
            /* TAB 2: SIDE-BY-SIDE PUBLIC PROFILE PREVIEW + PER-ITEM MODERATION */
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Public Profile Preview + Private Admin-Only Fields */}
              <div className="space-y-4 lg:col-span-6">
                <div className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                  Patient-Facing Profile Preview
                </div>
                <CarerPublicProfileCard
                  profile={{
                    name: carer.shortName || carer.fullName || 'Caregiver',
                    photo: adminPhotoUrl,
                    headline: carer.pendingHeadline ?? carer.headline,
                    bio: carer.pendingBio ?? carer.bio,
                    verified: carer.verificationStatus === 'approved',
                    verifiedBadges: selectedBadges,
                    experienceYears: carer.experienceYears,
                    rating: carer.rating,
                    reviewCount: carer.reviewCount,
                    jobsCompleted: carer.jobsCompleted,
                    memberSince: carer.memberSince,
                    serviceArea: carer.serviceAreaName || workingAreaLabel || null,
                    languages: carer.languages ?? [],
                    skills: carer.skills ?? [],
                    pastRoles: carer.pastRoles ?? [],
                    qualifications: carer.qualifications ?? [],
                    services: (carer.services ?? []).map((s: any) => ({
                      id: s.id,
                      code: s.code,
                      name: s.nameI18n ?? { en: s.name, hi: s.name, gu: s.name },
                      ratePaise: s.ratePaise,
                    })),
                    availabilitySummary: carer.availabilitySummary ?? null,
                  }}
                />

                {/* Private Admin-Only Fields */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-extrabold tracking-wide text-slate-600 uppercase">
                      <Lock className="h-3.5 w-3.5" /> Private Admin-Only Details
                    </span>
                    {carer.completeness && (
                      <span className="tnum rounded-full bg-brand-100 px-2.5 py-0.5 font-extrabold text-brand-800">
                        Completeness: {carer.completeness.score}%
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-slate-700">
                    <div><b>Legal Name:</b> {carer.fullName || '—'}</div>
                    <div><b>DOB:</b> {carer.dob || '—'} · <b>Phone:</b> {formatPhone(carer.phone)} · <b>Email:</b> {carer.email || '—'}</div>
                    {carer.emergencyContact && (
                      <div><b>Emergency Contact:</b> {carer.emergencyContact.name} ({carer.emergencyContact.relation}) · {carer.emergencyContact.phone}</div>
                    )}
                    {(carer.references ?? []).length > 0 && (
                      <div>
                        <b>References:</b>
                        <ul className="mt-1 list-disc pl-5">
                          {carer.references.map((r: any, i: number) => (
                            <li key={i}>{r.name} ({r.relation}) — {r.phone}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Per-Item Moderation (Photo, Bio/Headline, Qualifications, Verified Badges) */}
              <div className="space-y-4 lg:col-span-6">
                {/* 1. Photo Review */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-slate-600 uppercase">
                      <Camera className="h-4 w-4 text-brand-600" /> Profile Photo
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBadgeClass(carer.photoStatus || 'none')}`}>
                      {carer.photoStatus || 'none'}
                    </span>
                  </div>
                  {adminPhotoUrl ? (
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <img src={adminPhotoUrl} alt="Caregiver upload" className="h-20 w-20 rounded-xl border border-slate-200 object-cover" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <input
                          value={photoRejectReason}
                          onChange={(e) => setPhotoRejectReason(e.target.value)}
                          placeholder="Reason if rejecting photo (e.g. blurry or sunglasses)"
                          className="min-h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button type="button" disabled={busy} onClick={() => reviewPhoto('approved')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
                            <Check className="h-3.5 w-3.5" /> Approve Photo
                          </button>
                          <button type="button" disabled={busy} onClick={() => reviewPhoto('rejected')} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40">
                            <XCircle className="h-3.5 w-3.5" /> Reject Photo
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">No profile photo uploaded yet.</p>
                  )}
                </div>

                {/* 2. Headline & Bio Review */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold tracking-wide text-slate-600 uppercase">Headline &amp; Bio Moderation</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBadgeClass(carer.bioStatus || 'pending')}`}>
                      {carer.bioStatus || 'pending'}
                    </span>
                  </div>
                  <div className="mt-2 space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs">
                    <div><b>Live Headline:</b> {carer.headline || '—'}</div>
                    <div><b>Live Bio:</b> {carer.bio || '—'}</div>
                    {(carer.pendingHeadline || carer.pendingBio) && (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-950">
                        <div className="font-extrabold uppercase text-[10px]">Pending Edit (not yet live)</div>
                        {carer.pendingHeadline && <div><b>Headline:</b> {carer.pendingHeadline}</div>}
                        {carer.pendingBio && <div><b>Bio:</b> {carer.pendingBio}</div>}
                      </div>
                    )}
                  </div>
                  <input
                    value={bioRejectReason}
                    onChange={(e) => setBioRejectReason(e.target.value)}
                    placeholder="Reason if rejecting headline/bio"
                    className="mt-2.5 min-h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => reviewBio('approved')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
                      <Check className="h-3.5 w-3.5" /> Approve Bio
                    </button>
                    <button type="button" disabled={busy} onClick={() => reviewBio('rejected')} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40">
                      <XCircle className="h-3.5 w-3.5" /> Reject Bio
                    </button>
                  </div>
                </div>

                {/* 3. Qualifications Verification */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-slate-600 uppercase">
                    <Award className="h-4 w-4 text-brand-600" /> Qualifications ({(carer.qualifications ?? []).length})
                  </div>
                  {(carer.qualifications ?? []).length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No qualifications added yet.</p>
                  ) : (
                    <div className="mt-2.5 space-y-2.5">
                      {(carer.qualifications ?? []).map((q: any) => (
                        <div key={q.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <b className="text-slate-900">{q.name}</b>
                              <div className="text-slate-500">{q.institute} · {q.year}</div>
                            </div>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${q.verified ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                              {q.verified ? 'Verified Tick' : 'Unverified'}
                            </span>
                          </div>
                          <input
                            value={qualRejectReasons[q.id] ?? ''}
                            onChange={(e) => setQualRejectReasons({ ...qualRejectReasons, [q.id]: e.target.value })}
                            placeholder="Reason if rejecting qualification"
                            className="mt-2 min-h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" disabled={busy} onClick={() => reviewQual(q.id, 'approved')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">
                              <Check className="h-3.5 w-3.5" /> Verify Tick
                            </button>
                            <button type="button" disabled={busy} onClick={() => reviewQual(q.id, 'rejected')} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-bold text-rose-700">
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 4. Verified Badges Checklist */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold tracking-wide text-slate-600 uppercase">Verified Badges Checklist</span>
                    <button type="button" disabled={busy} onClick={saveVerifiedBadges} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-40">
                      Save Badges
                    </button>
                  </div>
                  <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                    {VERIFIED_BADGE_OPTIONS.map(([code, label]) => {
                      const checked = selectedBadges.includes(code);
                      return (
                        <label key={code} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${checked ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedBadges([...selectedBadges, code]);
                              else setSelectedBadges(selectedBadges.filter((x) => x !== code));
                            }}
                            className="h-4 w-4 accent-emerald-600"
                          />
                          {label}
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* TAB 3: SUPER-ADMIN PROFILE EDIT */
            <div className="mx-auto max-w-2xl space-y-4">
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <div className="flex items-center justify-between">
                  <b className="text-xs font-extrabold tracking-wide text-slate-600 uppercase">Edit Caregiver Profile</b>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={saveCarerEdits}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
                  >
                    Save profile edits
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Full name</label>
                    <input
                      value={carerEdit.fullName}
                      onChange={(e) => setCarerEdit({ ...carerEdit, fullName: e.target.value })}
                      className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Tier level</label>
                    <select
                      value={carerEdit.level}
                      onChange={(e) => setCarerEdit({ ...carerEdit, level: e.target.value })}
                      className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                    >
                      <option value="bronze">Bronze</option>
                      <option value="silver">Silver</option>
                      <option value="gold">Gold</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Experience (years)</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={carerEdit.experienceYears}
                      onChange={(e) => setCarerEdit({ ...carerEdit, experienceYears: e.target.value })}
                      className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Service radius (km)</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={carerEdit.serviceRadiusKm}
                      onChange={(e) => setCarerEdit({ ...carerEdit, serviceRadiusKm: e.target.value })}
                      className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                    />
                  </div>
                </div>
                {/* Working Area / Service Zone Picker */}
                <div className="rounded-2xl border border-brand-200/80 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-brand-800 uppercase">
                      <MapPin className="h-3.5 w-3.5 text-brand-600" /> Working Area / Base City
                    </label>
                    <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-bold text-brand-800">
                      Covers {carerEdit.serviceRadiusKm} km around {workingAreaLabel || 'selected area'}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-extrabold text-slate-900">
                      {workingAreaLabel || 'Resolving area name…'}
                    </span>
                    <span className="tnum text-[11px] font-semibold text-slate-500">
                      {carerEdit.homeLat.toFixed(4)}, {carerEdit.homeLng.toFixed(4)}
                    </span>
                  </div>

                  <div className="relative mt-2.5">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      value={areaQuery}
                      onChange={(e) => setAreaQuery(e.target.value)}
                      placeholder="Change working area — search any city or town (e.g. Bhanvad, Rajkot…)"
                      className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-8 text-xs font-semibold focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                  {areaSearching && <div className="mt-1 text-[11px] font-semibold text-slate-400">Searching places…</div>}
                  {areaResults.length > 0 && (
                    <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
                      {areaResults.map((p: any, idx: number) => (
                        <button
                          key={`${p.displayName}-${idx}`}
                          type="button"
                          onClick={() => {
                            setCarerEdit((prev) => ({ ...prev, homeLat: Number(p.lat), homeLng: Number(p.lng) }));
                            setWorkingAreaLabel(p.displayName);
                            setAreaQuery('');
                            setAreaResults([]);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-brand-50"
                        >
                          <span className="truncate font-bold text-slate-800">{p.displayName}</span>
                          <span className="shrink-0 text-[10px] font-extrabold text-brand-700">Select</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {QUICK_WORKING_AREAS.map(([label, lat, lng]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setCarerEdit((prev) => ({ ...prev, homeLat: lat, homeLng: lng }));
                          setWorkingAreaLabel(label);
                        }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                          workingAreaLabel.toLowerCase().includes(label.split(',')[0].toLowerCase())
                            ? 'border-brand-600 bg-brand-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-400'
                        }`}
                      >
                        {label.split(',')[0]}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-500">Short bio</label>
                  <textarea
                    rows={3}
                    value={carerEdit.bio}
                    onChange={(e) => setCarerEdit({ ...carerEdit, bio: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
                <div className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">Services &amp; Schedule</div>
                <div className="mt-3 space-y-1.5">
                  {(carer.services ?? []).map((s: any) => (
                    <div key={s.id} className="flex justify-between">
                      <span className="font-medium text-slate-700">{s.name}</span>
                      <b className="tnum text-slate-900">{rupees(s.ratePaise)}/hr</b>
                    </div>
                  ))}
                  {(!carer.services || carer.services.length === 0) && (
                    <p className="text-xs text-slate-400">No services configured.</p>
                  )}
                </div>
                <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <b>Schedule:</b> {(carer.availability ?? []).map((a: any) => `${DAYS[a.weekday]} ${a.startTime}-${a.endTime}`).join(' · ') || 'None'}
                </div>
                <div className="mt-1.5 text-xs text-slate-500">
                  <b>Working Area:</b> {workingAreaLabel || 'Resolving…'} ({Number(carer.homeLat).toFixed(4)}, {Number(carer.homeLng).toFixed(4)})
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
