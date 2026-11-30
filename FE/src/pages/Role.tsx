import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, HeartHandshake, Stethoscope } from 'lucide-react';
import { api, tokens } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Header } from '../components/Header';

export default function Role() {
  const { t } = useI18n();
  const { refreshUser } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const prefer = params.get('prefer');
  const [busy, setBusy] = useState(false);

  async function choose(role: 'PATIENT' | 'CARER') {
    setBusy(true);
    try {
      const { data } = await api('/auth/role', { method: 'POST', body: { role } });
      tokens.set(data.accessToken, data.refreshToken);
      const u = await refreshUser();
      if (role === 'CARER') {
        nav('/carer/onboarding', { replace: true });
      } else {
        nav(u?.fullName ? '/search' : '/onboarding', { replace: true });
      }
    } finally {
      setBusy(false);
    }
  }

  const cards = [
    {
      role: 'PATIENT' as const,
      Icon: HeartHandshake,
      title: 'Patient',
      desc: `Book verified home ${t('term.caregivers').toLowerCase()} near you — for yourself or for parents & relatives in any city.`,
      cta: 'Continue as Patient',
    },
    {
      role: 'CARER' as const,
      Icon: Stethoscope,
      title: t('term.caregiverPartner'),
      desc: 'Complete KYC verification, choose your local radius & schedule, and keep 80% of every visit.',
      cta: `Continue as ${t('term.caregiverPartner')}`,
    },
  ];

  return (
    <div className="min-h-screen bg-[#f6f9f8]">
      <Header showLogout />
      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <div className="text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">{t('chooseRole')}</h1>
          <p className="mt-2 text-base text-slate-600">Choose your account type. Each account stays strictly in its own workspace.</p>
        </div>

        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          {cards.map(({ role, Icon, title, desc, cta }) => {
            const highlighted = prefer === role;
            return (
              <button
                key={role}
                type="button"
                disabled={busy}
                onClick={() => choose(role)}
                className={`group flex flex-col rounded-3xl border-2 bg-white p-6 text-left shadow-sm transition hover:-translate-y-1 hover:border-brand-600 hover:shadow-xl ${
                  highlighted ? 'border-brand-600 ring-4 ring-brand-600/10' : 'border-slate-200'
                }`}
              >
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
                  <Icon className="h-6 w-6" />
                </span>
                <h2 className="mt-4 text-lg font-extrabold text-slate-900">{title}</h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">{desc}</p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 group-hover:gap-2.5">
                  {cta} <ArrowRight className="h-4 w-4 transition-all" />
                </span>
              </button>
            );
          })}
        </div>
      </main>
    </div>
  );
}
