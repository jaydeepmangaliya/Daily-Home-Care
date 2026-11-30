import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, AlertCircle, Baby, Calendar, ChevronRight, Clock, HeartHandshake, Home,
  LocateFixed, Lock, MapPin, Moon, Navigation, Phone, Plus, Search as SearchIcon,
  ShieldCheck, SlidersHorizontal, Star, Stethoscope, User, Users, X, Zap,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { useLiveLocation } from '../location';
import { Header } from '../components/Header';
import { CarerPublicProfileCard, type PublicCarerProfileData } from '../components/CarerPublicProfileCard';
import { ActiveLocation, LocationPickerModal, SavedAddress } from '../components/LocationPickerModal';
import { MapPinPickerModal, type ConfirmedPinAddress } from '../components/MapPinPickerModal';
import { formatEta, rupees } from '../utils';

interface Service {
  id: number; code: string; name: { en: string; hi: string; gu: string };
  minRatePaise: number; maxRatePaise: number;
}
interface SavedRecipient {
  id: string; fullName: string; relation: string; phone: string | null;
}
interface Carer {
  carerId: string; slug?: string | null; name: string; headline?: string | null; photo?: string | null;
  verifiedBadges?: string[]; serviceArea?: string | null;
  rating: number; reviewCount: number; experienceYears: number; languages: string[];
  ratePaise: number; estimatedTotalPaise: number; distanceKm: number; travelMinutes: number; level: string;
}
type CarerDetail = PublicCarerProfileData & { carerId: string };
type Sort = 'nearest' | 'rating' | 'price';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RELATIONS = ['Father', 'Mother', 'Grandparent', 'Spouse', 'Relative', 'Other'];
const pad = (n: number) => String(n).padStart(2, '0');

