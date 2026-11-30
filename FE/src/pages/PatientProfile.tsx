import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, CheckCircle2, Home, KeyRound,
  MapPin, Plus, Save, Trash2, User, Users,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n, type Lang } from '../i18n';
import { useLiveLocation } from '../location';
import { Header } from '../components/Header';
import { MapPinPickerModal, type ConfirmedPinAddress } from '../components/MapPinPickerModal';
import { formatPhone } from '../utils';

const RELATIONS = ['Father', 'Mother', 'Grandparent', 'Spouse', 'Relative', 'Other'];

export default function PatientProfile({ isOnboarding = false }: { isOnboarding?: boolean }) {
  const { user, refreshUser } = useAuth();
  const { t, setLang } = useI18n();
  const { location: liveLoc } = useLiveLocation();
  const nav = useNavigate();

  const [fullName, setFullName] = useState(user?.fullName || '');
  const [gender, setGender] = useState<string>('');
  const [language, setLanguage] = useState<Lang>((user?.language as Lang) || 'en');

  // Single primary address ("My address")
  const [primaryAddr, setPrimaryAddr] = useState<any | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const [recipients, setRecipients] = useState<any[]>([]);

  // Quick Add Family Member
  const [addingRec, setAddingRec] = useState(false);
  const [recName, setRecName] = useState('');
  const [recRelation, setRecRelation] = useState('Father');
  const [recPhone, setRecPhone] = useState('');

  // Optional Email + Password setup
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [meRes, primaryRes, recRes] = await Promise.all([
        api('/me'),
        api('/addresses/primary'),
        api('/me/recipients'),
      ]);
      const me = meRes.data;
      setFullName(me.fullName || '');
      setGender(me.gender || '');
      setLanguage((me.language as Lang) || 'en');
      setEmail(me.email || '');
      setPrimaryAddr(primaryRes.data ?? null);
      setRecipients(recRes.data ?? []);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  async function saveProfile(e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    setMsg('');
    if (fullName.trim().length < 2) return setError('Please enter your full name.');
    setBusy(true);
    try {
      await api('/me', {
        method: 'PATCH',
        body: {
          fullName: fullName.trim(),
          gender: gender || undefined,
          language,
        },
      });
      setLang(language);
      await refreshUser();
      if (isOnboarding) {
        nav('/search', { replace: true });
      } else {
        setMsg('Profile updated successfully.');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePrimaryAddress(pin: ConfirmedPinAddress) {
    setError('');
    setMsg('');
    setBusy(true);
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
      setPinModalOpen(false);
      setMsg('Primary address saved!');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteAddress(id: string) {
    try {
      await api(`/addresses/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (e: any) { setError(e.message); }
  }

  async function saveRecipient(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (recName.trim().length < 2) return setError('Enter family member’s full name.');
    setBusy(true);
    try {
      await api('/me/recipients', {
        method: 'POST',
        body: { fullName: recName.trim(), relation: recRelation, phone: recPhone.trim() || undefined },
      });
      setRecName('');
      setRecPhone('');
      setAddingRec(false);
      setMsg('Family member saved for 1-tap booking.');
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteRecipient(id: string) {
    try {
      await api(`/me/recipients/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (e: any) { setError(e.message); }
  }

  async function saveEmailPassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMsg('');
    if (!email.trim() || password.length < 8) return setError('Enter a valid email and password (min 8 characters).');
    setBusy(true);
    try {
      await api('/auth/password/set', { method: 'POST', body: { email: email.trim(), password } });
      setPassword('');
      setMsg('Email & password login enabled for your account.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-extrabold text-brand-700">
              <User className="h-3.5 w-3.5" /> {isOnboarding ? 'Welcome to DailyHomeCare' : 'Patient Profile'}
            </span>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {isOnboarding ? 'Complete your profile in 30 seconds' : 'My Profile & Saved Family'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {isOnboarding
                ? 'Tell us your name and optionally save your home or a parent’s address so booking takes one tap.'
                : `Signed in with ${formatPhone(user?.phone)} — manage your personal info, care addresses, and family members.`}
            </p>
          </div>
          {isOnboarding && (
            <button
              type="button"
              onClick={() => nav('/search', { replace: true })}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:border-brand-500 hover:text-brand-700"
            >
              Skip for now →
            </button>
          )}
        </div>

        {error && <div role="alert" className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700"><AlertCircle className="h-5 w-5 shrink-0" /> {error}</div>}
        {msg && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm font-bold text-brand-800"><CheckCircle2 className="h-5 w-5 shrink-0" /> {msg}</div>}

        <div className="mt-6 space-y-5">
          {/* 1. Personal Details */}
          <form onSubmit={saveProfile} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-extrabold text-slate-900">1. Personal details</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="p-name" className="block text-xs font-bold text-slate-600 uppercase">Full name *</label>
                <input
                  id="p-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Jaydeep Mangaliya"
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm font-semibold focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="p-gender" className="block text-xs font-bold text-slate-600 uppercase">Gender (optional)</label>
                <select id="p-gender" value={gender} onChange={(e) => setGender(e.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
                  <option value="">Prefer not to say</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="p-lang" className="block text-xs font-bold text-slate-600 uppercase">Preferred language</label>
                <select id="p-lang" value={language} onChange={(e) => setLanguage(e.target.value as Lang)} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
                  <option value="en">English</option>
                  <option value="gu">ગુજરાતી (Gujarati)</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button disabled={busy} type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-6 text-sm font-extrabold text-white shadow-xs hover:bg-brand-700 disabled:opacity-50">
                {isOnboarding ? <>Save &amp; Find Caregivers <ArrowRight className="h-4 w-4" /></> : <><Save className="h-4 w-4" /> Save profile</>}
              </button>
            </div>
          </form>

          {/* 2. Single Primary Address ("My address") */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">2. {t('myAddressTitle')}</h2>
                <p className="text-sm text-slate-500">
                  Used automatically whenever you book care for yourself.
                </p>
              </div>
              {primaryAddr && (
                <button
                  type="button"
                  onClick={() => setPinModalOpen(true)}
                  className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-brand-50 px-4 text-sm font-extrabold text-brand-800 hover:bg-brand-100"
                >
                  <MapPin className="h-4 w-4" /> {t('myAddressEditBtn')}
                </button>
              )}
            </div>

            {primaryAddr ? (
              <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-brand-700 shadow-2xs">
                  <Home className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1 text-base">
                  <div className="font-extrabold text-slate-900">
                    {[primaryAddr.houseFlat, primaryAddr.line1].filter(Boolean).join(', ')}
                  </div>
                  {primaryAddr.landmark && (
                    <div className="text-sm font-medium text-slate-600">Landmark: {primaryAddr.landmark}</div>
                  )}
                  <div className="mt-0.5 text-sm font-semibold text-slate-600">
                    {[primaryAddr.city || primaryAddr.area, primaryAddr.state, primaryAddr.pincode].filter(Boolean).join(', ')}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-start gap-2 text-base font-bold text-amber-950">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <span>{t('myAddressRequiredNote')}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPinModalOpen(true)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 text-base font-extrabold text-white hover:bg-brand-700"
                >
                  <MapPin className="h-5 w-5" /> {t('myAddressSetBtn')}
                </button>
              </div>
            )}
          </div>

          <MapPinPickerModal
            open={pinModalOpen}
            mode="primary"
            initialLat={primaryAddr?.lat ?? liveLoc?.lat ?? 22.3039}
            initialLng={primaryAddr?.lng ?? liveLoc?.lng ?? 70.8022}
            initialAddress={primaryAddr ?? undefined}
            title={t('myAddressTitle')}
            onClose={() => setPinModalOpen(false)}
            onConfirm={handleSavePrimaryAddress}
          />

          {/* 3. Saved Family Members */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">3. Family members you book care for ({recipients.length})</h2>
                <p className="text-xs text-slate-500">Save Father, Mother, or relatives for quick 1-tap booking from anywhere.</p>
              </div>
              {!addingRec && (
                <button type="button" onClick={() => setAddingRec(true)} className="inline-flex items-center gap-1 rounded-xl bg-brand-50 px-3 py-2 text-xs font-extrabold text-brand-800 hover:bg-brand-100">
                  <Plus className="h-3.5 w-3.5" /> Add family member
                </button>
              )}
            </div>

            {recipients.length > 0 && (
              <div className="mt-4 space-y-2">
                {recipients.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-brand-700 shadow-2xs">
                        <Users className="h-4 w-4" />
                      </span>
                      <div>
                        <b className="text-sm text-slate-900">{r.fullName}</b>{' '}
                        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">{r.relation}</span>
                        {r.phone && <div className="tnum text-xs text-slate-500">{formatPhone(r.phone)}</div>}
                      </div>
                    </div>
                    <button type="button" onClick={() => deleteRecipient(r.id)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {addingRec && (
              <form onSubmit={saveRecipient} className="mt-4 space-y-3 rounded-2xl border border-brand-200 bg-brand-50/30 p-4">
                <div className="flex flex-wrap gap-1.5">
                  {RELATIONS.map((rel) => (
                    <button key={rel} type="button" onClick={() => setRecRelation(rel)} className={`rounded-full border px-3 py-1 text-xs font-bold ${recRelation === rel ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
                      {rel}
                    </button>
                  ))}
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <input required value={recName} onChange={(e) => setRecName(e.target.value)} placeholder={`${recRelation}’s full name *`} className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm" />
                  <input inputMode="tel" value={recPhone} onChange={(e) => setRecPhone(e.target.value)} placeholder="Mobile number (optional)" className="tnum min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm" />
                </div>
                <div className="flex gap-2">
                  <button disabled={busy} type="submit" className="min-h-10 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white hover:bg-brand-700">Save family member</button>
                  <button type="button" onClick={() => setAddingRec(false)} className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-600">Cancel</button>
                </div>
              </form>
            )}
          </div>

          {/* 4. Optional Email & Password Login (on /profile) */}
          {!isOnboarding && (
            <form onSubmit={saveEmailPassword} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-brand-600" />
                <h2 className="text-base font-extrabold text-slate-900">4. Optional email &amp; password sign-in</h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">Add an email and password if you also want to sign in without OTP.</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm" />
                <input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password (min 8 chars)" className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <button disabled={busy} type="submit" className="mt-3 min-h-10 rounded-xl border border-slate-300 bg-white px-4 text-xs font-extrabold text-slate-800 hover:border-brand-600 hover:text-brand-700">
                Save email login
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
