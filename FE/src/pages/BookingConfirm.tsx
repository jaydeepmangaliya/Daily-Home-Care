import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Banknote, Calendar, Clock, CreditCard, Lock, MapPin, Phone, ShieldCheck, User, Users, Zap,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { Header } from '../components/Header';
import { MapPinPickerModal, type ConfirmedPinAddress } from '../components/MapPinPickerModal';
import { formatDateTime, rupees } from '../utils';

interface Draft {
  serviceId: number;
  addressId?: string;
  visitAddress?: {
    houseFlat?: string;
    line1: string;
    area?: string;
    landmark?: string;
    city?: string;
    state?: string;
    pincode?: string;
    lat: number;
    lng: number;
  };
  needsExactStreet?: boolean;
  mode: 'direct' | 'nearest';
  carerId?: string;
  carerName?: string;
  startAt?: string;
  durationMin: number;
  isEmergency: boolean;
  bookedFor?: 'self' | 'other';
  recipientId?: string;
  recipientName?: string;
  recipientRelation?: string;
  recipientPhone?: string;
}

const RELATIONS = ['Father', 'Mother', 'Grandparent', 'Spouse', 'Relative', 'Other'];
const pad2 = (n: number) => String(n).padStart(2, '0');
function toLocalInput(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function defaultTomorrow10(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return toLocalInput(d);
}

export default function BookingConfirm() {
  const { lang, t } = useI18n();
  const nav = useNavigate();
  const loc = useLocation();
  const [searchParams] = useSearchParams();
  const caregiverSlug = searchParams.get('caregiver');
  const paramServiceId = Number(searchParams.get('serviceId')) || null;

  const [stateDraft] = useState<Draft | null>(() => (loc.state as Draft | null) ?? null);
  const [directCaregiver, setDirectCaregiver] = useState<any>(null);
  const [directServiceId, setDirectServiceId] = useState<number | null>(paramServiceId);
  const [directStart, setDirectStart] = useState<string>(defaultTomorrow10());
  const [directDurationMin, setDirectDurationMin] = useState<number>(120);
  const [primaryAddr, setPrimaryAddr] = useState<any>(null);
  const [primaryAddrLoaded, setPrimaryAddrLoaded] = useState(false);
  const [someoneElsePin, setSomeoneElsePin] = useState<ConfirmedPinAddress | null>(null);
  const [mapPinOpen, setMapPinOpen] = useState(false);
  const [mapPinMode, setMapPinMode] = useState<'primary' | 'someone_else'>('primary');

  const [quote, setQuote] = useState<any>(null);
  const [quoteErrorCode, setQuoteErrorCode] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<'test_online' | 'cash'>('test_online');
  const [notes, setNotes] = useState('');

  const [bookedFor, setBookedFor] = useState<'self' | 'other'>(stateDraft?.bookedFor ?? 'self');
  const [recipientRelation, setRecipientRelation] = useState(stateDraft?.recipientRelation || 'Father');
  const [recipientName, setRecipientName] = useState(stateDraft?.recipientName || '');
  const [recipientPhone, setRecipientPhone] = useState(stateDraft?.recipientPhone || '');
  const [saveRecipient, setSaveRecipient] = useState(true);

  const [streetLine, setStreetLine] = useState('');
  const [landmark, setLandmark] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Load direct caregiver & primary address when coming from /c/:slug -> /book?caregiver=<slug>&serviceId=<id>
  useEffect(() => {
    if (!caregiverSlug) return;
    Promise.all([
      api(`/public/caregivers/${encodeURIComponent(caregiverSlug)}`, { auth: true }),
      api('/addresses/primary').catch(() => ({ data: null })),
    ])
      .then(([cgRes, addrRes]) => {
        const cg = cgRes.data;
        setDirectCaregiver(cg);
        if (!directServiceId && cg.services?.length) {
          setDirectServiceId(cg.services[0].id);
        }
        if (cg.nextAvailableAt) {
          setDirectStart(toLocalInput(cg.nextAvailableAt));
        }
        setPrimaryAddr(addrRes.data ?? null);
        setPrimaryAddrLoaded(true);
      })
      .catch((e) => setError(e.message));
  }, [caregiverSlug]);

  // Build effective draft (either from Search loc.state OR directly from /c/:slug query params)
  const draft: Draft | null = stateDraft
    ? stateDraft
    : directCaregiver && directServiceId
      ? {
          serviceId: directServiceId,
          addressId: bookedFor === 'self' ? primaryAddr?.id : undefined,
          visitAddress: bookedFor === 'other' && someoneElsePin
            ? {
                houseFlat: someoneElsePin.houseFlat,
                line1: someoneElsePin.line1,
                area: someoneElsePin.city || someoneElsePin.area,
                landmark: someoneElsePin.landmark,
                city: someoneElsePin.city,
                state: someoneElsePin.state,
                pincode: someoneElsePin.pincode,
                lat: someoneElsePin.lat,
                lng: someoneElsePin.lng,
              }
            : undefined,
          mode: 'direct',
          carerId: directCaregiver.carerId,
          carerName: directCaregiver.name,
          startAt: new Date(directStart).toISOString(),
          durationMin: directDurationMin,
          isEmergency: false,
          bookedFor,
        }
      : null;

  useEffect(() => {
    if (!draft) return;
    if (!draft.addressId && !draft.visitAddress) {
      setQuote(null);
      return;
    }
    setError('');
    setQuoteErrorCode('');
    api('/bookings/quote', {
      method: 'POST',
      body: {
        serviceId: draft.serviceId,
        addressId: draft.addressId,
        visitAddress: draft.visitAddress,
        carerId: draft.mode === 'direct' ? draft.carerId : undefined,
        startAt: draft.isEmergency ? undefined : draft.startAt,
        durationMin: draft.durationMin,
        isEmergency: draft.isEmergency,
      },
    })
      .then((r) => setQuote(r.data))
      .catch((e: any) => {
        setQuote(null);
        setQuoteErrorCode(e.code || '');
        setError(e.message);
      });
  }, [draft?.serviceId, draft?.addressId, draft?.visitAddress?.lat, draft?.visitAddress?.lng, draft?.carerId, draft?.startAt, draft?.durationMin, draft?.isEmergency]);

  if (!draft && !caregiverSlug) {
    return (
      <div className="min-h-screen bg-[#f6f9f8]">
        <Header showLogout />
        <main className="mx-auto max-w-lg px-4 py-14 text-center">
          <div className="rounded-3xl border border-slate-200 bg-white p-8">
            <p className="font-bold text-slate-800">No booking selected yet.</p>
            <button className="mt-4 min-h-11 rounded-xl bg-brand-600 px-6 text-sm font-bold text-white" onClick={() => nav('/search')}>
              Back to search
            </button>
          </div>
        </main>
      </div>
    );
  }

  async function confirm() {
    setError('');
    if (bookedFor === 'other' && recipientName.trim().length < 2) {
      setError(`Please enter your ${recipientRelation.toLowerCase()}’s full name.`);
      return;
    }
    setBusy(true);
    try {
      // If the user refined the house/street address for a saved primary address, update it first.
      if (draft!.addressId && (streetLine.trim().length >= 3 || landmark.trim())) {
        await api(`/addresses/${draft!.addressId}`, {
          method: 'PATCH',
          body: {
            line1: streetLine.trim().length >= 3 ? streetLine.trim() : undefined,
            landmark: landmark.trim() || undefined,
          },
        });
      }

      const finalVisitAddress = draft!.visitAddress
        ? {
            ...draft!.visitAddress,
            line1: streetLine.trim().length >= 3 ? streetLine.trim() : draft!.visitAddress.line1,
            landmark: landmark.trim() || draft!.visitAddress.landmark,
          }
        : undefined;

      let resolvedRecipientId = draft!.recipientId;
      if (bookedFor === 'other' && saveRecipient && !resolvedRecipientId) {
        try {
          const saved = await api('/me/recipients', {
            method: 'POST',
            body: {
              fullName: recipientName.trim(),
              relation: recipientRelation,
              phone: recipientPhone.trim() || undefined,
            },
          });
          resolvedRecipientId = saved.data?.id;
        } catch (recErr: any) {
          // If phone format was invalid, surface it immediately instead of silently skipping.
          if (recErr.code === 'PHONE_INVALID') throw recErr;
        }
      }

      const { data } = await api('/bookings', {
        method: 'POST',
        body: {
          serviceId: draft!.serviceId,
          addressId: finalVisitAddress ? undefined : draft!.addressId,
          visitAddress: finalVisitAddress,
          mode: draft!.mode,
          carerId: draft!.mode === 'direct' ? draft!.carerId : undefined,
          startAt: draft!.isEmergency ? undefined : draft!.startAt,
          durationMin: draft!.durationMin,
          isEmergency: draft!.isEmergency,
          paymentMode,
          notes: notes.trim() || undefined,
          bookedFor,
          recipientId: bookedFor === 'other' ? resolvedRecipientId : undefined,
          recipientName: bookedFor === 'other' ? recipientName.trim() : undefined,
          recipientRelation: bookedFor === 'other' ? recipientRelation : undefined,
          recipientPhone: bookedFor === 'other' && recipientPhone.trim() ? recipientPhone.trim() : undefined,
        },
      });
      nav(`/bookings/${data.id}`, { replace: true });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <button type="button" onClick={() => nav(-1)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-brand-500">
          <ArrowLeft className="h-4 w-4" /> Back to caregivers
        </button>

        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
          {directCaregiver ? `Book ${directCaregiver.firstName} directly` : 'Review & confirm booking'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {directCaregiver
            ? `Your request goes directly to ${directCaregiver.name}. If they decline or time out, we will ask you before offering others.`
            : 'Your request goes straight to the nearest verified caregiver with a live countdown timer.'}
        </p>

        {/* Direct-from-Portfolio Booking Controls (skip nearest search!) */}
        {caregiverSlug && directCaregiver && !stateDraft && (
          <div className="mt-5 space-y-4 rounded-3xl border border-brand-200 bg-white p-5 shadow-xs">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-extrabold text-slate-500 uppercase">Service</label>
                <select
                  value={directServiceId ?? ''}
                  onChange={(e) => setDirectServiceId(Number(e.target.value))}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                >
                  {(directCaregiver.services ?? []).map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.name[lang] || s.name.en} ({rupees(s.ratePaise)}/hr)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-500 uppercase">Date &amp; time</label>
                <input
                  type="datetime-local"
                  value={directStart}
                  onChange={(e) => setDirectStart(e.target.value)}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-500 uppercase">Duration</label>
                <select
                  value={directDurationMin}
                  onChange={(e) => setDirectDurationMin(Number(e.target.value))}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                >
                  {[60, 120, 180, 240, 360, 480].map((m) => (
                    <option key={m} value={m}>{m / 60} hours</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-extrabold text-slate-900">
                  {bookedFor === 'self'
                    ? (primaryAddr ? `Visit at: ${primaryAddr.line1}` : (primaryAddrLoaded ? 'Set your primary address to continue' : 'Loading your address…'))
                    : (someoneElsePin ? `Visit at: ${someoneElsePin.line1}` : 'Pick the visit location on the map')}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {bookedFor === 'self' ? 'Using your primary address' : 'Booking for someone else'}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => { setBookedFor('self'); setMapPinMode('primary'); setMapPinOpen(true); }}
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-800 hover:border-brand-600"
                >
                  {primaryAddr ? 'Edit my address' : 'Set my address'}
                </button>
                <button
                  type="button"
                  onClick={() => { setBookedFor('other'); setMapPinMode('someone_else'); setMapPinOpen(true); }}
                  className="min-h-11 rounded-xl border border-brand-300 bg-brand-50 px-3.5 text-xs font-bold text-brand-800 hover:bg-brand-100"
                >
                  Book for someone else (Map)
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="mt-4 space-y-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
            {(quoteErrorCode === 'CARER_UNAVAILABLE' || quoteErrorCode === 'CARER_OUT_OF_RADIUS' || quoteErrorCode === 'OUT_OF_SERVICE_AREA') && (
              <Link
                to="/search"
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white hover:bg-brand-700"
              >
                {t('showNearbyCaregivers')}
              </Link>
            )}
          </div>
        )}
        {!quote && !error && draft && (draft.addressId || draft.visitAddress) && (
          <div className="mt-6 h-48 animate-pulse rounded-3xl bg-slate-200/70" />
        )}

        {quote && draft && (
          <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
            <div className="space-y-5 lg:col-span-7">
              {/* Visit Summary */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-extrabold text-slate-900">Visit summary</h2>
                <div className="mt-4 space-y-3 text-sm">
                  <div className="flex justify-between gap-4"><span className="text-slate-500">Service</span><b className="text-slate-900">{quote.service.name[lang]}</b></div>
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500">Matching mode</span>
                    <b className="text-right text-slate-900">
                      {draft.mode === 'direct'
                        ? `Direct request to ${quote.carer?.name ?? draft.carerName}`
                        : `Nearest available (${quote.eligibleCarersCount} eligible nearby)`}
                    </b>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="inline-flex items-center gap-1 text-slate-500"><Calendar className="h-4 w-4" /> Date &amp; time</span>
                    <b className="text-slate-900">{formatDateTime(quote.startAt)} · {draft.durationMin / 60}h</b>
                  </div>
                  {quote.address && (
                    <div className="flex justify-between gap-4">
                      <span className="inline-flex items-center gap-1 text-slate-500"><MapPin className="h-4 w-4" /> Care location</span>
                      <b className="text-right text-slate-900">
                        {quote.address.label} — {quote.address.line1}
                      </b>
                    </div>
                  )}
                </div>

                {draft.needsExactStreet && (
                  <div className="mt-4 space-y-2.5 rounded-2xl border border-brand-200 bg-brand-50/40 p-4">
                    <div className="text-xs font-extrabold text-brand-900">
                      Add exact flat / house number in {quote.address?.area} (optional)
                    </div>
                    <input
                      value={streetLine}
                      onChange={(e) => setStreetLine(e.target.value)}
                      placeholder="e.g. House 14, MG Road, Near Sudama Chowk"
                      maxLength={200}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                    />
                    <input
                      value={landmark}
                      onChange={(e) => setLandmark(e.target.value)}
                      placeholder="Landmark (optional)"
                      maxLength={120}
                      className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                )}

                {quote.isEmergency && (
                  <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-800">
                    <Zap className="h-4 w-4 shrink-0" /> Emergency booking: 30-min arrival target · 2-minute response timer.
                  </div>
                )}
              </div>

              {/* Who is this visit for? */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-extrabold text-slate-900">Who is this visit for?</h2>
                <p className="mt-0.5 text-xs text-slate-500">Book for yourself, or for your Father, Mother, or family member in any city.</p>

                <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setBookedFor('self')}
                    className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                      bookedFor === 'self' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <User className="h-4 w-4" /> For myself
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookedFor('other')}
                    className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                      bookedFor === 'other' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Users className="h-4 w-4" /> For someone else
                  </button>
                </div>

                {bookedFor === 'other' && (
                  <div className="mt-4 space-y-3 rounded-2xl border border-brand-200/80 bg-brand-50/40 p-4">
                    <div>
                      <div className="mb-1.5 text-xs font-bold text-slate-600">Relationship</div>
                      <div className="flex flex-wrap gap-1.5">
                        {RELATIONS.map((rel) => (
                          <button
                            key={rel}
                            type="button"
                            onClick={() => setRecipientRelation(rel)}
                            className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                              recipientRelation === rel
                                ? 'border-brand-600 bg-brand-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-brand-400'
                            }`}
                          >
                            {rel}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="rec-name" className="block text-xs font-bold text-slate-600">
                          {recipientRelation}’s full name *
                        </label>
                        <input
                          id="rec-name"
                          value={recipientName}
                          onChange={(e) => setRecipientName(e.target.value)}
                          placeholder="e.g. Rameshbhai Patel"
                          maxLength={120}
                          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="rec-phone" className="block text-xs font-bold text-slate-600">
                          {recipientRelation}’s mobile (optional)
                        </label>
                        <input
                          id="rec-phone"
                          inputMode="tel"
                          value={recipientPhone}
                          onChange={(e) => setRecipientPhone(e.target.value)}
                          placeholder="10-digit mobile number"
                          maxLength={15}
                          className="tnum mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    {!draft.recipientId && (
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={saveRecipient}
                          onChange={(e) => setSaveRecipient(e.target.checked)}
                          className="h-4 w-4 accent-brand-600"
                        />
                        Save {recipientRelation.toLowerCase()} for faster repeat bookings
                      </label>
                    )}
                    <p className="text-[11px] text-slate-500">
                      Privacy: {recipientRelation}’s mobile number &amp; full street address stay hidden until a verified caregiver accepts.
                    </p>
                  </div>
                )}
              </div>

              {/* Payment & Instructions */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-extrabold text-slate-900">Payment method (Test / Demo)</h2>
                <div className="mt-4 space-y-3">
                  <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-4 transition ${paymentMode === 'test_online' ? 'border-brand-600 bg-brand-50/70' : 'border-slate-200 hover:border-slate-300'}`}>
                    <input type="radio" name="pay" checked={paymentMode === 'test_online'} onChange={() => setPaymentMode('test_online')} className="mt-0.5 h-5 w-5 accent-brand-600" />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><CreditCard className="h-4 w-4 text-brand-600" /> Online Payment (Test Mode)</div>
                      <div className="mt-0.5 text-xs text-slate-500">Marked paid only after a caregiver accepts (no real charge in demo).</div>
                    </div>
                  </label>
                  <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-4 transition ${paymentMode === 'cash' ? 'border-brand-600 bg-brand-50/70' : 'border-slate-200 hover:border-slate-300'}`}>
                    <input type="radio" name="pay" checked={paymentMode === 'cash'} onChange={() => setPaymentMode('cash')} className="mt-0.5 h-5 w-5 accent-brand-600" />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><Banknote className="h-4 w-4 text-brand-600" /> Cash on Service (Demo)</div>
                      <div className="mt-0.5 text-xs text-slate-500">Collect on visit completion during local testing.</div>
                    </div>
                  </label>
                </div>

                <div className="mt-5">
                  <label htmlFor="notes" className="block text-xs font-bold tracking-wide text-slate-600 uppercase">Care instructions (optional)</label>
                  <input
                    id="notes"
                    maxLength={500}
                    placeholder="e.g. Ring bell twice, father prefers Gujarati, BP medicine at 11 AM"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <aside className="rounded-3xl border border-slate-200 bg-white p-6 shadow-md lg:sticky lg:top-20 lg:col-span-5">
              <h2 className="text-base font-extrabold text-slate-900">Price breakdown</h2>
              <div className="mt-4 space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="flex justify-between"><span className="text-slate-600">Service ({draft.durationMin / 60}h)</span><b className="tnum text-slate-900">{rupees(quote.price.servicePaise)}</b></div>
                {quote.price.surgePaise > 0 && (
                  <div className="flex justify-between text-amber-700"><span>Emergency surge ({quote.price.surgePct}%)</span><b className="tnum">{rupees(quote.price.surgePaise)}</b></div>
                )}
                <div className="flex justify-between border-t border-dashed border-slate-300 pt-2.5 text-base font-extrabold text-slate-900">
                  <span>Total payable</span>
                  <span className="tnum">{rupees(quote.price.totalPaise)}</span>
                </div>
                <p className="text-xs text-slate-500">
                  Caregiver keeps <b>80% ({rupees(quote.price.carerEarningPaise)})</b> · Platform 20% ({rupees(quote.price.commissionPaise)}).
                </p>
              </div>

              <div className="mt-4 space-y-2.5 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                  <span><b>Address protected:</b> Exact street address releases only after the caregiver accepts.</span>
                </div>
                <div className="flex items-start gap-2">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                  <span><b>Direct call on accept:</b> Caregiver’s phone number unlocks immediately once they accept your booking.</span>
                </div>
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                  <span><b>Cancellation policy:</b> {quote.cancellationPolicy}</span>
                </div>
              </div>

              <button
                disabled={busy}
                onClick={confirm}
                className="mt-6 min-h-13 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 disabled:opacity-50"
              >
                {busy
                  ? 'Sending request…'
                  : bookedFor === 'other'
                    ? `Book for ${recipientRelation} (${rupees(quote.price.totalPaise)})`
                    : `Confirm & request caregiver (${rupees(quote.price.totalPaise)})`}
              </button>
            </aside>
          </div>
        )}
      </main>

      <MapPinPickerModal
        open={mapPinOpen}
        mode={mapPinMode}
        initialLat={primaryAddr?.lat ?? 22.3039}
        initialLng={primaryAddr?.lng ?? 70.8022}
        onClose={() => setMapPinOpen(false)}
        onConfirm={async (confirmed) => {
          setMapPinOpen(false);
          if (mapPinMode === 'primary') {
            try {
              const saved = await api('/addresses/primary', {
                method: 'PUT',
                body: {
                  houseFlat: confirmed.houseFlat,
                  line1: confirmed.line1,
                  landmark: confirmed.landmark,
                  city: confirmed.city,
                  state: confirmed.state,
                  pincode: confirmed.pincode,
                  lat: confirmed.lat,
                  lng: confirmed.lng,
                },
              });
              setPrimaryAddr(saved.data);
            } catch (e: any) {
              setError(e.message);
            }
          } else {
            setSomeoneElsePin(confirmed);
            if (confirmed.contactName) setRecipientName(confirmed.contactName);
            if (confirmed.contactPhone) setRecipientPhone(confirmed.contactPhone);
          }
        }}
      />
    </div>
  );
}
