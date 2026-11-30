import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity, ArrowRight, Baby, CalendarCheck, Check, CheckCircle2, ChevronDown, Clock,
  Globe2, HeartHandshake, KeyRound, LocateFixed, Lock, MapPin, Moon, Phone, ShieldCheck,
  Sparkles, Star, Stethoscope, UserCheck, Users, Wallet, X, Zap,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useLiveLocation } from '../location';
import { Header } from '../components/Header';
import {
  AccessibilityLanguageSection, CareScenariosSection, FinalCtaSection,
  LiveVisitExperienceSection, PricingTransparencySection, VettingDeepDiveSection,
} from '../components/LandingSections';
import { formatEta, rupees } from '../utils';

interface Service {
  id: number;
  code: string;
  name: { en: string; hi: string; gu: string };
  description: string | null;
  minRatePaise: number;
  maxRatePaise: number;
  isClinical?: boolean;
}

const SERVICE_DETAILS: Record<string, { includes: string[]; note: string }> = {
  elderly_companion: {
    includes: ['Daily mobility & evening walks', 'Mealtime & medicine reminders', 'Companionship in Gujarati / Hindi'],
    note: 'Non-clinical daily care',
  },
  physiotherapy: {
    includes: ['Post-fracture & stroke rehab', 'Joint & back mobility sessions', 'Home exercise guidance'],
    note: 'Qualified physio sessions',
  },
  post_surgery_care: {
    includes: ['Post-discharge daily recovery', 'Positioning & hygiene assistance', 'Vitals & routine tracking'],
    note: 'Hospital discharge support',
  },
  baby_care: {
    includes: ['Newborn bath & feeding support', 'Soothing & sleep routine help', 'Mother recovery assistance'],
    note: 'Vetted infant caregivers',
  },
  night_shift_care: {
    includes: ['Overnight bedside alertness', 'Washroom & water assistance', 'Peaceful sleep for family'],
    note: '8 PM – 7 AM overnight shifts',
  },
  nurse_visit: {
    includes: ['BP, sugar & vitals monitoring', 'Wound dressing & care support', 'Doctor instruction follow-through'],
    note: 'Clinical verification required',
  },
};

const GUJARAT_CITIES = [
  'Ahmedabad', 'Bhavnagar', 'Bhanvad', 'Rajkot', 'Surat', 'Vadodara',
  'Jamnagar', 'Junagadh', 'Gandhinagar', 'Porbandar', 'Morbi', 'Anand',
];

const TESTIMONIALS = [
  {
    quote: 'Living in Toronto, arranging daily help for my mother back home used to take ten frantic phone calls. Seeing the nearest verified caregiver and getting the 4-digit check-in code gives our whole family peace of mind.',
    author: 'Priya & Nirav Desai',
    meta: 'NRI Family · Caring for parents in Gujarat',
    rating: 5,
  },
  {
    quote: 'My father prefers speaking Gujarati and needed someone punctual after knee surgery. The caregiver lived less than 2 km away and arrived right on time every morning.',
    author: 'Bhavesh Kothari',
    meta: 'Son · Elderly Companion & Post-Surgery Care',
    rating: 5,
  },
  {
    quote: 'I set my own local travel radius and weekly hours, and I keep 80% of every visit. Families trust the Verified badge immediately, so I get steady repeat bookings near home.',
    author: 'Meena Patel',
    meta: 'Verified Caregiver · 6 yrs experience',
    rating: 5,
  },
];

