import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Globe,
  HeartHandshake, KeyRound, Lock, ShieldCheck, Smartphone, Sparkles, Stethoscope,
} from 'lucide-react';
import { api, tokens } from '../api';
import { useAuth } from '../auth';
import { useI18n, type Lang } from '../i18n';

type SignupRole = 'PATIENT' | 'CARER';

const LANGS: [Lang, string][] = [
  ['en', 'EN'],
  ['hi', 'हिं'],
  ['gu', 'ગુજ'],
];

export default function Login({ initialAuthMode }: { initialAuthMode?: 'signin' | 'signup' }) {
  const { t, lang, setLang } = useI18n();
  const { refreshUser } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const intent = params.get('intent'); // 'patient' | 'caregiver' | 'admin' | null
  const modeParam = params.get('mode');
  const nextParam = params.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(() =>
    initialAuthMode ?? (modeParam === 'signup' ? 'signup' : 'signin'),
  );
  const [signupRole, setSignupRole] = useState<SignupRole>(() =>
    intent === 'carer' ? 'CARER' : 'PATIENT',
  );
  const [fullName, setFullName] = useState('');

  const [method, setMethod] = useState<'phone' | 'email'>(() => (intent === 'admin' ? 'email' : 'phone'));
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [requestId, setRequestId] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [agree, setAgree] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  const otp = otpDigits.join('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  function routeForRoles(roles: string[], hasName: boolean) {
    if (roles.length === 0) return '/role';
    if (roles.includes('ADMIN')) return '/admin';
    if (roles.includes('PATIENT')) {
      if (safeNext) return safeNext;
      return hasName ? '/search' : '/onboarding';
    }
    if (roles.includes('CARER')) return '/carer';
    return '/search';
  }

  function switchAuthMode(next: 'signin' | 'signup') {
    setAuthMode(next);
    if (next === 'signup') setMethod('phone');
    setStep('phone');
    setError('');
  }

  function handleOtpChange(idx: number, raw: string) {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      chars.forEach((ch, i) => { next[i] = ch; });
      setOtpDigits(next);
      otpRefs.current[Math.min(chars.length, 5)]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = clean;
    setOtpDigits(next);
    if (clean && idx < 5) otpRefs.current[idx + 1]?.focus();
  }

  function handleOtpKeyDown(idx: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    }
  }

  async function send() {
    setError('');
    if (authMode === 'signup' && fullName.trim().length < 2) {
      return setError('Please enter your full name (at least 2 characters).');
    }
    if (!agree) return setError(t('consentNeeded'));
    setBusy(true);
    try {
      const { data } = await api('/auth/otp/send', { method: 'POST', body: { phone }, auth: false });
      setRequestId(data.requestId);
      setDevOtp(data.devOtp ?? null);
      setCooldown(data.resendAfter ?? 30);
      setOtpDigits(['', '', '', '', '', '']);
      setStep('otp');
      setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(codeOverride?: string) {
    const code = codeOverride ?? otp;
    if (code.length !== 6) return;
    setError('');
    setBusy(true);
    try {
      const { data } = await api('/auth/otp/verify', {
        method: 'POST',
        body: { phone, otp: code, requestId, deviceId: 'web' },
        auth: false,
      });
      tokens.set(data.accessToken, data.refreshToken);
      for (const type of ['terms', 'privacy', 'health_data'] as const) {
        await api('/me/consents', { method: 'POST', body: { type, version: 'v1', granted: true, device: 'web' } });
      }

      if (authMode === 'signup' && fullName.trim().length >= 2) {
        await api('/me', { method: 'PATCH', body: { fullName: fullName.trim() } }).catch(() => {});
      }

      if (data.needsRole && authMode === 'signup') {
        const roleRes = await api('/auth/role', { method: 'POST', body: { role: signupRole } });
        tokens.set(roleRes.data.accessToken, roleRes.data.refreshToken);
        await refreshUser();
        nav(signupRole === 'CARER' ? '/carer/onboarding' : '/onboarding', { replace: true });
        return;
      }

      const u = await refreshUser();
      if (data.needsRole) {
        nav(intent === 'carer' ? '/role?prefer=CARER' : '/role', { replace: true });
      } else {
        nav(routeForRoles(u?.roles ?? [], !!u?.fullName), { replace: true });
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function emailLogin() {
    setError('');
    setBusy(true);
    try {
      const { data } = await api('/auth/email/login', {
        method: 'POST',
        body: { email, password, deviceId: 'web' },
        auth: false,
      });
      tokens.set(data.accessToken, data.refreshToken);
      const u = await refreshUser();
      nav(routeForRoles(u?.roles ?? [], !!u?.fullName), { replace: true });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function fillDemoPhone(num: string) {
    setAuthMode('signin');
    setMethod('phone');
    setStep('phone');
    setPhone(num);
    setAgree(true);
    setError('');
  }

  function fillDemoAdmin() {
    setAuthMode('signin');
    setMethod('email');
    setEmail('admin@dailyhomecare.local');
    setPassword('AdminDemo1234!');
    setError('');
  }

  const isCarerVisual = (authMode === 'signup' && signupRole === 'CARER') || intent === 'carer';
  const heroPhoto = isCarerVisual ? '/carer-team.jpg' : '/hero-care.jpg';

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-12">
      {/* ── LEFT PANEL: EDITORIAL BRANDING & TRUST STORY ─────────────── */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#063d35] p-10 text-white lg:col-span-6 lg:flex xl:p-14">
        {/* Background Editorial Photo with Rich Teal Gradient Overlay */}
        <img
          src={heroPhoto}
          alt="DailyHomeCare verified home caregiving"
          className="absolute inset-0 h-full w-full object-cover opacity-35 transition-opacity duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#042f29]/95 via-[#074d43]/85 to-[#0b6e5f]/80" />
        <div className="pointer-events-none absolute -right-24 -bottom-24 h-80 w-80 rounded-full bg-emerald-400/15 blur-3xl" />

        {/* Top Brand Bar */}
        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3 text-white no-underline">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25 backdrop-blur-md">
              <HeartHandshake className="h-6 w-6 text-emerald-200" strokeWidth={2.2} />
            </span>
            <div>
              <div className="text-lg font-extrabold tracking-tight">{t('appName')}</div>
              <div className="text-xs font-medium text-emerald-200/80">Verified Home Care Network</div>
            </div>
          </Link>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3.5 py-2 text-xs font-bold text-white/90 ring-1 ring-white/20 backdrop-blur-md transition hover:bg-white/20"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to website
          </Link>
        </div>

        {/* Center Editorial Value Proposition */}
        <div className="relative z-10 my-auto max-w-lg py-10">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-3.5 py-1 text-xs font-bold text-emerald-200 ring-1 ring-emerald-300/30">
            <ShieldCheck className="h-3.5 w-3.5" />
            {isCarerVisual ? 'For Verified Caregivers' : 'Trusted by Families Across India'}
          </span>

          <h2 className="mt-5 text-4xl leading-[1.15] font-extrabold tracking-tight text-white xl:text-[2.65rem]">
            {isCarerVisual
              ? 'Work near your home and keep 80% of every visit.'
              : 'Verified home care, matched to the nearest caregiver in minutes.'}
          </h2>

          <p className="mt-4 text-base leading-relaxed text-emerald-100/85">
            {isCarerVisual
              ? 'Set your own service radius, hourly rates, and weekly schedule. Get instant visit requests with transparent payouts.'
              : 'Book trusted care for yourself or for your parents in any city — with in-person KYC verification, live tracking, and doorstep OTP check-in.'}
          </p>

          <div className="mt-8 space-y-3.5">
            {(isCarerVisual
              ? [
                  { Icon: ShieldCheck, title: 'Verified badge builds family trust', desc: 'Complete masked KYC once to unlock high-trust local bookings.' },
                  { Icon: Clock, title: 'Instant real-time visit offers', desc: 'Accept or decline nearby requests on your own schedule.' },
                  { Icon: Lock, title: '80% transparent earnings', desc: 'Know your exact net payout before you accept any visit.' },
                ]
              : [
                  { Icon: ShieldCheck, title: '100% In-person vetted caregivers', desc: 'Masked Aadhaar/PAN, police check, and reference screening.' },
                  { Icon: Clock, title: 'Nearest-first live matching', desc: '5-minute response timer with automatic backup caregiver dispatch.' },
                  { Icon: Lock, title: 'Address & phone stay protected', desc: 'Exact address and contact unlock only after acceptance, with 4-digit OTP arrival proof.' },
                ]
            ).map(({ Icon, title, desc }) => (
              <div key={title} className="flex items-start gap-3.5 rounded-2xl bg-white/8 p-3.5 ring-1 ring-white/12 backdrop-blur-xs">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-400/20 text-emerald-200">
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-bold text-white">{title}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-emerald-100/75">{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Trust Metrics Strip */}
        <div className="relative z-10 grid grid-cols-3 gap-4 border-t border-white/15 pt-6">
          <div>
            <div className="tnum text-xl font-extrabold text-white">100%</div>
            <div className="text-xs font-medium text-emerald-200/80">KYC &amp; ID vetted</div>
          </div>
          <div>
            <div className="tnum text-xl font-extrabold text-white">5 min</div>
            <div className="text-xs font-medium text-emerald-200/80">Auto-match timer</div>
          </div>
          <div>
            <div className="tnum text-xl font-extrabold text-white">80%</div>
            <div className="text-xs font-medium text-emerald-200/80">Direct to caregivers</div>
          </div>
        </div>
      </aside>

      {/* ── RIGHT PANEL: CLEAN AUTH FORM ──────────────────────────────── */}
      <main className="flex flex-col justify-between bg-[#fbfdfd] px-5 py-6 sm:px-10 lg:col-span-6 lg:px-14 xl:px-20">
        {/* Minimal Top Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 lg:hidden">
            <Link to="/" className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white shadow-xs">
              <HeartHandshake className="h-5 w-5" />
            </Link>
            <Link to="/" className="text-base font-extrabold text-slate-900 no-underline">{t('appName')}</Link>
          </div>
          <Link
            to="/"
            className="hidden items-center gap-1.5 text-xs font-bold text-slate-500 transition hover:text-brand-700 lg:inline-flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Home
          </Link>
        </div>

        {/* Centered Form Column */}
        <div className="mx-auto my-8 w-full max-w-md">
          {/* Primary Mode Tabs (Sign In vs New Account) */}
          {intent !== 'admin' && step === 'phone' && (
            <div className="mb-7 flex border-b border-slate-200" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'signin'}
                onClick={() => switchAuthMode('signin')}
                className={`relative flex-1 pb-3 text-sm font-extrabold transition ${
                  authMode === 'signin' ? 'text-brand-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Sign In
                {authMode === 'signin' && <span className="absolute right-0 bottom-0 left-0 h-0.5 rounded-full bg-brand-600" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'signup'}
                onClick={() => switchAuthMode('signup')}
                className={`relative flex-1 pb-3 text-sm font-extrabold transition ${
                  authMode === 'signup' ? 'text-brand-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Create Account
                {authMode === 'signup' && <span className="absolute right-0 bottom-0 left-0 h-0.5 rounded-full bg-brand-600" />}
              </button>
            </div>
          )}

          {/* Heading */}
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {authMode === 'signup'
                ? 'Create your account'
                : method === 'email'
                  ? 'Sign in with email'
                  : 'Welcome back'}
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              {authMode === 'signup'
                ? 'Get started in 30 seconds with mobile OTP verification.'
                : method === 'email'
                  ? 'Sign in with your registered email and password.'
                  : 'Enter your 10-digit Indian mobile number to receive a 6-digit OTP.'}
            </p>
          </div>

          {/* Forms */}
          {method === 'phone' || authMode === 'signup' ? (
            step === 'phone' ? (
              <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
                {authMode === 'signup' && (
                  <>
                    <div>
                      <span className="block text-xs font-extrabold tracking-wider text-slate-500 uppercase">I am joining as</span>
                      <div className="mt-2 grid grid-cols-2 gap-3">
                        {([
                          ['PATIENT', 'Patient', 'Book care for self or parents', HeartHandshake],
                          ['CARER', t('term.caregiverPartner'), 'Offer verified home care', Stethoscope],
                        ] as const).map(([r, label, desc, Icon]) => {
                          const on = signupRole === r;
                          return (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setSignupRole(r)}
                              className={`relative flex flex-col items-start rounded-2xl border-2 p-3.5 text-left transition ${
                                on
                                  ? 'border-brand-600 bg-brand-50/70 shadow-xs'
                                  : 'border-slate-200 bg-white hover:border-brand-300'
                              }`}
                            >
                              {on && (
                                <span className="absolute top-3 right-3 grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-white">
                                  <Check className="h-3 w-3" />
                                </span>
                              )}
                              <span className={`grid h-9 w-9 place-items-center rounded-xl ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                                <Icon className="h-4 w-4" />
                              </span>
                              <span className="mt-2.5 text-sm font-extrabold text-slate-900">{label}</span>
                              <span className="mt-0.5 text-[11px] leading-snug text-slate-500">{desc}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="fullName" className="block text-xs font-bold tracking-wide text-slate-700 uppercase">Full name *</label>
                      <input
                        id="fullName"
                        required
                        maxLength={120}
                        placeholder="e.g. Jaydeep Mangaliya"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition focus:border-brand-600 focus:ring-4 focus:ring-brand-600/12 focus:outline-none"
                        autoFocus
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="phone" className="block text-xs font-bold tracking-wide text-slate-700 uppercase">{t('phone')} *</label>
                  <div className="mt-1.5 flex gap-2">
                    <span className="inline-flex items-center rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-bold text-slate-700">+91</span>
                    <input
                      id="phone"
                      className="tnum min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-900 transition focus:border-brand-600 focus:ring-4 focus:ring-brand-600/12 focus:outline-none"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={10}
                      placeholder="98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      autoFocus={authMode === 'signin'}
                    />
                  </div>
                </div>

                <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${agree ? 'border-brand-500 bg-brand-50/60' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                  <input
                    type="checkbox"
                    checked={agree}
                    onChange={(e) => setAgree(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
                  />
                  <span className="text-xs leading-relaxed font-medium text-slate-600">{t('consent')}</span>
                </label>

                <button
                  disabled={busy || phone.length !== 10}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-extrabold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 disabled:opacity-50"
                >
                  {busy ? 'Sending OTP…' : authMode === 'signup' ? 'Verify mobile & create account' : t('sendOtp')} <ArrowRight className="h-4 w-4" />
                </button>

                {authMode === 'signin' && (
                  <>
                    <div className="relative flex items-center py-1">
                      <div className="flex-grow border-t border-slate-200" />
                      <span className="mx-3 text-xs font-semibold text-slate-400">or</span>
                      <div className="flex-grow border-t border-slate-200" />
                    </div>
                    <button
                      type="button"
                      onClick={() => { setMethod('email'); setError(''); }}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-brand-500 hover:text-brand-700"
                    >
                      <KeyRound className="h-4 w-4 text-slate-500" /> Sign in with Email &amp; Password (Admin / Registered)
                    </button>
                  </>
                )}
              </form>
            ) : (
              <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); verify(); }}>
                <div>
                  <label className="block text-sm font-bold text-slate-800">{t('enterOtp')} (+91 {phone})</label>
                  <div className="mt-2.5 grid grid-cols-6 gap-2">
                    {otpDigits.map((d, i) => (
                      <input
                        key={i}
                        ref={(el) => { otpRefs.current[i] = el; }}
                        className="tnum h-13 w-full rounded-xl border-2 border-slate-300 bg-white text-center text-xl font-extrabold text-slate-900 focus:border-brand-600 focus:ring-4 focus:ring-brand-600/15 focus:outline-none"
                        inputMode="numeric"
                        maxLength={6}
                        aria-label={`OTP digit ${i + 1}`}
                        value={d}
                        onChange={(e) => handleOtpChange(i, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(i, e)}
                      />
                    ))}
                  </div>
                </div>

                {devOtp && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5 text-xs font-semibold text-brand-800">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-brand-600" />
                      Dev OTP: <b className="tnum text-sm tracking-widest">{devOtp}</b>
                    </span>
                    <button
                      type="button"
                      onClick={() => { setOtpDigits(devOtp.split('')); verify(devOtp); }}
                      className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
                    >
                      Auto-verify
                    </button>
                  </div>
                )}

                <button
                  disabled={busy || otp.length !== 6}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-extrabold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 disabled:opacity-50"
                >
                  {busy ? 'Verifying…' : authMode === 'signup' ? 'Complete sign up' : t('verify')} <ArrowRight className="h-4 w-4" />
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy || cooldown > 0}
                    onClick={send}
                    className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {cooldown > 0 ? `${t('resendIn')} ${cooldown}s` : t('resendOtp')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setStep('phone'); setOtpDigits(['', '', '', '', '', '']); setError(''); }}
                    className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {t('changeNumber')}
                  </button>
                </div>
              </form>
            )
          ) : (
            <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); emailLogin(); }}>
              <div>
                <label htmlFor="email" className="block text-xs font-bold tracking-wide text-slate-700 uppercase">{t('email')}</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="admin@dailyhomecare.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold focus:border-brand-600 focus:ring-4 focus:ring-brand-600/12 focus:outline-none"
                  autoFocus
                />
              </div>
              <div>
                <label htmlFor="pw" className="block text-xs font-bold tracking-wide text-slate-700 uppercase">{t('password')}</label>
                <input
                  id="pw"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold focus:border-brand-600 focus:ring-4 focus:ring-brand-600/12 focus:outline-none"
                />
              </div>
              <button
                disabled={busy || !email || !password}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-extrabold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 disabled:opacity-50"
              >
                {busy ? 'Signing in…' : t('login')} <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => { setMethod('phone'); setError(''); }}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-brand-500 hover:text-brand-700"
              >
                <Smartphone className="h-4 w-4 text-slate-500" /> Use Mobile OTP instead
              </button>
            </form>
          )}

          {error && (
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer Privacy Line */}
        <p className="flex items-center justify-center gap-1.5 text-center text-xs font-medium text-slate-400">
          <ShieldCheck className="h-4 w-4 text-brand-600" /> Protected under India DPDP Act 2023 privacy standards
        </p>
      </main>
    </div>
  );
}
