import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity, ArrowRight, Award, Baby, Briefcase, Calendar, Check, CheckCircle2, Clock, Copy,
  Globe2, Heart, HeartHandshake, Lock, MapPin, MessageCircle, Moon, Share2, ShieldCheck,
  Sparkles, Star, Stethoscope, User, X,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n, type Lang } from '../i18n';
import { formatDateTime, rupees } from '../utils';

interface PortfolioService {
  id: number;
  code: string;
  name: { en: string; hi: string; gu: string };
  ratePaise: number;
}

interface PortfolioReview {
  rating: number;
  comment: string | null;
  reviewerName: string;
  createdAt: string;
  reply: string | null;
  repliedAt: string | null;
}

interface PublicCaregiverPortfolio {
  slug: string;
  carerId: string;
  name: string;
  firstName: string;
  photo: string | null;
  photoThumb: string | null;
  headline: string | null;
  bio: string | null;
  verified: boolean;
  verifiedBadges: string[];
  rating: number;
  reviewCount: number;
  starBreakdown: Record<'5' | '4' | '3' | '2' | '1', number>;
  jobsCompleted: number;
  memberSince: string | null;
  experienceYears: number;
  languages: string[];
  gender: string | null;
  serviceArea: string | null;
  responseMinutes: number | null;
  services: PortfolioService[];
  priceFromPaise: number | null;
  skills: Array<{ id: number; code: string; name: { en: string; hi: string; gu: string } }>;
  pastRoles: Array<{ title: string; placeType: string; years: number }>;
  qualifications: Array<{ id: number; name: string; institute: string; year: number; verified: boolean }>;
  availabilitySummary: string | null;
  availability: Array<{ weekday: number; startTime: string; endTime: string }>;
  nextAvailableAt: string | null;
  reviews: PortfolioReview[];
  totalReviews: number;
  cancellationPolicy: string;
  allowIndexing: boolean;
  distanceKm: number | null;
}

const BADGE_LABELS: Record<string, string> = {
  id_verified: 'ID Verified',
  police_verified: 'Police Verified',
  cert_verified: 'Certificate Verified',
  photo_verified: 'Photo Verified',
  reference_checked: 'References Checked',
};

const LANG_LABELS: Record<string, string> = {
  en: 'English',
  hi: 'हिन्दी',
  gu: 'ગુજરાતી',
  mr: 'मराठी',
  pa: 'ਪੰਜਾਬੀ',
};

const GENDER_LABELS: Record<string, string> = {
  female: 'Female',
  male: 'Male',
  other: 'Other',
};

const PLACE_TYPE_LABELS: Record<string, string> = {
  hospital: 'Hospital',
  clinic: 'Clinic',
  home_care: 'Home Care',
  nursing_home: 'Nursing Home',
  ngo: 'NGO / Trust',
  other: 'Care Facility',
};

const SERVICE_DESCRIPTIONS: Record<string, string> = {
  elderly_companion: 'Warm conversation, daily routines, gentle walks, meal reminders, and dignified companionship at home.',
  nurse_visit: 'Qualified in-home clinical support for vitals checks, dressings, injections, and medication schedules.',
  physiotherapy: 'Guided mobility exercises, joint recovery, and safe strength-building sessions in the comfort of home.',
  post_surgery_care: 'Attentive transitional recovery after hospital discharge with careful monitoring and daily assistance.',
  baby_care: 'Gentle newborn and infant care support for feeding routines, hygiene, and restful family peace of mind.',
  night_shift_care: 'Dependable overnight supervision, comfort assistance, and safety monitoring throughout the night.',
};

const WEEKDAYS_ORDERED = [
  { wd: 1, short: 'Mon' },
  { wd: 2, short: 'Tue' },
  { wd: 3, short: 'Wed' },
  { wd: 4, short: 'Thu' },
  { wd: 5, short: 'Fri' },
  { wd: 6, short: 'Sat' },
  { wd: 0, short: 'Sun' },
];