const FAQS: [string, string][] = [
  [
    'How do you verify caregivers before they visit my home?',
    'Every caregiver completes identity verification (masked Aadhaar or PAN — never storing full Aadhaar numbers), police verification check, qualification review, 2 reference calls, and an in-person interview with our local verification team before going live.',
  ],
  [
    'When is my street address shared with the caregiver?',
    'Before a caregiver accepts, they only see your general area name and distance. Your exact house address unlocks only after the caregiver accepts.',
  ],
  [
    'What happens if a caregiver does not respond to my booking?',
    'Every request has a live 5-minute acceptance timer (2 minutes for emergencies). If there is no response or the caregiver declines, our system automatically offers the visit to the next nearest eligible caregiver — up to 5 tries.',
  ],
  [
    'Can I book care for my parents while living in another city or abroad?',
    'Yes. Switch “Book for” to Someone else, save your parents’ home address in any city, book one-time or daily care, track live status, and share the 4-digit visit check-in code with your parents.',
  ],
  [
    'How much do caregivers earn and how does cancellation work?',
    'Caregivers always keep 80% of the visit price. For customers, cancellations are free before acceptance or up to 4 hours before visit start; 50% applies within 4 hours; 100% once the caregiver is on the way. If a caregiver cancels, there is zero fee and we auto-match the next nearest caregiver.',
  ],
  [
    'Can I chat with or call my caregiver after they accept?',
    'Yes. The instant a caregiver accepts, a private live WebSocket chat opens on your booking page and a direct Call button unlocks. Once the visit ends, phone numbers re-mask automatically and the chat switches to read-only history.',
  ],
  [
    'How do emergency 30-minute urgent requests work?',
    'Turn on Emergency Mode while searching to match only live online caregivers within travel radius. Requests carry a rapid 2-minute acceptance countdown and auto-cascade to the next nearest online caregiver if busy.',
  ],
  [
    'How are caregiver star ratings verified?',
    'Only customers who complete a visit can submit a 1–5 star rating, compliment tags, and review note. Each completed booking can be rated once, keeping every caregiver’s score authentic.',
  ],
];

function ServiceIcon({ code }: { code: string }) {
  const cls = 'h-6 w-6';
  switch (code) {
    case 'elderly_companion': return <HeartHandshake className={cls} />;
    case 'physiotherapy': return <Activity className={cls} />;
    case 'nurse_visit': return <Stethoscope className={cls} />;
    case 'baby_care': return <Baby className={cls} />;
    case 'night_shift_care': return <Moon className={cls} />;
    default: return <ShieldCheck className={cls} />;
  }
}