function presetStart(daysAhead: number, hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function ServiceIcon({ code }: { code: string }) {
  const cls = 'h-5 w-5';
  switch (code) {
    case 'elderly_companion': return <HeartHandshake className={cls} />;
    case 'physiotherapy': return <Activity className={cls} />;
    case 'nurse_visit': return <Stethoscope className={cls} />;
    case 'baby_care': return <Baby className={cls} />;
    case 'night_shift_care': return <Moon className={cls} />;
    default: return <ShieldCheck className={cls} />;
  }
}

export default function Search() {
  const { t, lang } = useI18n();
  const { location: liveLoc, status: locStatus, detectLiveGps } = useLiveLocation();
  const nav = useNavigate();
  const routeLoc = useLocation();

  const [services, setServices] = useState<Service[]>([]);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [recipients, setRecipients] = useState<SavedRecipient[]>([]);
  const [serviceId, setServiceId] = useState<number | ''>('');
  const [activeLoc, setActiveLoc] = useState<ActiveLocation>({ kind: 'live' });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerInitView, setPickerInitView] = useState<'pick' | 'add'>('pick');

  // Who is care for? (Myself vs Someone else — e.g., Father in Porbandar while I'm in Bhanvad)
  const [bookedFor, setBookedFor] = useState<'self' | 'other'>('self');
  const [recipientId, setRecipientId] = useState<string | undefined>(undefined);
  const [recipientRelation, setRecipientRelation] = useState('Father');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [primaryAddr, setPrimaryAddr] = useState<any | null>(null);
  const [primaryAddrLoaded, setPrimaryAddrLoaded] = useState(false);
  const [someoneElsePin, setSomeoneElsePin] = useState<ConfirmedPinAddress | null>(null);
  const [mapPinOpen, setMapPinOpen] = useState(false);
  const [mapPinMode, setMapPinMode] = useState<'primary' | 'someone_else'>('someone_else');

  const [start, setStart] = useState(() => presetStart(1, 10));
  const [hours, setHours] = useState(2);
  const [emergency, setEmergency] = useState(false);

  const [sort, setSort] = useState<Sort>('nearest');
  const [gender, setGender] = useState('');
  const [language, setLanguage] = useState('');
  const [minRating, setMinRating] = useState('');

  const [results, setResults] = useState<Carer[] | null>(null);
  const [serviceable, setServiceable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<CarerDetail | null>(null);

  const loadAddresses = useCallback(async () => {
    const [allRes, primaryRes] = await Promise.all([
      api('/addresses'),
      api('/addresses/primary'),
    ]);
    setAddresses(allRes.data ?? []);
    const primary = primaryRes.data ?? null;
    setPrimaryAddr(primary);
    setPrimaryAddrLoaded(true);
    if (primary) {
      setActiveLoc((prev) => (prev.kind === 'live' ? { kind: 'saved', address: primary } : prev));
    }
  }, []);

  const loadRecipients = useCallback(async () => {
    try {
      const r = await api('/me/recipients');
      setRecipients(r.data ?? []);
    } catch {
      // optional
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(routeLoc.search);
    const svcCode = params.get('service');
    api('/services', { auth: false }).then((r) => {
      setServices(r.data);
      const preferred =
        (svcCode ? r.data.find((s: Service) => s.code === svcCode) : null) ??
        r.data.find((s: Service) => s.code === 'elderly_companion') ??
        r.data[0];
      if (preferred) setServiceId(preferred.id);
    });
    loadAddresses().catch((e) => setError(e.message));
    loadRecipients();
  }, [loadAddresses, loadRecipients, routeLoc.search]);

  const query = useMemo(() => {
    const base = {
      serviceId,
      sort, gender, language, minRating,
      durationMin: hours * 60,
      isEmergency: emergency || undefined,
      startAt: emergency ? undefined : new Date(start).toISOString(),
    };
    if (bookedFor === 'other') {
      if (someoneElsePin) {
        return { ...base, addressId: undefined, lat: someoneElsePin.lat, lng: someoneElsePin.lng };
      }
      return { ...base, addressId: undefined, lat: undefined, lng: undefined };
    }
    if (primaryAddr) {
      return { ...base, addressId: primaryAddr.id, lat: undefined, lng: undefined };
    }
    return { ...base, addressId: undefined, lat: liveLoc?.lat, lng: liveLoc?.lng };
  }, [serviceId, bookedFor, primaryAddr, someoneElsePin, liveLoc?.lat, liveLoc?.lng, sort, gender, language, minRating, hours, emergency, start]);

  const runSearch = useCallback(async (q = query) => {
    if (!q.serviceId) return;
    if (!q.addressId && (q.lat === undefined || q.lng === undefined)) return;
    setBusy(true);
    setError('');
    try {
      const r = await api('/carers/search', { query: q });
      setResults(r.data);
      setServiceable(r.meta.serviceable);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [query]);

  useEffect(() => {
    const hasOrigin =
      activeLoc.kind === 'saved' ||
      activeLoc.kind === 'place' ||
      (activeLoc.kind === 'live' && !!liveLoc);
    if (serviceId && hasOrigin) runSearch(query);
  }, [serviceId, activeLoc, liveLoc, sort, gender, language, minRating, hours, emergency, start, runSearch, query]);

  async function openProfile(carerId: string) {
    setError('');
    try {
      const { data } = await api(`/carers/${carerId}`);
      setDetail(data);
    } catch (e: any) {
      setError(e.message);
    }
  }

  function openLocationModal(view: 'pick' | 'add' = 'pick') {
    setPickerInitView(view);
    setPickerOpen(true);
  }

  function pickSavedRecipient(r: SavedRecipient) {
    setRecipientId(r.id);
    setRecipientName(r.fullName);
    setRecipientRelation(r.relation);
    setRecipientPhone(r.phone ? r.phone.replace(/^\+91/, '') : '');
  }

  async function goBook(mode: 'direct' | 'nearest', carer?: { carerId: string; name: string }) {
    if (!serviceId) return;
    setError('');

    if (bookedFor === 'self') {
      if (!primaryAddr) {
        setMapPinMode('primary');
        setMapPinOpen(true);
        setError(t('myAddressRequiredNote'));
        return;
      }
      nav('/book', {
        state: {
          serviceId,
          addressId: primaryAddr.id,
          needsExactStreet: false,
          mode,
          carerId: carer?.carerId,
          carerName: carer?.name,
          startAt: emergency ? undefined : new Date(start).toISOString(),
          durationMin: hours * 60,
          isEmergency: emergency,
          bookedFor: 'self',
        },
      });
      return;
    }

    // Someone else: uses the pinned visitAddress snapshot (no address-book row created)
    if (!someoneElsePin) {
      setMapPinMode('someone_else');
      setMapPinOpen(true);
      setError('Please pick the visit location on the map first.');
      return;
    }
    if (!someoneElsePin.serviceable) {
      setError(t('outOfServiceCity'));
      return;
    }

    nav('/book', {
      state: {
        serviceId,
        visitAddress: {
          houseFlat: someoneElsePin.houseFlat || undefined,
          line1: someoneElsePin.line1,
          area: someoneElsePin.area || someoneElsePin.city,
          landmark: someoneElsePin.landmark || undefined,
          city: someoneElsePin.city || undefined,
          state: someoneElsePin.state || undefined,
          pincode: someoneElsePin.pincode || undefined,
          lat: someoneElsePin.lat,
          lng: someoneElsePin.lng,
        },
        needsExactStreet: false,
        mode,
        carerId: carer?.carerId,
        carerName: carer?.name,
        startAt: emergency ? undefined : new Date(start).toISOString(),
        durationMin: hours * 60,
        isEmergency: emergency,
        bookedFor: 'other',
        recipientId,
        recipientName: (someoneElsePin.contactName || recipientName).trim() || undefined,
        recipientRelation,
        recipientPhone: (someoneElsePin.contactPhone || recipientPhone).trim() || undefined,
      },
    });
  }

  // Human-readable active location summary for cards and empty states
  const activeLocationTitle =
    activeLoc.kind === 'saved'
      ? activeLoc.address.label
      : activeLoc.kind === 'place'
        ? activeLoc.place.displayName
        : liveLoc
          ? liveLoc.displayName
          : locStatus === 'detecting'
            ? 'Detecting live GPS…'
            : 'Tap to set location';

  const activeLocationSub =
    activeLoc.kind === 'saved'
      ? `${activeLoc.address.line1}${activeLoc.address.area && !activeLoc.address.line1.toLowerCase().includes(activeLoc.address.area.toLowerCase()) ? ` · ${activeLoc.address.area}` : ''}`
      : activeLoc.kind === 'place'
        ? 'Selected care city · Nearest caregivers matched here'
        : liveLoc
          ? 'Your live GPS location'
          : 'Allow GPS or search any city';

  const activeCityName =
    activeLoc.kind === 'saved'
      ? (activeLoc.address.area || activeLoc.address.label)
      : activeLoc.kind === 'place'
        ? activeLoc.place.displayName
        : liveLoc?.displayName || 'this location';

  const isDifferentFromLive =
    activeLoc.kind === 'place' &&
    liveLoc &&
    activeLoc.place.city.toLowerCase() !== liveLoc.city.toLowerCase();

  const canSearch = !!serviceId && (activeLoc.kind !== 'live' || !!liveLoc);

  const pillCls = (on: boolean) =>
    `inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${
      on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-600 hover:text-brand-700'
    }`;

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{t('findCarer')}</h1>
            <p className="mt-1 text-sm text-slate-600">
              Book for yourself or for a family member in any city — nearest verified caregivers appear first.
            </p>
          </div>
          <a href="tel:+910000000000" className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:border-brand-500">
            <Phone className="h-4 w-4 text-brand-600" /> {t('callUs')}
          </a>
        </div>

        {/* Service Category Cards Strip */}
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6" role="radiogroup" aria-label={t('service')}>
          {services.map((s) => {
            const on = s.id === serviceId;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setServiceId(s.id)}
                className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-3.5 text-left transition ${
                  on
                    ? 'border-brand-600 bg-brand-50 shadow-sm'
                    : 'border-slate-200 bg-white hover:-translate-y-0.5 hover:border-brand-200'
                }`}
              >
                <span className={`grid h-9 w-9 place-items-center rounded-xl ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-brand-700'}`}>
                  <ServiceIcon code={s.code} />
                </span>
                <div className="text-sm leading-tight font-bold text-slate-900">{s.name[lang]}</div>
                <div className="tnum text-xs font-semibold text-slate-500">From {rupees(s.minRatePaise)}/hr</div>
              </button>
            );
          })}
        </div>

        {/* Two-Column Marketplace Workspace */}
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
          {/* Left Sticky Configurator */}
          <aside className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:sticky lg:top-20 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">Visit details</h2>
              {bookedFor === 'other' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-bold text-brand-700">
                  <Users className="h-3 w-3" /> For {recipientRelation}
                </span>
              )}
            </div>

            {/* 1. Booking For: Myself vs Someone Else */}
            <div className="mt-4">
              <div className="mb-2 text-[11px] font-extrabold tracking-wider text-slate-500 uppercase">
                Who needs care?
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1" role="radiogroup" aria-label="Booking for">
                <button
                  type="button"
                  role="radio"
                  aria-checked={bookedFor === 'self'}
                  onClick={() => {
                    setBookedFor('self');
                    if (primaryAddr) {
                      setActiveLoc({ kind: 'saved', address: primaryAddr });
                    }
                  }}
                  className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                    bookedFor === 'self'
                      ? 'bg-white text-brand-700 shadow-xs ring-1 ring-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <User className="h-3.5 w-3.5" /> Myself
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={bookedFor === 'other'}
                  onClick={() => setBookedFor('other')}
                  className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                    bookedFor === 'other'
                      ? 'bg-white text-brand-700 shadow-xs ring-1 ring-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" /> Someone else
                </button>
              </div>

              {bookedFor === 'other' && (
                <div className="mt-3 space-y-3 rounded-2xl border border-brand-200/80 bg-brand-50/40 p-3.5">
                  {recipients.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-bold text-slate-500">Saved family members</div>
                      <div className="flex flex-wrap gap-1.5">
                        {recipients.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => pickSavedRecipient(r)}
                            className={`rounded-full border px-2.5 py-1 text-xs font-bold transition ${
                              recipientId === r.id
                                ? 'border-brand-600 bg-brand-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-brand-500'
                            }`}
                          >
                            {r.fullName} ({r.relation})
                          </button>
                        ))}
                        {recipientId && (
                          <button
                            type="button"
                            onClick={() => { setRecipientId(undefined); setRecipientName(''); setRecipientPhone(''); }}
                            className="rounded-full border border-dashed border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-500 hover:text-slate-800"
                          >
                            + Someone new
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="mb-1.5 text-[11px] font-bold text-slate-600">Relationship</div>
                    <div className="flex flex-wrap gap-1.5">
                      {RELATIONS.map((rel) => (
                        <button
                          key={rel}
                          type="button"
                          onClick={() => { setRecipientRelation(rel); setRecipientId(undefined); }}
                          className={`rounded-full border px-2.5 py-1 text-xs font-bold transition ${
                            recipientRelation === rel
                              ? 'border-brand-600 bg-brand-600 text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-brand-400'
                          }`}
                        >
                          {rel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <input
                      value={recipientName}
                      onChange={(e) => { setRecipientName(e.target.value); setRecipientId(undefined); }}
                      placeholder={`${recipientRelation}’s full name (e.g. Rameshbhai)`}
                      maxLength={120}
                      className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none"
                    />
                    <input
                      inputMode="tel"
                      value={recipientPhone}
                      onChange={(e) => { setRecipientPhone(e.target.value); setRecipientId(undefined); }}
                      placeholder={`${recipientRelation}’s mobile (optional)`}
                      maxLength={15}
                      className="tnum min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Visit Location Card: Primary Address (Self) vs State/City Map Pin Picker (Someone else) */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-extrabold tracking-wider text-slate-600 uppercase">
                  {bookedFor === 'other' ? `${recipientRelation}’s visit location` : t('visitAtLabel')}
                </span>
              </div>

              {bookedFor === 'self' ? (
                primaryAddr ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white">
                          <Home className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-500 uppercase">{t('visitAtLabel')}</div>
                          <div className="mt-0.5 text-base font-extrabold text-slate-900 break-words">
                            {[primaryAddr.houseFlat, primaryAddr.line1].filter(Boolean).join(', ')}
                          </div>
                          <div className="mt-0.5 text-sm font-medium text-slate-600">
                            {[primaryAddr.city || primaryAddr.area, primaryAddr.state, primaryAddr.pincode].filter(Boolean).join(', ')}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMapPinMode('primary');
                          setMapPinOpen(true);
                        }}
                        className="inline-flex min-h-12 shrink-0 items-center rounded-xl border border-brand-200 bg-white px-4 text-sm font-extrabold text-brand-700 hover:bg-brand-50"
                      >
                        {t('myAddressEditBtn')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
                    <div className="flex items-start gap-2 text-base font-bold text-amber-950">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <span>{primaryAddrLoaded ? t('myAddressRequiredNote') : 'Loading your address…'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMapPinMode('primary');
                        setMapPinOpen(true);
                      }}
                      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-base font-extrabold text-white shadow-sm hover:bg-brand-700"
                    >
                      <MapPin className="h-5 w-5 shrink-0" />
                      <span>{t('myAddressSetBtn')}</span>
                    </button>
                  </div>
                )
              ) : (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                  {someoneElsePin ? (
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white">
                        <MapPin className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-base font-extrabold text-slate-900 break-words">
                          {[someoneElsePin.houseFlat, someoneElsePin.line1].filter(Boolean).join(', ')}
                        </div>
                        <div className="mt-0.5 text-sm font-medium text-slate-600">
                          {[someoneElsePin.city, someoneElsePin.state, someoneElsePin.pincode].filter(Boolean).join(', ')}
                        </div>
                        {!someoneElsePin.serviceable && (
                          <div className="mt-1.5 rounded-xl bg-amber-100 px-2.5 py-1.5 text-xs font-extrabold text-amber-900">
                            {t('outOfServiceCity')}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-slate-600">
                      Select the state &amp; city, then drop the pin on the exact house on the map.
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMapPinMode('someone_else');
                      setMapPinOpen(true);
                    }}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-base font-extrabold text-white shadow-xs transition hover:bg-brand-700"
                  >
                    <MapPin className="h-5 w-5 shrink-0" />
                    <span>{someoneElsePin ? 'Change pinned location' : 'Select location on map'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* 3. Emergency Switch */}
            <label className={`mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-3.5 transition ${emergency ? 'border-rose-500 bg-rose-50' : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'}`}>
              <input type="checkbox" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} className="mt-0.5 h-5 w-5 accent-rose-600" />
              <div>
                <div className={`flex items-center gap-1.5 text-sm font-bold ${emergency ? 'text-rose-700' : 'text-slate-900'}`}>
                  <Zap className="h-4 w-4" /> {t('emergency')}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{t('emergencyNote')}</div>
              </div>
            </label>

            {/* 4. Date & Time */}
            {!emergency && (
              <div className="mt-4">
                <label htmlFor="when" className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-wider text-slate-500 uppercase">
                  <Calendar className="h-3.5 w-3.5 text-brand-600" /> {t('dateTime')}
                </label>
                <input
                  id="when"
                  type="datetime-local"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold focus:border-brand-600 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setStart(presetStart(1, 10))} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700">Tomorrow 10 AM</button>
                  <button type="button" onClick={() => setStart(presetStart(1, 16))} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700">Tomorrow 4 PM</button>
                  <button type="button" onClick={() => setStart(presetStart(2, 9))} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700">+2 days 9 AM</button>
                </div>
              </div>
            )}

            {/* 5. Duration Pills */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-[11px] font-extrabold tracking-wider text-slate-500 uppercase">
                <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5 text-brand-600" /> {t('duration')}</span>
                <span className="text-brand-700">{hours} {t('hours')}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[1, 2, 3, 4, 6, 8, 12].map((h) => (
                  <button key={h} type="button" onClick={() => setHours(h)} className={pillCls(hours === h)}>{h}h</button>
                ))}
              </div>
            </div>

            <button
              onClick={() => runSearch()}
              disabled={busy || !canSearch}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
            >
              <SearchIcon className="h-4 w-4" /> {busy ? t('searching') : t('search')}
            </button>
          </aside>

          {/* Right Live Results Feed */}
          <section className="space-y-4 lg:col-span-8" aria-live="polite">
            {/* Remote / Family Context Strip when booking for someone else or in another city */}
            {(bookedFor === 'other' || isDifferentFromLive) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-brand-900">
                  <MapPin className="h-4 w-4 shrink-0 text-brand-600" />
                  <span>
                    Searching verified caregivers near <b>{activeCityName}</b>
                    {bookedFor === 'other' && (
                      <>
                        {' · '}For <b>{recipientName.trim() ? `${recipientName.trim()} (${recipientRelation})` : `your ${recipientRelation}`}</b>
                      </>
                    )}
                    {isDifferentFromLive && liveLoc && (
                      <span className="text-brand-700"> (you are booking from {liveLoc.city})</span>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openLocationModal('pick')}
                  className="font-extrabold text-brand-700 hover:underline"
                >
                  Change location
                </button>
              </div>
            )}

            {/* Sort & Filter Bar */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  {([['nearest', t('sortNearest')], ['rating', t('sortRating')], ['price', t('sortPrice')]] as [Sort, string][]).map(([s, label]) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSort(s)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${sort === s ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {results !== null && <span className="tnum text-xs font-bold text-slate-500">{results.length} caregivers available</span>}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-400">
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Filters:
                </span>
                <button type="button" className={pillCls(gender === 'female')} onClick={() => setGender(gender === 'female' ? '' : 'female')}>{t('female')}</button>
                <button type="button" className={pillCls(gender === 'male')} onClick={() => setGender(gender === 'male' ? '' : 'male')}>{t('male')}</button>
                <button type="button" className={pillCls(language === 'gu')} onClick={() => setLanguage(language === 'gu' ? '' : 'gu')}>ગુજરાતી</button>
                <button type="button" className={pillCls(language === 'hi')} onClick={() => setLanguage(language === 'hi' ? '' : 'hi')}>हिन्दी</button>
                <button type="button" className={pillCls(minRating === '4.5')} onClick={() => setMinRating(minRating === '4.5' ? '' : '4.5')}>
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> 4.5+
                </button>
                {(gender || language || minRating) && (
                  <button type="button" onClick={() => { setGender(''); setLanguage(''); setMinRating(''); }} className="text-xs font-bold text-brand-700 hover:underline">
                    Reset
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700">
                <AlertCircle className="h-5 w-5 shrink-0" /> {error}
              </div>
            )}

            {busy && (
              <div className="space-y-3">
                <div className="h-32 animate-pulse rounded-3xl bg-slate-200/70" />
                <div className="h-32 animate-pulse rounded-3xl bg-slate-200/70" />
              </div>
            )}

            {!busy && results !== null && !serviceable && (
              <div className="rounded-3xl border border-amber-200 bg-amber-50/90 p-6">
                <div className="text-base font-extrabold text-amber-950">
                  No verified caregivers available near {activeCityName} yet.
                </div>
                <p className="mt-1 text-sm text-amber-900/80">
                  Caregivers appear automatically as soon as verified caregivers register in {activeCityName}. You can also search another city or switch to a saved address.
                </p>
                <button
                  type="button"
                  onClick={() => openLocationModal('pick')}
                  className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-900 px-4 text-xs font-bold text-white hover:bg-amber-950"
                >
                  <MapPin className="h-3.5 w-3.5" /> Change care city / address
                </button>
              </div>
            )}

            {!busy && results !== null && serviceable && results.length === 0 && (
              <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center">
                <p className="text-base font-extrabold text-slate-900">{t('noCarers')}</p>
                <p className="mt-1 text-sm text-slate-500">Try another time slot, clear filters, or disable Emergency mode.</p>
              </div>
            )}

            {!busy && results !== null && serviceable && results.length > 0 && (
              <>
                {/* Instant Auto-Match Nearest Banner */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-brand-800 via-brand-700 to-brand-600 p-5 text-white shadow-lg shadow-brand-700/20">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-sm font-extrabold">
                      <Zap className="h-4 w-4 text-amber-300" /> Fastest Match — Auto-Book Nearest Available
                    </div>
                    <p className="mt-1 text-xs text-brand-100">
                      Contacts <b>{results[0].name}</b> ({results[0].distanceKm} km from {activeCityName}) first, and automatically tries the next nearest caregiver if busy.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => goBook('nearest')}
                    className="min-h-11 rounded-xl bg-white px-5 text-sm font-extrabold text-brand-800 shadow-xs transition hover:bg-brand-50"
                  >
                    Auto-book nearest
                  </button>
                </div>

                {/* Caregiver Cards */}
                <div className="space-y-3.5">
                  {results.map((c, i) => (
                    <article
                      key={c.carerId}
                      className={`rounded-3xl border bg-white p-5 shadow-xs transition hover:-translate-y-0.5 hover:shadow-md ${
                        i === 0 && sort === 'nearest' ? 'border-brand-500 ring-2 ring-brand-500/15' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col gap-4 sm:flex-row">
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
                          {c.photo ? (
                            <img src={c.photo} alt={c.name} className="h-full w-full object-cover" />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-slate-400">
                              <User className="h-7 w-7" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="truncate text-base font-extrabold text-slate-900">{c.name}</h3>
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                                  <ShieldCheck className="h-3.5 w-3.5" /> {t('verified')}
                                </span>
                                {i === 0 && sort === 'nearest' && (
                                  <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-brand-700">Closest</span>
                                )}
                              </div>
                              {c.headline && (
                                <p className="mt-1 truncate text-sm font-medium text-slate-600">{c.headline}</p>
                              )}
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
                                <span className="tnum inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-bold text-amber-700">
                                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                                  {c.reviewCount > 0 ? `${c.rating.toFixed(1)} (${c.reviewCount})` : t('newCarer')}
                                </span>
                                <span>{c.experienceYears} {t('yearsExp')}</span>
                                {c.languages.slice(0, 3).map((l) => (
                                  <span key={l} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 uppercase">{l}</span>
                                ))}
                              </div>
                              {c.verifiedBadges && c.verifiedBadges.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {c.verifiedBadges.slice(0, 3).map((b) => (
                                    <span key={b} className="rounded-full bg-emerald-50/80 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                      ✓ {b.replace(/_/g, ' ')}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <span className="tnum inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-800">
                              <MapPin className="h-3.5 w-3.5 text-brand-600" /> {c.distanceKm} km · {formatEta(c.travelMinutes)}
                            </span>
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
                            <div>
                              <div className="tnum text-lg font-extrabold text-slate-900">
                                {rupees(c.estimatedTotalPaise)} <span className="text-xs font-semibold text-slate-500">for {hours}h</span>
                              </div>
                              <div className="tnum text-xs font-medium text-slate-500">{rupees(c.ratePaise)} {t('perHour')}</div>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => (c.slug ? nav(`/c/${c.slug}`) : openProfile(c.carerId))}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:border-brand-600 hover:text-brand-700"
                              >
                                <User className="h-3.5 w-3.5" /> {t('viewProfile')}
                              </button>
                              <button
                                type="button"
                                onClick={() => goBook('direct', c)}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-brand-700"
                              >
                                Book now
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>

        {/* Modern Care Location Picker Modal */}
        <LocationPickerModal
          open={pickerOpen}
          initialView={pickerInitView}
          bookedFor={bookedFor}
          recipientRelation={recipientRelation}
          liveLoc={liveLoc}
          locStatus={locStatus}
          detectLiveGps={detectLiveGps}
          addresses={addresses}
          active={activeLoc}
          onSelect={(next) => setActiveLoc(next)}
          onAddressSaved={async () => { await loadAddresses(); }}
          onAddressDeleted={async (deletedId) => {
            await loadAddresses();
            if (activeLoc.kind === 'saved' && activeLoc.address.id === deletedId) {
              setActiveLoc({ kind: 'live' });
            }
          }}
          onClose={() => setPickerOpen(false)}
        />

        {/* Caregiver Public Profile Modal */}
        {detail && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" role="dialog" aria-modal="true" onClick={() => setDetail(null)}>
            <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl sm:p-5" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <h2 className="text-base font-extrabold text-slate-900">Verified Caregiver Profile</h2>
                <button type="button" onClick={() => setDetail(null)} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <CarerPublicProfileCard profile={detail} />

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => { const chosen = { carerId: detail.carerId, name: detail.name }; setDetail(null); goBook('direct', chosen); }}
                  className="min-h-12 flex-1 rounded-xl bg-brand-600 px-4 text-base font-bold text-white hover:bg-brand-700"
                >
                  Book {detail.name}
                </button>
                <button type="button" onClick={() => setDetail(null)} className="min-h-12 rounded-xl border border-slate-300 px-5 text-base font-bold text-slate-700 hover:bg-slate-50">
                  {t('close')}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* State/City + Draggable Map Pin Picker (Primary Address for Self OR Snapshot for Someone else) */}
      <MapPinPickerModal
        open={mapPinOpen}
        mode={mapPinMode}
        initialLat={
          mapPinMode === 'primary'
            ? (primaryAddr?.lat ?? liveLoc?.lat ?? 22.3039)
            : (someoneElsePin?.lat ?? liveLoc?.lat ?? 22.3039)
        }
        initialLng={
          mapPinMode === 'primary'
            ? (primaryAddr?.lng ?? liveLoc?.lng ?? 70.8022)
            : (someoneElsePin?.lng ?? liveLoc?.lng ?? 70.8022)
        }
        initialAddress={
          mapPinMode === 'primary'
            ? (primaryAddr ?? undefined)
            : (someoneElsePin ?? { contactName: recipientName, contactPhone: recipientPhone })
        }
        title={mapPinMode === 'primary' ? t('myAddressTitle') : `Select ${recipientRelation}’s visit location`}
        onClose={() => setMapPinOpen(false)}
        onConfirm={async (pin: ConfirmedPinAddress) => {
          if (mapPinMode === 'primary') {
            try {
              const { data } = await api('/addresses/primary', {
                method: 'PUT',
                body: {
                  label: 'My address',
                  houseFlat: pin.houseFlat || undefined,
                  line1: pin.line1,
                  landmark: pin.landmark || undefined,
                  area: pin.area || pin.city,
                  city: pin.city || undefined,
                  state: pin.state || undefined,
                  pincode: pin.pincode || undefined,
                  lat: pin.lat,
                  lng: pin.lng,
                },
              });
              setPrimaryAddr(data);
              setActiveLoc({ kind: 'saved', address: data });
              setMapPinOpen(false);
            } catch (e: any) {
              setError(e.message);
            }
          } else {
            setSomeoneElsePin(pin);
            if (pin.contactName) setRecipientName(pin.contactName);
            if (pin.contactPhone) setRecipientPhone(pin.contactPhone);
            setMapPinOpen(false);
          }
        }}
      />
    </div>
  );
}