const SERIF_STYLE = { fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif' };

function ServiceIcon({ code }: { code: string }) {
  const cls = 'h-6 w-6 text-[#2F5241]';
  switch (code) {
    case 'elderly_companion': return <HeartHandshake className={cls} />;
    case 'physiotherapy': return <Activity className={cls} />;
    case 'nurse_visit': return <Stethoscope className={cls} />;
    case 'baby_care': return <Baby className={cls} />;
    case 'night_shift_care': return <Moon className={cls} />;
    default: return <Heart className={cls} />;
  }
}

export default function CaregiverPortfolio() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const { lang, setLang, t } = useI18n();
  const nav = useNavigate();

  const [profile, setProfile] = useState<PublicCaregiverPortfolio | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [allReviews, setAllReviews] = useState<PortfolioReview[] | null>(null);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!slug) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    api(`/public/caregivers/${encodeURIComponent(slug)}`, { auth: Boolean(user) })
      .then((res) => {
        if (cancelled) return;
        const p: PublicCaregiverPortfolio = res.data;
        setProfile(p);
        if (p.services.length > 0) setSelectedServiceId(p.services[0].id);
      })
      .catch(() => {
        if (!cancelled) setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [slug, user]);

  useEffect(() => {
    let robotsMeta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.name = 'robots';
      document.head.appendChild(robotsMeta);
    }
    if (profile) {
      const city = profile.serviceArea ? profile.serviceArea.split(',').pop()?.trim() || profile.serviceArea : 'India';
      document.title = `${profile.name} - ${t('caregiverLabel')} in ${city} | DailyHomeCare`;
      robotsMeta.content = profile.allowIndexing ? 'index, follow' : 'noindex, nofollow';
    } else if (notFound) {
      document.title = `${t('profileNotAvailableTitle')} | DailyHomeCare`;
      robotsMeta.content = 'noindex, nofollow';
    }
    return () => {
      document.title = 'DailyHomeCare';
    };
  }, [profile, notFound, t]);

  const shareUrl = typeof window !== 'undefined' && profile ? `${window.location.origin}/c/${profile.slug}` : '';
  const shareText = profile
    ? `${profile.name} — Verified Caregiver${profile.serviceArea ? ` in ${profile.serviceArea}` : ''} on DailyHomeCare`
    : 'DailyHomeCare Caregiver';

  async function handleShareClick() {
    if (navigator.share && shareUrl) {
      try {
        await navigator.share({ title: shareText, text: shareText, url: shareUrl });
        return;
      } catch {
        // fallback sheet
      }
    }
    setShareOpen(true);
  }

  async function copyShareLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  async function loadAllReviews() {
    if (!profile || loadingReviews) return;
    setLoadingReviews(true);
    try {
      const res = await api(`/public/caregivers/${encodeURIComponent(profile.slug)}/reviews`, { auth: false });
      setAllReviews(res.data ?? []);
    } catch {
      // ignore
    } finally {
      setLoadingReviews(false);
    }
  }

  function handleBookDirect(overrideServiceId?: number) {
    if (!profile) return;
    const qs = new URLSearchParams({ caregiver: profile.slug });
    const svcId = overrideServiceId ?? selectedServiceId ?? profile.services[0]?.id;
    if (svcId) qs.set('serviceId', String(svcId));
    const target = `/book?${qs.toString()}`;
    if (!user) {
      nav(`/login?next=${encodeURIComponent(target)}`);
      return;
    }
    nav(target);
  }

  const selectedService = profile?.services.find((s) => s.id === selectedServiceId) ?? null;
  const stickyPricePaise = selectedService?.ratePaise ?? profile?.priceFromPaise ?? null;
  const hasCredentialsSection = Boolean(
    profile && (profile.qualifications.length > 0 || profile.pastRoles.length > 0 || profile.skills.length > 0),
  );
  const hasReviewsSection = Boolean(profile && (profile.reviewCount > 0 || profile.reviews.length > 0));
  const memberYear = profile?.memberSince ? new Date(profile.memberSince).getFullYear() : null;

  return (
    <div className="min-h-screen bg-[#FAF9F5] text-[#15232E] pb-24 lg:pb-0">
      {/* Top Website Navbar */}
      <header className="sticky top-0 z-30 border-b border-[#E7E5DC] bg-[#FAF9F5]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link to={user ? '/search' : '/'} className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#2F5241] text-white shadow-xs">
              <HeartHandshake className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <div className="text-base font-extrabold tracking-tight text-[#15232E]">
                {profile ? profile.name : 'DailyHomeCare'}
              </div>
              <div className="text-[11px] font-bold tracking-wide text-[#4A6B5B] uppercase">
                DailyHomeCare · {t('caregiverLabel')}
              </div>
            </div>
          </Link>

          {/* Desktop Smooth-Scroll Section Links */}
          {profile && (
            <nav className="hidden items-center gap-6 text-sm font-semibold text-[#3C4F5C] lg:flex">
              <a href="#about" className="transition hover:text-[#2F5241]">About</a>
              {profile.services.length > 0 && <a href="#services" className="transition hover:text-[#2F5241]">Services</a>}
              {hasCredentialsSection && <a href="#credentials" className="transition hover:text-[#2F5241]">Credentials</a>}
              {hasReviewsSection && <a href="#reviews" className="transition hover:text-[#2F5241]">Reviews</a>}
              <a href="#book-section" className="transition hover:text-[#2F5241]">Availability</a>
            </nav>
          )}

          <div className="flex items-center gap-2">
            {profile && (
              <>
                <button
                  type="button"
                  onClick={handleShareClick}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#D8D6CC] bg-white px-3.5 text-sm font-bold text-[#15232E] transition hover:border-[#2F5241]"
                >
                  <Share2 className="h-4 w-4 text-[#2F5241]" />
                  <span className="hidden sm:inline">{t('shareProfile')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleBookDirect()}
                  className="hidden min-h-11 items-center gap-1.5 rounded-xl bg-[#2F5241] px-4 text-sm font-bold text-white shadow-xs transition hover:bg-[#244032] lg:inline-flex"
                >
                  {t('bookCaregiverPrefix')} {profile.firstName}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Loading State */}
      {loading && (
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-12 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="h-80 animate-pulse rounded-3xl bg-[#ECEAE2] lg:col-span-7" />
            <div className="h-80 animate-pulse rounded-3xl bg-[#ECEAE2] lg:col-span-5" />
          </div>
        </div>
      )}

      {/* 404 Not Available */}
      {!loading && notFound && (
        <main className="mx-auto max-w-xl px-4 py-20 text-center">
          <div className="rounded-3xl border border-[#E6E4DC] bg-white p-10 shadow-xs">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#EAF1EC] text-[#2F5241]">
              <User className="h-8 w-8" />
            </div>
            <h1 style={SERIF_STYLE} className="mt-5 text-3xl font-bold text-[#15232E]">
              {t('profileNotAvailableTitle')}
            </h1>
            <p className="mt-3 text-base text-[#546470]">{t('profileNotAvailableDesc')}</p>
            <Link
              to={user ? '/search' : '/'}
              className="mt-7 inline-flex min-h-12 items-center justify-center rounded-xl bg-[#2F5241] px-6 text-base font-bold text-white hover:bg-[#244032]"
            >
              {t('showNearbyCaregivers')}
            </Link>
          </div>
        </main>
      )}

      {/* MAIN ONE-PAGE PORTFOLIO WEBSITE */}
      {!loading && profile && (
        <>
          {/* 1. EDITORIAL HERO SECTION */}
          <section className="overflow-x-clip border-b border-[#EAE8E0] bg-[#FAF9F5]">
            <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-12 lg:py-16">
              {/* Left Copy & Trust Cards */}
              <div className="lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#D4E2D9] bg-[#EAF1EC] px-3.5 py-1.5 text-xs font-bold text-[#2F5241]">
                  <span className="h-2 w-2 rounded-full bg-[#2F5241]" />
                  <span>{t('verifiedTick')} {t('caregiverLabel')} · Accepting Home Care Bookings</span>
                </div>

                <h1
                  style={SERIF_STYLE}
                  className="mt-5 text-4xl font-bold leading-[1.12] tracking-tight text-[#15232E] sm:text-5xl"
                >
                  {profile.headline ? (
                    <>
                      {profile.headline}{' '}
                      <span className="italic text-[#2F5241]">with Dignity &amp; Care</span>
                    </>
                  ) : (
                    <>
                      Compassionate In-Home Care That Honors{' '}
                      <span className="italic text-[#2F5241]">Dignity &amp; Independence</span>
                    </>
                  )}
                </h1>

                <p className="mt-5 max-w-2xl text-base leading-relaxed text-[#4C5C68] sm:text-lg">
                  Hello, I&apos;m <b className="text-[#15232E]">{profile.name}</b>.{' '}
                  {profile.experienceYears > 0 && `With ${profile.experienceYears}+ years of hands-on care experience, `}
                  {profile.bio
                    ? (profile.bio.length > 220 ? `${profile.bio.slice(0, 220).trim()}…` : profile.bio)
                    : 'I am dedicated to helping seniors and recovering adults thrive safely in the comfort of their own homes.'}
                </p>

                {/* Primary & Secondary CTAs */}
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleBookDirect()}
                    className="inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-[#2F5241] px-7 text-base font-bold text-white shadow-sm transition hover:bg-[#244032]"
                  >
                    <span>{t('bookCaregiverPrefix')} {profile.firstName}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  {profile.services.length > 0 && (
                    <a
                      href="#services"
                      className="inline-flex min-h-13 items-center justify-center rounded-full border border-[#D4D2C8] bg-white px-6 text-base font-bold text-[#15232E] transition hover:border-[#2F5241]"
                    >
                      Explore Care Services
                    </a>
                  )}
                </div>

                {/* 3 Editorial Trust Highlight Cards */}
                <div className="mt-8 grid gap-3 border-t border-[#E6E4DC] pt-7 sm:grid-cols-3">
                  <div className="flex items-start gap-3 rounded-2xl border border-[#EAE8E0] bg-white p-3.5 shadow-2xs">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#EAF1EC] text-[#2F5241]">
                      <ShieldCheck className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-[#15232E]">Verified Caregiver</div>
                      <div className="mt-0.5 text-xs font-medium text-[#5C6C78]">
                        {profile.verifiedBadges.length > 0
                          ? profile.verifiedBadges.slice(0, 2).map((b) => BADGE_LABELS[b] ?? b).join(' & ')
                          : 'Identity & KYC Checked'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 rounded-2xl border border-[#EAE8E0] bg-white p-3.5 shadow-2xs">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#EAF1EC] text-[#2F5241]">
                      <Clock className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="tnum text-sm font-extrabold text-[#15232E]">
                        {profile.experienceYears > 0 ? `${profile.experienceYears}+ Years Experience` : 'Dedicated Caregiver'}
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-[#5C6C78]">
                        {profile.jobsCompleted > 0
                          ? `${profile.jobsCompleted} ${t('jobsCompletedLabel')}`
                          : (memberYear ? `${t('memberSinceLabel')} ${memberYear}` : 'Verified on DailyHomeCare')}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 rounded-2xl border border-[#EAE8E0] bg-white p-3.5 shadow-2xs">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#EAF1EC] text-[#2F5241]">
                      <MapPin className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold text-[#15232E]">
                        {profile.serviceArea || 'Local Home Visits'}
                      </div>
                      <div className="mt-0.5 truncate text-xs font-medium text-[#5C6C78]">
                        {profile.distanceKm != null
                          ? `${profile.distanceKm.toFixed(1)} km from your home`
                          : profile.languages.map((l) => LANG_LABELS[l] ?? l.toUpperCase()).slice(0, 3).join(', ')}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Layered Framed Portrait Card */}
              <div className="mx-auto w-full max-w-md lg:col-span-5">
                <div className="relative">
                  {/* Soft tilted sage backdrop */}
                  <div className="absolute -inset-2.5 rotate-2 rounded-[2rem] bg-gradient-to-br from-[#D9E5DD] via-[#E5ECE6] to-[#EAE4D8]" />
                  <div className="relative overflow-hidden rounded-[1.75rem] border-[6px] border-white bg-[#EAF1EC] shadow-xl">
                    <div className="aspect-square w-full">
                      {profile.photo ? (
                        <img src={profile.photo} alt={profile.name} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#EAF1EC] to-[#DCE8E0] text-[#4A6B5B]">
                          <div className="grid h-24 w-24 place-items-center rounded-full bg-white/80 shadow-xs">
                            <User className="h-12 w-12 text-[#2F5241]" />
                          </div>
                          <span className="mt-3 text-sm font-bold text-[#2F5241]">{profile.name}</span>
                        </div>
                      )}
                    </div>

                    {/* Floating Bottom Credential Overlay */}
                    <div className="absolute inset-x-3.5 bottom-3.5 flex items-center justify-between gap-3 rounded-2xl bg-white/95 px-4 py-3 shadow-lg backdrop-blur-xs">
                      <div className="min-w-0">
                        <div className="text-[10px] font-extrabold tracking-wider text-[#4A6B5B] uppercase">
                          DIRECT CARE PROVIDER
                        </div>
                        <div className="truncate text-base font-extrabold text-[#15232E]">{profile.name}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="tnum inline-flex items-center gap-1 text-sm font-extrabold text-amber-600">
                          <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
                          <span>{profile.reviewCount > 0 ? profile.rating.toFixed(1) : 'New'}</span>
                        </div>
                        {profile.reviewCount > 0 && (
                          <div className="text-[11px] font-semibold text-[#5C6C78]">
                            ({profile.reviewCount} {profile.reviewCount === 1 ? 'Family' : 'Families'})
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. ABOUT & CARE PHILOSOPHY (2-Column Editorial Split) */}
          <section id="about" className="border-b border-[#EAE8E0] bg-white">
            <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
              {/* Left Deep Forest Green Commitment Card */}
              <div className="lg:col-span-5">
                <div className="relative overflow-hidden rounded-3xl bg-[#2F5241] p-7 text-white shadow-lg sm:p-9">
                  <div className="pointer-events-none absolute -top-10 -right-10 h-40 w-40 rounded-full bg-white/5" />
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/15">
                    <Heart className="h-5 w-5 text-white" />
                  </span>
                  <div className="mt-6 text-xs font-extrabold tracking-widest text-[#B8D2C4] uppercase">
                    MY PERSONAL COMMITMENT
                  </div>
                  <blockquote style={SERIF_STYLE} className="mt-4 text-xl leading-relaxed font-medium sm:text-2xl">
                    “A pledge to respect dignity, independence, and quality of life—treating every patient with the same patience, attentiveness, and kindness I would offer my own family.”
                  </blockquote>

                  {/* Exact Verified Badges */}
                  {profile.verifiedBadges.length > 0 && (
                    <div className="mt-6 flex flex-wrap gap-2 border-t border-white/15 pt-5">
                      {profile.verifiedBadges.map((b) => (
                        <span
                          key={b}
                          className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#A7E3C2]" />
                          {BADGE_LABELS[b] ?? b.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right About Bio + Quick Facts Pillars */}
              <div className="lg:col-span-7">
                <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                  ABOUT {profile.firstName.toUpperCase()} &amp; CARE APPROACH
                </div>
                <h2 style={SERIF_STYLE} className="mt-2.5 text-3xl font-bold leading-tight text-[#15232E] sm:text-4xl">
                  Personalized Care Built on Trust, Patience &amp; Genuine Connection
                </h2>

                {profile.bio && (
                  <div className="mt-4">
                    <p className={`whitespace-pre-line break-words text-base leading-relaxed text-[#4C5C68] ${!bioExpanded && profile.bio.length > 260 ? 'line-clamp-4' : ''}`}>
                      {profile.bio}
                    </p>
                    {profile.bio.length > 260 && (
                      <button
                        type="button"
                        onClick={() => setBioExpanded((v) => !v)}
                        className="mt-2 text-sm font-extrabold text-[#2F5241] hover:underline"
                      >
                        {bioExpanded ? t('showLess') : t('readMore')}
                      </button>
                    )}
                  </div>
                )}

                {/* Quick Facts Grid */}
                <div className="mt-7 grid gap-3 sm:grid-cols-3">
                  {profile.languages.length > 0 && (
                    <div className="rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#2F5241]">
                        <Globe2 className="h-4 w-4" /> Languages
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-[#15232E]">
                        {profile.languages.map((l) => LANG_LABELS[l] ?? l.toUpperCase()).join(', ')}
                      </div>
                    </div>
                  )}
                  {profile.gender && (
                    <div className="rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#2F5241]">
                        <User className="h-4 w-4" /> Caregiver Profile
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-[#15232E]">
                        {GENDER_LABELS[profile.gender] ?? profile.gender}
                        {memberYear ? ` · Since ${memberYear}` : ''}
                      </div>
                    </div>
                  )}
                  {(profile.responseMinutes != null || profile.serviceArea) && (
                    <div className="rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#2F5241]">
                        <Sparkles className="h-4 w-4" /> {profile.responseMinutes != null ? 'Response Time' : 'Service Area'}
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-[#15232E]">
                        {profile.responseMinutes != null ? `Usually replies in ~${profile.responseMinutes} min` : profile.serviceArea}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* 3. SERVICES & HOURLY RATES (3-Column Card Grid) */}
          {profile.services.length > 0 && (
            <section id="services" className="border-b border-[#EAE8E0] bg-[#FAF9F5]">
              <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:py-20">
                <div className="mx-auto max-w-2xl text-center">
                  <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                    TAILORED IN-HOME SUPPORT
                  </div>
                  <h2 style={SERIF_STYLE} className="mt-2.5 text-3xl font-bold text-[#15232E] sm:text-4xl">
                    Compassionate Services Offered
                  </h2>
                  <p className="mt-3 text-base text-[#546470]">
                    {t('tapServiceToSelect')}. Transparent hourly pricing with payments protected in DailyHomeCare.
                  </p>
                </div>

                <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {profile.services.map((s) => {
                    const active = selectedServiceId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedServiceId(s.id)}
                        className={`flex flex-col justify-between rounded-3xl border-2 bg-white p-6 text-left transition ${
                          active
                            ? 'border-[#2F5241] shadow-md ring-4 ring-[#2F5241]/10'
                            : 'border-[#EAE8E0] shadow-2xs hover:-translate-y-0.5 hover:border-[#B9CEC1] hover:shadow-md'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#EAF1EC]">
                              <ServiceIcon code={s.code} />
                            </span>
                            <div className="tnum text-right">
                              <div className="text-xl font-extrabold text-[#2F5241]">{rupees(s.ratePaise)}</div>
                              <div className="text-xs font-semibold text-[#647480]">per hour</div>
                            </div>
                          </div>

                          <h3 className="mt-5 text-lg font-extrabold text-[#15232E]">
                            {s.name[lang] || s.name.en}
                          </h3>
                          <p className="mt-2 text-sm leading-relaxed text-[#546470]">
                            {SERVICE_DESCRIPTIONS[s.code] || 'Attentive, respectful in-home care tailored to your loved one’s daily needs.'}
                          </p>
                        </div>

                        <div className="mt-5 flex items-center justify-between border-t border-[#F0EFE9] pt-4 text-xs font-extrabold">
                          <span className={active ? 'text-[#2F5241]' : 'text-[#5C6C78]'}>
                            {active ? 'Selected for Direct Booking ✓' : 'Tap to select this service'}
                          </span>
                          <span className="text-[#2F5241]">→</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* 4. VERIFIED QUALIFICATIONS, SKILLS & CAREER JOURNEY */}
          {hasCredentialsSection && (
            <section id="credentials" className="border-b border-[#EAE8E0] bg-white">
              <div className="mx-auto grid max-w-6xl items-start gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
                {/* Left: Qualifications & Skills */}
                <div className="space-y-6 lg:col-span-6">
                  <div>
                    <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                      TRAINING &amp; CREDENTIALS
                    </div>
                    <h2 style={SERIF_STYLE} className="mt-2.5 text-3xl font-bold text-[#15232E] sm:text-4xl">
                      Verified Qualifications &amp; Skills
                    </h2>
                    <p className="mt-2.5 text-base text-[#546470]">
                      Your loved one&apos;s safety is our highest priority. Certificates marked with a verified tick have been inspected by DailyHomeCare.
                    </p>
                  </div>

                  {profile.qualifications.length > 0 && (
                    <div className="space-y-3">
                      {profile.qualifications.map((q) => (
                        <div key={q.id} className="flex items-start gap-4 rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#2F5241] text-white">
                            <Award className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-base font-extrabold text-[#15232E]">{q.name}</div>
                              {q.verified && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
                                  <CheckCircle2 className="h-3.5 w-3.5" /> {t('verifiedTick')}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 text-sm text-[#546470]">
                              {q.institute} · {q.year}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {profile.skills.length > 0 && (
                    <div>
                      <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                        {t('skillsHeading')}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {profile.skills.map((sk) => (
                          <span
                            key={sk.id}
                            className="rounded-full border border-[#D4E2D9] bg-[#EAF1EC] px-3.5 py-1.5 text-sm font-bold text-[#2F5241]"
                          >
                            {sk.name[lang] || sk.name.en}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: Career Journey Timeline */}
                {profile.pastRoles.length > 0 && (
                  <div className="rounded-3xl border border-[#EAE8E0] bg-[#FAF9F5] p-6 sm:p-8 lg:col-span-6">
                    <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                      CAREER JOURNEY
                    </div>
                    <h3 style={SERIF_STYLE} className="mt-2 text-2xl font-bold text-[#15232E]">
                      {profile.experienceYears > 0 ? `${profile.experienceYears}+ Years of Dedicated Care Experience` : 'Hands-On Care Experience'}
                    </h3>

                    <div className="relative mt-6 space-y-6 pl-7 before:absolute before:top-2 before:bottom-2 before:left-2.5 before:w-0.5 before:bg-[#C6D8CC]">
                      {profile.pastRoles.map((r, i) => (
                        <div key={`${r.title}-${i}`} className="relative">
                          <span className={`absolute -left-7 top-1.5 h-3.5 w-3.5 rounded-full border-2 border-white ${i === 0 ? 'bg-[#2F5241]' : 'bg-[#7A9B89]'}`} />
                          <span className="tnum inline-block rounded-full bg-[#EAF1EC] px-2.5 py-0.5 text-xs font-extrabold text-[#2F5241]">
                            {r.years} {r.years === 1 ? 'Year' : 'Years'}
                          </span>
                          <div className="mt-1.5 text-base font-extrabold text-[#15232E]">{r.title}</div>
                          <div className="flex items-center gap-1.5 text-sm font-medium text-[#546470]">
                            <Briefcase className="h-3.5 w-3.5" />
                            <span>{PLACE_TYPE_LABELS[r.placeType] ?? r.placeType}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 5. FAMILY REVIEWS ("Words from Families") */}
          {hasReviewsSection && (
            <section id="reviews" className="border-b border-[#EAE8E0] bg-[#FAF9F5]">
              <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:py-20">
                <div className="mx-auto max-w-2xl text-center">
                  <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                    TRUSTED BY LOCAL FAMILIES
                  </div>
                  <h2 style={SERIF_STYLE} className="mt-2.5 text-3xl font-bold text-[#15232E] sm:text-4xl">
                    Words from Families {profile.firstName} Has Served
                  </h2>
                  <div className="mt-4 inline-flex items-center gap-3 rounded-full border border-[#E6E4DC] bg-white px-5 py-2 shadow-2xs">
                    <span className="tnum inline-flex items-center gap-1 text-lg font-extrabold text-amber-600">
                      <Star className="h-5 w-5 fill-amber-400 text-amber-500" />
                      {profile.rating.toFixed(1)}
                    </span>
                    <span className="text-sm font-semibold text-[#546470]">
                      Based on {profile.reviewCount} verified {profile.reviewCount === 1 ? 'review' : 'reviews'}
                    </span>
                  </div>
                </div>

                {/* Star Breakdown Bar */}
                <div className="mx-auto mt-6 max-w-md space-y-1.5 rounded-2xl border border-[#EAE8E0] bg-white p-4">
                  {(['5', '4', '3', '2', '1'] as const).map((star) => {
                    const count = profile.starBreakdown[star] ?? 0;
                    const pct = profile.totalReviews > 0 ? Math.round((count / profile.totalReviews) * 100) : 0;
                    return (
                      <div key={star} className="flex items-center gap-2.5 text-xs font-bold text-[#546470]">
                        <span className="tnum w-5">{star}★</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#EFECE3]">
                          <div className="h-full rounded-full bg-amber-400" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="tnum w-6 text-right text-[#6C7C88]">{count}</span>
                      </div>
                    );
                  })}
                </div>

                {(allReviews ?? profile.reviews).length > 0 && (
                  <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                    {(allReviews ?? profile.reviews).map((rv, idx) => (
                      <article key={idx} className="flex flex-col justify-between rounded-3xl border border-[#EAE8E0] bg-white p-6 shadow-2xs">
                        <div>
                          <div className="flex items-center gap-0.5 text-amber-400">
                            {Array.from({ length: Math.max(1, Math.min(5, Math.round(rv.rating))) }).map((_, i) => (
                              <Star key={i} className="h-4 w-4 fill-amber-400" />
                            ))}
                          </div>
                          {rv.comment && (
                            <p className="mt-3.5 italic leading-relaxed text-[#384955]">
                              “{rv.comment}”
                            </p>
                          )}
                          {rv.reply && (
                            <div className="mt-3 rounded-xl border-l-4 border-[#2F5241] bg-[#FAF9F5] px-3.5 py-2.5 text-sm text-[#4C5C68]">
                              <div className="text-xs font-extrabold text-[#2F5241]">Reply from {profile.firstName}</div>
                              <p className="mt-0.5">{rv.reply}</p>
                            </div>
                          )}
                        </div>
                        <div className="mt-5 border-t border-[#F0EFE9] pt-3.5 text-sm font-extrabold text-[#15232E]">
                          {rv.reviewerName}
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                {!allReviews && profile.totalReviews > profile.reviews.length && (
                  <div className="mt-7 text-center">
                    <button
                      type="button"
                      disabled={loadingReviews}
                      onClick={loadAllReviews}
                      className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#D4D2C8] bg-white px-6 text-base font-bold text-[#15232E] hover:border-[#2F5241]"
                    >
                      {loadingReviews ? 'Loading…' : t('seeAllReviews')}
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 6. AVAILABILITY, TRUST & DIRECT BOOKING SECTION */}
          <section id="book-section" className="bg-white">
            <div className="mx-auto grid max-w-6xl items-start gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
              {/* Left: Weekly Availability Grid + Trust Guarantees */}
              <div className="space-y-6 lg:col-span-6">
                <div>
                  <div className="text-xs font-extrabold tracking-widest text-[#4A6B5B] uppercase">
                    DIRECT BOOKING &amp; SCHEDULE
                  </div>
                  <h2 style={SERIF_STYLE} className="mt-2.5 text-3xl font-bold text-[#15232E] sm:text-4xl">
                    Book {profile.firstName} Directly for Home Care
                  </h2>
                  <p className="mt-2.5 text-base text-[#546470]">
                    Skip searching—send your visit request directly to {profile.name} with protected in-app booking and clear cancellation terms.
                  </p>
                </div>

                {/* Visual 7-Day Weekly Availability Card */}
                {profile.availability.length > 0 && (
                  <div className="rounded-3xl border border-[#EAE8E0] bg-[#FAF9F5] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold tracking-wider text-[#15232E] uppercase">
                        CURRENT WEEKLY AVAILABILITY
                      </span>
                      {profile.nextAvailableAt && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF1EC] px-3 py-1 text-xs font-extrabold text-[#2F5241]">
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />
                          {t('nextAvailableLabel')}: {formatDateTime(profile.nextAvailableAt)}
                        </span>
                      )}
                    </div>

                    <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-7 sm:gap-1.5">
                      {WEEKDAYS_ORDERED.map(({ wd, short }) => {
                        const slot = profile.availability.find((a) => Number(a.weekday) === wd);
                        return (
                          <div
                            key={wd}
                            className={`rounded-xl border p-2 text-center ${
                              slot
                                ? 'border-[#D4E2D9] bg-white text-[#15232E]'
                                : 'border-[#ECEAE2] bg-[#F3F2EC] text-[#98A4AE]'
                            }`}
                          >
                            <div className="text-xs font-extrabold">{short}</div>
                            <div className="tnum mt-1 text-[10px] font-bold leading-tight text-[#4A6B5B]">
                              {slot ? `${slot.startTime.slice(0, 5)}` : 'Off'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Trust & Safety Cards (no raw phone/email!) */}
                <div className="space-y-3">
                  <div className="flex items-start gap-3.5 rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#2F5241] text-white">
                      <ShieldCheck className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-sm font-extrabold text-[#15232E]">{t('verifiedByDhc')}</div>
                      <div className="mt-0.5 text-sm text-[#546470]">
                        Identity, background, and qualifications verified before going live.
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5 rounded-2xl border border-[#EAE8E0] bg-[#FAF9F5] p-4">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#2F5241] text-white">
                      <Lock className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-sm font-extrabold text-[#15232E]">{t('paymentsProtected')}</div>
                      <div className="mt-0.5 text-sm text-[#546470]">{profile.cancellationPolicy}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Direct Booking Summary Card */}
              <div className="rounded-3xl border border-[#E4E2D8] bg-[#FAF9F5] p-6 shadow-sm sm:p-8 lg:col-span-6">
                <h3 style={SERIF_STYLE} className="text-2xl font-bold text-[#15232E]">
                  Direct Booking Request
                </h3>
                <p className="mt-1.5 text-sm text-[#546470]">
                  Choose a service below to jump straight to booking {profile.name}—no search step needed.
                </p>

                {profile.services.length > 0 && (
                  <div className="mt-5">
                    <label htmlFor="portfolio-svc" className="block text-xs font-extrabold tracking-wide text-[#3C4F5C] uppercase">
                      1. Care Service Needed
                    </label>
                    <select
                      id="portfolio-svc"
                      value={selectedServiceId ?? profile.services[0].id}
                      onChange={(e) => setSelectedServiceId(Number(e.target.value))}
                      className="mt-2 min-h-12 w-full rounded-xl border border-[#D4D2C8] bg-white px-3.5 text-base font-bold text-[#15232E] focus:border-[#2F5241] focus:outline-none"
                    >
                      {profile.services.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name[lang] || s.name.en} — {rupees(s.ratePaise)}/hr
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="mt-5 rounded-2xl border border-[#E6E4DC] bg-white p-4">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-[#546470]">Selected Caregiver</span>
                    <b className="text-[#15232E]">{profile.name}</b>
                  </div>
                  {profile.serviceArea && (
                    <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-[#546470]">Service Area</span>
                      <b className="text-[#15232E]">{profile.serviceArea}</b>
                    </div>
                  )}
                  {stickyPricePaise != null && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#F0EFE9] pt-2.5 text-base">
                      <span className="font-bold text-[#546470]">Hourly Rate</span>
                      <b className="tnum text-xl font-extrabold text-[#2F5241]">{rupees(stickyPricePaise)}/hr</b>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleBookDirect()}
                  className="mt-6 inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[#2F5241] px-6 text-base font-extrabold text-white shadow-sm transition hover:bg-[#244032]"
                >
                  <span>{t('bookCaregiverPrefix')} {profile.firstName} Directly</span>
                  <Check className="h-5 w-5" />
                </button>

                <p className="mt-3 text-center text-xs font-medium text-[#647480]">
                  {user
                    ? 'Uses your saved primary address or lets you pick a map pin for a family member.'
                    : 'You will sign in with quick OTP and return right back to this booking.'}
                </p>
              </div>
            </div>
          </section>

          {/* 7. DEEP FOREST GREEN WEBSITE FOOTER */}
          <footer className="bg-[#233D30] text-[#D7E4DC]">
            <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/15 text-white">
                    <HeartHandshake className="h-5 w-5" />
                  </span>
                  <span style={SERIF_STYLE} className="text-xl font-bold text-white">{profile.name}</span>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-[#B6C9BE]">
                  Verified {t('caregiverLabel').toLowerCase()} on DailyHomeCare dedicated to preserving dignity, comfort, and independence at home.
                </p>
              </div>

              <div>
                <div className="text-xs font-extrabold tracking-widest text-[#8EB09D] uppercase">QUICK NAVIGATION</div>
                <ul className="mt-3 space-y-2 text-sm font-medium">
                  <li><a href="#about" className="hover:text-white">About &amp; Care Approach</a></li>
                  {profile.services.length > 0 && <li><a href="#services" className="hover:text-white">Services &amp; Prices</a></li>}
                  {hasCredentialsSection && <li><a href="#credentials" className="hover:text-white">Qualifications &amp; Experience</a></li>}
                  {hasReviewsSection && <li><a href="#reviews" className="hover:text-white">Family Reviews</a></li>}
                  <li><a href="#book-section" className="hover:text-white">Book {profile.firstName}</a></li>
                </ul>
              </div>

              <div>
                <div className="text-xs font-extrabold tracking-widest text-[#8EB09D] uppercase">MEDICAL &amp; SAFETY NOTICE</div>
                <div className="mt-3 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs leading-relaxed text-[#C7D8CE]">
                  <b className="text-white">Important:</b> Home care support does not replace emergency hospital care. For life-threatening medical emergencies in India, please call <b className="text-white">108</b> or <b className="text-white">112</b> immediately.
                </div>
              </div>
            </div>
          </footer>

          {/* Mobile Sticky Bottom Bar (< lg) */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E4E2D8] bg-white/95 px-4 pt-3 pb-safe shadow-lg backdrop-blur-xs lg:hidden">
            <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-[#5C6C78] uppercase">
                  {selectedService ? (selectedService.name[lang] || selectedService.name.en) : t('priceFromLabel')}
                </div>
                <div className="tnum text-xl font-extrabold text-[#15232E]">
                  {stickyPricePaise != null ? `${rupees(stickyPricePaise)}/hr` : '—'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleBookDirect()}
                className="min-h-12 shrink-0 rounded-2xl bg-[#2F5241] px-6 text-base font-extrabold text-white shadow-sm hover:bg-[#244032]"
              >
                {t('bookCaregiverPrefix')} {profile.firstName}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Share Sheet Modal */}
      {shareOpen && profile && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-xs" onClick={() => setShareOpen(false)}>
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-extrabold text-[#15232E]">{t('shareProfile')} {profile.name}</h3>
              <button type="button" onClick={() => setShareOpen(false)} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 text-slate-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 rounded-xl border border-slate-200 bg-[#FAF9F5] p-3 font-mono text-sm break-all text-slate-700">
              {shareUrl}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={copyShareLink}
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-base font-bold text-slate-800 hover:bg-slate-50"
              >
                {copied ? <Check className="h-5 w-5 text-emerald-600" /> : <Copy className="h-5 w-5" />}
                <span>{copied ? t('linkCopied') : t('copyLink')}</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[#2F5241] px-4 text-base font-bold text-white hover:bg-[#244032]"
              >
                <MessageCircle className="h-5 w-5" />
                <span>{t('shareWhatsApp')}</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