export default function Landing() {
  const { lang } = useI18n();
  const { user } = useAuth();
  const { location, status: locStatus, detectLiveGps } = useLiveLocation();
  const nav = useNavigate();

  const [services, setServices] = useState<Service[]>([]);
  const [stats, setStats] = useState<{ verifiedCarers: number; visitsCompleted: number } | null>(null);
  const [nearest, setNearest] = useState<{
    name: string; rating: number; reviewCount: number; experienceYears: number;
    isOnline: boolean; distanceKm: number; travelMinutes: number; inServiceRadius: boolean;
  } | null>(null);
  const [nearestLoading, setNearestLoading] = useState(false);
  const [quickSvc, setQuickSvc] = useState<string>('elderly_companion');
  const [howTab, setHowTab] = useState<'customer' | 'carer'>('customer');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    api('/services', { auth: false }).then((r) => setServices(r.data)).catch(() => {});
    api('/stats', { auth: false }).then((r) => setStats(r.data)).catch(() => {});
  }, []);

  // Fetch the REAL #1 nearest verified carer whenever live location or selected service changes.
  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    setNearestLoading(true);
    api('/nearest-preview', {
      query: { lat: location.lat, lng: location.lng, serviceCode: quickSvc },
      auth: false,
    })
      .then((r) => { if (!cancelled) setNearest(r.data); })
      .catch(() => { if (!cancelled) setNearest(null); })
      .finally(() => { if (!cancelled) setNearestLoading(false); });
    return () => { cancelled = true; };
  }, [location, quickSvc]);

  function goCustomer(serviceCode?: string) {
    if (user && user.roles.includes('PATIENT')) {
      nav('/search');
      return;
    }
    nav(`/login?intent=patient${serviceCode ? `&service=${serviceCode}` : ''}`);
  }

  function goCarer() {
    if (user && user.roles.includes('CARER')) {
      nav('/carer');
      return;
    }
    nav('/login?intent=carer');
  }

  return (
    <div className="min-h-screen bg-[#f6f9f8] pb-20 md:pb-0">
      <Header showLogout={!!user} isLanding />

      {/* ── 1. HERO SECTION (Emoha Warmth + Urban Company Speed) ── */}
      <section className="relative overflow-hidden border-b border-slate-200/80 bg-gradient-to-b from-brand-50/90 via-white to-[#f6f9f8]">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:py-20">
          {/* Left Copy & Quick Finder */}
          <div className="lg:col-span-6">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-xs font-bold text-brand-800 sm:text-sm">
              <ShieldCheck className="h-4 w-4 text-brand-600" />
              {location
                ? `${location.displayName} · Verified Home-Care Network`
                : 'In-Person Verified Home-Care Network'}
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:text-[3.25rem] lg:leading-[1.1]">
              Daily care your parents trust,{' '}
              <span className="text-brand-600">nearest to home first.</span>
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
              Book verified elderly companions, physiotherapists, and home caregivers{location?.city ? ` near ${location.city}` : ' near you'} — with exact distance &amp; travel time, upfront pricing, and 4-digit OTP visit check-in.
            </p>

            {/* Primary Dual Role CTAs (Customer + Helper) */}
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => goCustomer()}
                className="inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl bg-brand-600 px-6 py-3.5 text-base font-bold text-white shadow-lg shadow-brand-600/25 transition hover:-translate-y-0.5 hover:bg-brand-700"
              >
                Book a Verified Caregiver <ArrowRight className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={goCarer}
                className="inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl border-2 border-brand-200 bg-white px-5 py-3.5 text-base font-bold text-brand-800 transition hover:-translate-y-0.5 hover:border-brand-600 hover:bg-brand-50"
              >
                <UserCheck className="h-5 w-5 text-brand-600" /> Join as a Caregiver (Keep 80%)
              </button>
            </div>

            {/* Inline Quick Availability Finder (Urban Company pattern) */}
            <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-lg shadow-slate-900/5">
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
                <div className="rounded-xl px-3 py-1.5 transition hover:bg-slate-50">
                  <label htmlFor="q-svc" className="block text-[11px] font-bold tracking-wider text-slate-400 uppercase">Care Needed</label>
                  <select
                    id="q-svc"
                    value={quickSvc}
                    onChange={(e) => setQuickSvc(e.target.value)}
                    className="mt-0.5 w-full bg-transparent text-sm font-bold text-slate-900 focus:outline-none"
                  >
                    {services.length > 0
                      ? services.map((s) => <option key={s.id} value={s.code}>{s.name[lang]}</option>)
                      : <option value="elderly_companion">Elderly companion</option>}
                  </select>
                </div>

                <div className="rounded-xl border-t border-slate-100 px-3 py-1.5 transition hover:bg-slate-50 sm:border-t-0 sm:border-l">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">Your Live Location</span>
                    <button
                      type="button"
                      onClick={() => detectLiveGps()}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-700 hover:underline"
                    >
                      <LocateFixed className="h-3 w-3" /> {locStatus === 'detecting' ? 'Detecting…' : 'Detect GPS'}
                    </button>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 truncate text-sm font-bold text-slate-900">
                    <MapPin className="h-4 w-4 shrink-0 text-brand-600" />
                    <span className="truncate">
                      {location
                        ? (location.area && location.area !== location.city ? `${location.area}, ${location.city}` : location.displayName)
                        : locStatus === 'detecting'
                          ? 'Detecting live location…'
                          : 'Tap Detect GPS'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => goCustomer(quickSvc)}
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-5 text-sm font-bold text-white transition hover:bg-brand-700"
                >
                  Check Nearest <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Right Editorial Photography + Docked Live Proof Cards (zero face overlap) */}
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-brand-900 shadow-2xl shadow-slate-900/12">
              <img
                src="/hero-care.jpg"
                alt="Verified DailyHomeCare caregiver warmly assisting an elderly woman at home"
                className="aspect-[4/3] w-full object-cover object-top"
              />
            </div>

            {/* Docked Proof Cards cleanly below the hero image */}
            <div className="mt-3.5 grid gap-3 sm:grid-cols-12">
              {/* Live #1 Nearest Verified Caregiver Card */}
              <div
                onClick={() => (location ? goCustomer(quickSvc) : detectLiveGps())}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') (location ? goCustomer(quickSvc) : detectLiveGps()); }}
                className="flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-md shadow-slate-900/5 transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-lg sm:col-span-7"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                    <ShieldCheck className="h-3.5 w-3.5" /> In-Person Verified
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-extrabold text-brand-700">
                    #1 Nearest
                  </span>
                </div>

                {nearestLoading || (!nearest && locStatus === 'detecting') ? (
                  <div className="mt-3 flex items-center gap-2.5">
                    <div className="h-10 w-10 animate-pulse rounded-xl bg-slate-200" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200" />
                      <div className="h-3 w-36 animate-pulse rounded bg-slate-100" />
                    </div>
                  </div>
                ) : nearest ? (
                  <>
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-500 text-sm font-extrabold text-white">
                        {nearest.name[0]}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-extrabold text-slate-900">{nearest.name}</span>
                          {nearest.isOnline && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" title="Online now" />}
                        </div>
                        <div className="tnum flex items-center gap-1 text-xs font-semibold text-slate-500">
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          {nearest.reviewCount > 0 ? `${nearest.rating.toFixed(1)} (${nearest.reviewCount})` : 'New'}
                          <span>· {nearest.experienceYears} yrs exp</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50/90 px-3 py-2 text-xs">
                      <span className="tnum inline-flex items-center gap-1 font-extrabold text-brand-800">
                        <MapPin className="h-3.5 w-3.5 text-brand-600" /> {nearest.distanceKm} km away
                      </span>
                      <span className="tnum inline-flex items-center gap-1 font-bold text-brand-700">
                        <Clock className="h-3.5 w-3.5 text-brand-600" /> {formatEta(nearest.travelMinutes)}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">Enable GPS to see your nearest caregiver &amp; ETA</span>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1 text-[11px] font-bold text-white">
                      <LocateFixed className="h-3 w-3" /> Detect
                    </span>
                  </div>
                )}
              </div>

              {/* Privacy & OTP Proof Card */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-md shadow-slate-900/5 sm:col-span-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                    <Lock className="h-4 w-4" />
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-600">
                    Privacy First
                  </span>
                </div>
                <div className="mt-2.5">
                  <div className="text-xs font-extrabold leading-snug text-slate-900">Address stays private until accepted</div>
                  <div className="mt-1 text-[11px] leading-relaxed text-slate-500">Exact address &amp; contact unlock only after your caregiver confirms.</div>
                </div>
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-50 px-2.5 py-2 text-[11px] font-bold text-slate-700">
                  <KeyRound className="h-3.5 w-3.5 shrink-0 text-brand-600" />
                  <span>4-digit OTP at doorstep</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── 2. AUTHORITY & LIVE TRUST METRICS BAR ────────────────── */}
      <section className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto grid max-w-7xl grid-cols-2 divide-y divide-slate-100 px-4 sm:px-6 lg:grid-cols-4 lg:divide-x lg:divide-y-0 lg:px-8">
          <div className="py-6 pr-4 lg:px-6">
            <div className="tnum text-2xl font-extrabold text-brand-700 sm:text-3xl">{stats ? `${stats.verifiedCarers}+` : '18+'}</div>
            <div className="mt-1 text-xs font-semibold text-slate-500 sm:text-sm">Verified caregivers on the network</div>
          </div>
          <div className="py-6 pl-4 lg:px-6">
            <div className="tnum text-2xl font-extrabold text-brand-700 sm:text-3xl">5 min</div>
            <div className="mt-1 text-xs font-semibold text-slate-500 sm:text-sm">Response timer with auto-next match</div>
          </div>
          <div className="py-6 pr-4 lg:px-6">
            <div className="tnum text-2xl font-extrabold text-brand-700 sm:text-3xl">100%</div>
            <div className="mt-1 text-xs font-semibold text-slate-500 sm:text-sm">In-person ID &amp; police vetting</div>
          </div>
          <div className="py-6 pl-4 lg:px-6">
            <div className="tnum text-2xl font-extrabold text-brand-700 sm:text-3xl">80%</div>
            <div className="mt-1 text-xs font-semibold text-slate-500 sm:text-sm">Direct earnings kept by caregivers</div>
          </div>
        </div>
      </section>

      {/* ── 3. PAIN POINT VS. DAILYHOMECARE STANDARD (Emoha/Portea) ─ */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-xs font-extrabold tracking-widest text-brand-600 uppercase">Why families switch</span>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Stop guessing with unverified phone referrals
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Arranging reliable home help shouldn’t mean calling ten contacts and worrying who will show up.
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            <div className="rounded-3xl border border-rose-200/80 bg-white p-7 shadow-xs">
              <div className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700">
                <X className="h-3.5 w-3.5" /> Informal agencies &amp; random referrals
              </div>
              <ul className="mt-5 space-y-3.5 text-sm text-slate-600 sm:text-base">
                {[
                  'No police verification or confirmed identity documents',
                  'Last-minute cancellations with no backup caregiver',
                  'Unclear pricing, surprise extra charges, or middleman markups',
                  'No arrival proof for family members living in another city',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-rose-100 text-rose-600">
                      <X className="h-3.5 w-3.5" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-3xl border-2 border-brand-500 bg-gradient-to-br from-brand-50/70 via-white to-white p-7 shadow-md shadow-brand-600/5">
              <div className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white">
                <Check className="h-3.5 w-3.5" /> The DailyHomeCare Standard
              </div>
              <ul className="mt-5 space-y-3.5 text-sm font-medium text-slate-800 sm:text-base">
                {[
                  'In-person verification interview, masked ID, police check & 2 reference calls',
                  'Nearest verified caregivers first + auto-offers to next closest if busy (up to 5 tries)',
                  'Transparent hourly pricing: 80% goes straight to the caregiver, zero hidden fees',
                  'Address hidden until confirmed + 4-digit OTP check-in & live status timeline',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ── 4. MODULAR SERVICES CATALOG (Urban Company Clarity) ──── */}
      <section id="services" className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-brand-600 uppercase">
                <Sparkles className="h-3.5 w-3.5" /> Transparent Care Catalog
              </span>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
                Choose the exact care your family needs
              </h2>
            </div>
            <button
              type="button"
              onClick={() => goCustomer()}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:text-brand-800"
            >
              Browse all nearby caregivers <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {services.map((s) => {
              const extra = SERVICE_DETAILS[s.code];
              return (
                <article
                  key={s.id}
                  className="group flex flex-col rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6 transition hover:-translate-y-1 hover:border-brand-300 hover:bg-white hover:shadow-xl hover:shadow-slate-900/5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
                      <ServiceIcon code={s.code} />
                    </span>
                    <div className="text-right">
                      <div className="tnum text-base font-extrabold text-slate-900">
                        {rupees(s.minRatePaise)}<span className="text-xs font-semibold text-slate-500">/hr</span>
                      </div>
                      <div className="text-[11px] font-semibold text-slate-400">Starting rate</div>
                    </div>
                  </div>

                  <h3 className="mt-4 text-lg font-extrabold text-slate-900">{s.name[lang]}</h3>
                  <p className="mt-1 text-sm text-slate-600">{s.description}</p>

                  {extra && (
                    <ul className="mt-4 flex-1 space-y-2 border-t border-slate-100 pt-4 text-xs font-medium text-slate-600 sm:text-sm">
                      {extra.includes.map((inc) => (
                        <li key={inc} className="flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-600" />
                          <span>{inc}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <button
                    type="button"
                    onClick={() => goCustomer(s.code)}
                    className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-50 px-4 text-sm font-bold text-brand-800 transition group-hover:bg-brand-600 group-hover:text-white"
                  >
                    Book {s.name.en} <ArrowRight className="h-4 w-4" />
                  </button>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── 4B. REAL-LIFE HOUSEHOLD CARE SCENARIOS ────────────────── */}
      <CareScenariosSection onBook={(code) => goCustomer(code)} />

      {/* ── 5. HOW IT WORKS (Interactive Customer vs Caregiver Toggle) ─ */}
      <section id="how-it-works" className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Simple from tap to doorstep
            </h2>
            <p className="mt-2 text-slate-600">Switch tabs to see how DailyHomeCare works for families and for caregivers.</p>

            <div className="mt-6 inline-flex rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
              <button
                type="button"
                onClick={() => setHowTab('customer')}
                className={`rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                  howTab === 'customer' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                For Patients &amp; Families
              </button>
              <button
                type="button"
                onClick={() => setHowTab('carer')}
                className={`rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                  howTab === 'carer' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                For Caregivers / Helpers
              </button>
            </div>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {(howTab === 'customer'
              ? [
                  {
                    num: '01',
                    Icon: MapPin,
                    title: 'See nearest verified caregivers first',
                    body: 'Pick your care type, live location or address, and time slot. Every card shows distance in km, estimated arrival time, ratings, and languages spoken.',
                  },
                  {
                    num: '02',
                    Icon: Clock,
                    title: 'Book with 5-min auto-backup',
                    body: 'Book a specific caregiver or tap Auto-Book Nearest. If they don’t accept within 5 minutes (2 min for emergencies), we automatically offer to the next closest caregiver.',
                  },
                  {
                    num: '03',
                    Icon: KeyRound,
                    title: '4-digit OTP check-in & peace of mind',
                    body: 'Your full street address releases only after acceptance. Share your 4-digit visit code at the door to confirm arrival and track completion.',
                  },
                ]
              : [
                  {
                    num: '01',
                    Icon: UserCheck,
                    title: 'Register & upload masked KYC',
                    body: 'Set your live home location, travel radius, services, hourly rates, and weekly schedule. Upload masked ID & verification documents securely.',
                  },
                  {
                    num: '02',
                    Icon: ShieldCheck,
                    title: 'Earn your Verified badge',
                    body: 'Complete a quick in-person verification with our team. Once approved, toggle Online to receive live nearby booking requests.',
                  },
                  {
                    num: '03',
                    Icon: Wallet,
                    title: 'Keep 80% with zero double-booking',
                    body: 'Accept visits that fit your schedule — our system blocks overlapping slots automatically with a 30-min travel buffer so you’re never rushed.',
                  },
                ]
            ).map(({ num, Icon, title, body }) => (
              <div key={num} className="relative rounded-3xl border border-slate-200 bg-white p-7 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
                    <Icon className="h-6 w-6" />
                  </span>
                  <span className="tnum text-3xl font-extrabold text-brand-100">{num}</span>
                </div>
                <h3 className="mt-5 text-lg font-extrabold text-slate-900">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 5B. INSIDE A LIVE VISIT (Chat, Privacy Lifecycle, Ratings) */}
      <LiveVisitExperienceSection />

      {/* ── 6. TRUST & SAFETY ARCHITECTURE (Care.com + Honor) ────── */}
      <section id="safety" className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-xs font-extrabold tracking-widest text-brand-600 uppercase">Trust &amp; Safety First</span>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Every visit protected at every step
            </h2>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { Icon: ShieldCheck, title: 'In-Person Vetting', desc: 'Masked Aadhaar/PAN, police verification, certificate check, 2 references, and an in-person interview.' },
              { Icon: Lock, title: 'DPDP Privacy', desc: 'Health notes & exact house address stay locked until booking acceptance. Zero raw Aadhaar numbers stored.' },
              { Icon: CalendarCheck, title: 'Slot Lock + Buffer', desc: 'Transactional slot locking + 30-minute travel buffer between bookings prevents double-booked caregivers.' },
              { Icon: Zap, title: '30-Min Emergency', desc: 'Urgent help matches only live online caregivers within radius with a fast 2-minute acceptance countdown.' },
            ].map(({ Icon, title, desc }) => (
              <div key={title} className="rounded-2xl border border-slate-200 bg-[#fbfdfc] p-6">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
                  <Icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-base font-extrabold text-slate-900">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 6B. 7-POINT IN-PERSON KYC & VETTING DEEP DIVE ─────────── */}
      <VettingDeepDiveSection onBook={(code) => goCustomer(code)} />

      {/* ── 6C. TRANSPARENT PRICING & FAIR CANCELLATION POLICY ────── */}
      <PricingTransparencySection />

      {/* ── 7. NRI FAMILY EDITORIAL SECTION (with /nri-family.jpg) ─ */}
      <section id="nri" className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-8 overflow-hidden rounded-3xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 p-7 text-white shadow-xl sm:p-10 lg:grid-cols-12 lg:gap-12 lg:p-12">
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1 text-xs font-bold text-brand-100">
                <Globe2 className="h-4 w-4" /> For NRI &amp; Outstation Families
              </div>
              <h2 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
                Care for your parents at home — from anywhere in the world
              </h2>
              <p className="mt-4 text-base leading-relaxed text-brand-100">
                Whether you live in another Indian city or abroad in London, Toronto, or New Jersey, book vetted daily care for your parents with full transparency, OTP visit confirmation, and large-text Gujarati &amp; Hindi screens built for seniors.
              </p>
              <ul className="mt-6 space-y-2.5 text-sm font-medium text-white/95">
                <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-brand-200" /> Save your parents’ home address &amp; book remotely</li>
                <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-brand-200" /> Track Requested → On the Way → Checked In → Completed</li>
                <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-brand-200" /> Elderly-friendly Gujarati &amp; Hindi interface with A+ text size</li>
              </ul>
              <button
                type="button"
                onClick={() => goCustomer()}
                className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-extrabold text-brand-800 shadow-md transition hover:bg-brand-50"
              >
                <Users className="h-4 w-4" /> Book Care for Parents <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="lg:col-span-6">
              <img
                src="/nri-family.jpg"
                alt="Elderly couple smiling on a video call with family abroad while verified caregiver brings tea"
                className="aspect-[4/3] w-full rounded-2xl object-cover shadow-2xl ring-1 ring-white/15"
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── 8. BECOME A VERIFIED CARER SECTION (with /carer-team.jpg) */}
      <section id="for-carers" className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:px-8">
          <div className="order-2 lg:order-1 lg:col-span-6">
            <img
              src="/carer-team.jpg"
              alt="Smiling verified DailyHomeCare caregivers in emerald-teal uniforms"
              className="aspect-[4/3] w-full rounded-3xl object-cover shadow-xl"
            />
          </div>

          <div className="order-1 lg:order-2 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3.5 py-1 text-xs font-bold text-amber-800">
              <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" /> For Caregivers, Nurses &amp; Physiotherapists
            </div>
            <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Earn with respect, safety, and flexible local hours
            </h2>
            <p className="mt-3 text-base leading-relaxed text-slate-600">
              Join our verified home-care network. Work close to your own neighbourhood, choose your own days, and build repeat families who value your care.
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {[
                ['Keep 80% of every visit', 'Clear earnings before you accept — zero surprise deductions.'],
                ['Your local radius', 'Set a 2–20 km radius around home so travel stays short.'],
                ['Flexible weekly slots', 'Control which days & hours you appear in patient search.'],
                ['Verified trust badge', 'In-person verification helps families choose and rebook you.'],
              ].map(([title, sub]) => (
                <div key={title} className="rounded-2xl border border-slate-200 bg-[#f8fbfa] p-4">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                    <CheckCircle2 className="h-4 w-4 text-brand-600" /> {title}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{sub}</p>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={goCarer}
              className="mt-7 inline-flex min-h-13 items-center gap-2 rounded-2xl bg-brand-600 px-6 py-3.5 text-base font-bold text-white shadow-lg shadow-brand-600/20 transition hover:bg-brand-700"
            >
              Register as a Verified Caregiver <ArrowRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      </section>

      {/* ── 8B. SENIOR-FRIENDLY LANGUAGES & ACCESSIBILITY ─────────── */}
      <AccessibilityLanguageSection />

      {/* ── 9. TESTIMONIALS + COVERAGE CITIES + FAQ ────────── */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-xs font-extrabold tracking-widest text-brand-600 uppercase">Family Stories</span>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Designed with families &amp; caregivers across Gujarat
            </h2>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {TESTIMONIALS.map((item) => (
              <figure key={item.author} className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <div>
                  <div className="flex gap-1 text-amber-400">
                    {Array.from({ length: item.rating }).map((_, i) => (
                      <Star key={i} className="h-4 w-4 fill-current" />
                    ))}
                  </div>
                  <blockquote className="mt-4 text-sm leading-relaxed text-slate-700">“{item.quote}”</blockquote>
                </div>
                <figcaption className="mt-5 border-t border-slate-100 pt-4">
                  <div className="text-sm font-extrabold text-slate-900">{item.author}</div>
                  <div className="text-xs font-medium text-slate-500">{item.meta}</div>
                </figcaption>
              </figure>
            ))}
          </div>

          {/* Live Expansion Coverage Strip */}
          <div className="mt-16 rounded-3xl border border-slate-200 bg-white p-7 text-center sm:p-9">
            <h3 className="text-xl font-extrabold text-slate-900">Growing across Gujarat &amp; India</h3>
            <p className="mt-1 text-sm text-slate-500">Live GPS automatically connects you with verified caregivers nearest to your location.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {GUJARAT_CITIES.map((city) => {
                const isHere = location?.city && location.city.toLowerCase() === city.toLowerCase();
                return (
                  <span
                    key={city}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold ${
                      isHere
                        ? 'border-brand-600 bg-brand-50 text-brand-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5 text-brand-600" /> {city}{isHere ? ' (Your location)' : ''}
                  </span>
                );
              })}
            </div>
          </div>

          {/* FAQ Accordion */}
          <div className="mx-auto mt-16 max-w-3xl">
            <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">Frequently asked questions</h2>
            <div className="mt-8 space-y-3">
              {FAQS.map(([q, a], idx) => {
                const open = openFaq === idx;
                return (
                  <div key={q} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-base font-bold text-slate-900 transition hover:bg-slate-50"
                    >
                      <span>{q}</span>
                      <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180 text-brand-600' : ''}`} />
                    </button>
                    {open && <div className="border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-slate-600">{a}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── 9B. FINAL DUAL CTA BANNER ─────────────────────────────── */}
      <FinalCtaSection onBook={(code) => goCustomer(code)} onJoinCarer={goCarer} />

      {/* ── 10. FOOTER ───────────────────────────────────────────── */}
      <footer className="border-t border-slate-200 bg-slate-900 text-slate-300">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-4 lg:px-8">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2.5 text-lg font-extrabold text-white">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white">
                <HeartHandshake className="h-5 w-5" />
              </span>
              DailyHomeCare
            </div>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-400">
              Verified daily home-care marketplace across Gujarat &amp; India. Built with DPDP Act 2023 privacy standards and large-text accessibility in English, Hindi, and Gujarati.
            </p>
          </div>

          <div className="space-y-2.5 text-sm">
            <div className="font-bold text-white">Get Started</div>
            <div><Link to="/login?intent=patient" className="hover:text-white">Book a Verified Caregiver</Link></div>
            <div><Link to="/login?intent=carer" className="hover:text-white">Join as a Caregiver (80%)</Link></div>
            <div><Link to="/login?intent=admin" className="text-slate-400 hover:text-white">Admin &amp; Operations Portal</Link></div>
          </div>

          <div className="space-y-2.5 text-sm">
            <div className="font-bold text-white">24×7 Care Desk</div>
            <a href="tel:+910000000000" className="inline-flex items-center gap-2 font-bold text-brand-200 hover:text-white">
              <Phone className="h-4 w-4" /> Call to Book by Phone
            </a>
            <div className="text-xs text-slate-400">Languages: English · हिन्दी · ગુજરાતી</div>
          </div>
        </div>
      </footer>

      {/* Mobile Sticky Bottom Dual CTA Bar (Portea / Emoha India Pattern) */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-slate-200 bg-white/95 p-3 backdrop-blur-md md:hidden">
        <a
          href="tel:+910000000000"
          className="inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-800"
        >
          <Phone className="h-4 w-4 text-brand-600" /> Call Desk
        </a>
        <button
          type="button"
          onClick={() => goCustomer()}
          className="inline-flex min-h-12 flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-brand-600 text-sm font-bold text-white shadow-sm"
        >
          Book a Caregiver <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
