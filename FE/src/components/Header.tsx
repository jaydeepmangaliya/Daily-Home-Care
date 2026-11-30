import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight, Bell, Calendar, ChevronDown, Globe, HeartHandshake, LocateFixed,
  LogOut, MapPin, Menu, Search, ShieldCheck, User, UserCheck, X,
} from 'lucide-react';
import { api } from '../api';
import { useI18n, type Lang } from '../i18n';
import { useAuth } from '../auth';
import { useLiveLocation } from '../location';

const LANGS: [Lang, string, string][] = [
  ['en', 'EN', 'English'],
  ['hi', 'हिं', 'हिन्दी'],
  ['gu', 'ગુજ', 'ગુજરાતી'],
];
export function Header({ showLogout = false, isLanding = false }: { showLogout?: boolean; isLanding?: boolean }) {
  const { lang, setLang, t } = useI18n();
  const { user, logout } = useAuth();
  const { location, status, error: locError, detectLiveGps, setManualLocation } = useLiveLocation();
  const { pathname } = useLocation();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [locOpen, setLocOpen] = useState(false);
  const [locQuery, setLocQuery] = useState('');
  const [locResults, setLocResults] = useState<any[]>([]);
  const [locSearching, setLocSearching] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);

  useEffect(() => {
    if (!locOpen) { setLocQuery(''); setLocResults([]); return; }
    const q = locQuery.trim();
    if (q.length < 2) { setLocResults([]); return; }
    let cancelled = false;
    setLocSearching(true);
    const t = setTimeout(() => {
      api('/location/search', { query: { q }, auth: false })
        .then((r) => { if (!cancelled) setLocResults(r.data ?? []); })
        .catch(() => { if (!cancelled) setLocResults([]); })
        .finally(() => { if (!cancelled) setLocSearching(false); });
    }, 220);
    return () => { cancelled = true; clearTimeout(t); };
  }, [locQuery, locOpen]);

  const locRef = useRef<HTMLDivElement | null>(null);
  const prefsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!locOpen && !prefsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (locRef.current && !locRef.current.contains(e.target as Node)) setLocOpen(false);
      if (prefsRef.current && !prefsRef.current.contains(e.target as Node)) setPrefsOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [locOpen, prefsOpen]);

  const roles = user?.roles ?? [];
  const isAdmin = roles.includes('ADMIN');
  const isPatient = !isAdmin && roles.includes('PATIENT');
  const isCarer = !isAdmin && !isPatient && roles.includes('CARER');
  const [carerSlug, setCarerSlug] = useState<string | null>(null);

  useEffect(() => {
    if (!isCarer) { setCarerSlug(null); return; }
    let cancelled = false;
    api('/carer/profile')
      .then((r) => { if (!cancelled) setCarerSlug(r.data?.slug ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isCarer, pathname]);

  const dashboardPath = isAdmin ? '/admin' : isPatient ? '/search' : isCarer ? '/carer' : '/role';
  const roleBadge = isAdmin
    ? { label: 'Admin', cls: 'bg-purple-100 text-purple-800 border-purple-200' }
    : isCarer
      ? { label: t('term.caregiverPartner'), cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
      : isPatient
        ? { label: 'Patient', cls: 'bg-brand-50 text-brand-800 border-brand-200' }
        : null;
  const currentLangShort = LANGS.find(([l]) => l === lang)?.[1] ?? 'EN';

  const locationLabel = location
    ? location.displayName
    : status === 'detecting'
      ? 'Detecting location…'
      : 'Enable location';

  const navLinkCls = (active: boolean) =>
    `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
      active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex h-[70px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Left: Brand + Role Badge + Live Location (hidden for Admin console) */}
        <div className="relative flex shrink-0 items-center gap-2.5" ref={locRef}>
          <Link
            to={user ? dashboardPath : '/'}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-500 text-white shadow-sm shadow-brand-600/25"
          >
            <HeartHandshake className="h-5 w-5" strokeWidth={2.2} />
          </Link>

          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-2">
              <Link to={user ? dashboardPath : '/'} className="block whitespace-nowrap text-base font-extrabold tracking-tight text-slate-900 no-underline">
                {t('appName')}
              </Link>
              {roleBadge && !isLanding && (
                <span className={`hidden whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide sm:inline-flex ${roleBadge.cls}`}>
                  {roleBadge.label}
                </span>
              )}
            </div>
            {isAdmin ? (
              <div className="mt-0.5 text-xs font-semibold text-slate-500">Super-Admin Console</div>
            ) : (
              <button
                type="button"
                onClick={() => { setLocOpen((o) => !o); setPrefsOpen(false); }}
                className="mt-0.5 inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-slate-600 transition hover:text-brand-700"
                title="View or refresh live GPS location"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-600" />
                <span className="max-w-[155px] truncate sm:max-w-[200px]">{locationLabel}</span>
                {location?.source === 'gps' && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" title="Live GPS active" />
                )}
                <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
              </button>
            )}
          </div>

          {/* Live Location Popover */}
          {locOpen && (
            <div className="absolute top-14 left-0 z-50 w-80 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">Your location</span>
                {location && (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                    location.source === 'gps'
                      ? 'bg-emerald-50 text-emerald-700'
                      : location.source === 'manual'
                        ? 'bg-brand-50 text-brand-700'
                        : 'bg-amber-50 text-amber-700'
                  }`}>
                    {location.source === 'gps' ? 'Live GPS' : location.source === 'manual' ? 'Selected' : 'Approx. IP'}
                  </span>
                )}
              </div>

              {location ? (
                <div className="mt-2">
                  <div className="text-sm font-extrabold text-slate-900">{location.displayName}</div>
                  {location.area && location.area !== location.city && (
                    <div className="text-xs font-medium text-slate-500">{location.area}{location.pincode ? ` · ${location.pincode}` : ''}</div>
                  )}
                  {location.source === 'ip' && (
                    <p className="mt-1 text-[11px] font-medium text-amber-700">
                      ISP network IP may show a nearby town. Tap GPS or search your city below.
                    </p>
                  )}
                  {location.serviceable ? (
                    <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-semibold text-emerald-800">
                      {location.nearbyCarersCount ?? 1}+ verified caregivers available near {location.city}.
                    </div>
                  ) : (
                    <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs font-semibold text-amber-800">
                      No verified caregivers registered near <b>{location.city}</b> yet. Caregivers here can register anytime!
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-600">
                  Use GPS or search your city below to set your exact location.
                </p>
              )}

              {locError && <p className="mt-2 text-xs font-semibold text-rose-600">{locError}</p>}

              <button
                type="button"
                disabled={status === 'detecting'}
                onClick={() => { detectLiveGps().then((l) => { if (l) setLocOpen(false); }); }}
                className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                <LocateFixed className="h-4 w-4" />
                {status === 'detecting' ? 'Detecting GPS…' : 'Use exact live GPS'}
              </button>

              {/* Quick City / Town Search */}
              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={locQuery}
                    onChange={(e) => setLocQuery(e.target.value)}
                    placeholder="Or search city (e.g. Bhanvad, Rajkot…)"
                    className="min-h-9 w-full rounded-xl border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs font-semibold focus:border-brand-600 focus:bg-white focus:outline-none"
                  />
                </div>
                {locSearching && <div className="mt-1.5 text-[11px] font-semibold text-slate-400">Searching…</div>}
                {locResults.length > 0 && (
                  <div className="mt-1.5 max-h-44 space-y-1 overflow-y-auto">
                    {locResults.map((p: any, idx: number) => (
                      <button
                        key={`${p.displayName}-${idx}`}
                        type="button"
                        onClick={() => {
                          setManualLocation({
                            area: p.area ?? p.city,
                            city: p.city,
                            state: p.state || 'Gujarat',
                            pincode: p.pincode ?? null,
                            displayName: p.displayName,
                            lat: Number(p.lat),
                            lng: Number(p.lng),
                            serviceable: !!p.serviceable,
                            nearbyCarersCount: p.nearbyCarersCount ?? 0,
                          });
                          setLocOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-brand-50"
                      >
                        <span className="truncate font-bold text-slate-800">{p.displayName}</span>
                        <span className="shrink-0 text-[10px] font-bold text-brand-700">Set</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Center: Clean Single-Line Nav Links */}
        {isLanding && (
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Website sections">
            <a href="#services" className={navLinkCls(false)}>Services</a>
            <a href="#how-it-works" className={navLinkCls(false)}>How it works</a>
            <a href="#safety" className={navLinkCls(false)}>Safety</a>
            <a href="#nri" className={navLinkCls(false)}>NRI Family</a>
            <a href="#for-carers" className={navLinkCls(false)}>For Caregivers</a>
          </nav>
        )}

        {user && roles.length > 0 && !isLanding && (
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
            {isPatient && (
              <>
                <Link className={navLinkCls(pathname === '/search' || pathname === '/book')} to="/search">
                  <Search className="h-4 w-4" /> {t('findCarer')}
                </Link>
                <Link className={navLinkCls(pathname.startsWith('/bookings'))} to="/bookings">
                  <Calendar className="h-4 w-4" /> My bookings
                </Link>
                <Link className={navLinkCls(pathname === '/profile' || pathname === '/onboarding')} to="/profile">
                  <User className="h-4 w-4" /> Profile
                </Link>
              </>
            )}
            {isCarer && (
              <>
                <Link className={navLinkCls(pathname === '/carer')} to="/carer">
                  <Bell className="h-4 w-4" /> Requests
                </Link>
                <Link className={navLinkCls(pathname.startsWith('/carer/jobs'))} to="/carer/jobs">
                  <Calendar className="h-4 w-4" /> My jobs
                </Link>
                <Link className={navLinkCls(pathname === '/carer/onboarding')} to="/carer/onboarding">
                  <UserCheck className="h-4 w-4" /> Registration
                </Link>
                {carerSlug && (
                  <a
                    href={`/c/${carerSlug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={navLinkCls(false)}
                  >
                    <Globe className="h-4 w-4 text-brand-600" /> My Website
                  </a>
                )}
              </>
            )}
            {isAdmin && (
              <Link className={navLinkCls(pathname.startsWith('/admin'))} to="/admin">
                <ShieldCheck className="h-4 w-4" /> Command Center
              </Link>
            )}
          </nav>
        )}

        {/* Right: Single-Line Auth CTAs */}
        <div className="flex shrink-0 items-center gap-2">

          {isLanding && !user && (
            <>
              <Link
                to="/login"
                className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:border-brand-600 hover:text-brand-700"
              >
                Sign In
              </Link>
              <Link
                to="/signup?intent=patient"
                className="hidden h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-brand-600 px-4 text-sm font-bold text-white shadow-sm shadow-brand-600/20 transition hover:bg-brand-700 sm:inline-flex"
              >
                Sign Up / Book <ArrowRight className="h-4 w-4" />
              </Link>
            </>
          )}

          {isLanding && user && (
            <Link
              to={dashboardPath}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-brand-600 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700"
            >
              Open App <ArrowRight className="h-4 w-4" />
            </Link>
          )}

          {showLogout && (
            <button
              type="button"
              onClick={logout}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">{t('logout')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-700 lg:hidden"
            aria-label="Toggle menu"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile / Tablet Slide-Down Drawer */}
      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-4 lg:hidden">
          <div className="flex flex-col gap-1.5">
            {isLanding && (
              <>
                <a href="#services" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>Services</a>
                <a href="#how-it-works" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>How it works</a>
                <a href="#safety" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>Safety</a>
                <a href="#nri" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>NRI Family</a>
                <a href="#for-carers" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>For {t('term.caregiverPartner')}s</a>
              </>
            )}
            {user && !isLanding && isPatient && (
              <>
                <Link to="/search" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname === '/search')}><Search className="h-4 w-4" /> {t('findCarer')}</Link>
                <Link to="/bookings" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname.startsWith('/bookings'))}><Calendar className="h-4 w-4" /> My bookings</Link>
                <Link to="/profile" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname === '/profile')}><User className="h-4 w-4" /> Profile</Link>
              </>
            )}
            {user && !isLanding && isCarer && (
              <>
                <Link to="/carer" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname === '/carer')}><Bell className="h-4 w-4" /> Requests</Link>
                <Link to="/carer/jobs" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname.startsWith('/carer/jobs'))}><Calendar className="h-4 w-4" /> My jobs</Link>
                <Link to="/carer/onboarding" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname === '/carer/onboarding')}><UserCheck className="h-4 w-4" /> Registration</Link>
                {carerSlug && (
                  <a href={`/c/${carerSlug}`} target="_blank" rel="noopener noreferrer" onClick={() => setMobileOpen(false)} className={navLinkCls(false)}>
                    <Globe className="h-4 w-4 text-brand-600" /> Open My Website
                  </a>
                )}
              </>
            )}
            {user && !isLanding && isAdmin && (
              <Link to="/admin" onClick={() => setMobileOpen(false)} className={navLinkCls(pathname.startsWith('/admin'))}><ShieldCheck className="h-4 w-4" /> Command Center</Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
