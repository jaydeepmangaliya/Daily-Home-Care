import { Award, Briefcase, Calendar, CheckCircle2, Clock, Globe2, MapPin, ShieldCheck, Star, User } from 'lucide-react';
import { useI18n } from '../i18n';
import { rupees } from '../utils';

export interface PublicCarerSkill {
  id: number;
  code: string;
  name: { en: string; hi: string; gu: string };
}

export interface PublicCarerPastRole {
  title: string;
  placeType: string;
  years: number;
}

export interface PublicCarerQualification {
  id?: number;
  name: string;
  institute: string;
  year: number;
  verified: boolean;
}

export interface PublicCarerService {
  id: number;
  code: string;
  name: { en: string; hi: string; gu: string };
  ratePaise: number;
}

export interface PublicCarerReview {
  rating: number;
  comment: string | null;
  reviewerName: string;
  createdAt: string;
}

export interface PublicCarerProfileData {
  carerId?: string;
  name: string;
  photo: string | null;
  headline?: string | null;
  bio?: string | null;
  verified?: boolean;
  verifiedBadges?: string[];
  level?: string;
  experienceYears?: number;
  rating?: number;
  reviewCount?: number;
  jobsCompleted?: number;
  memberSince?: string | null;
  serviceArea?: string | null;
  languages?: string[];
  skills?: PublicCarerSkill[];
  pastRoles?: PublicCarerPastRole[];
  qualifications?: PublicCarerQualification[];
  services?: PublicCarerService[];
  availabilitySummary?: string | null;
  reviews?: PublicCarerReview[];
}

const BADGE_LABELS: Record<string, string> = {
  id_verified: 'ID Verified',
  cert_verified: 'Certificate Verified',
  police_verified: 'Police Verified',
  photo_verified: 'Photo Verified',
  reference_checked: 'References Checked',
};

const PLACE_TYPE_LABELS: Record<string, string> = {
  hospital: 'Hospital',
  clinic: 'Clinic',
  home_care: 'Home Care',
  nursing_home: 'Nursing Home',
  ngo: 'NGO / Trust',
  other: 'Care Facility',
};

const LANG_LABELS: Record<string, string> = {
  en: 'English',
  hi: 'हिन्दी',
  gu: 'ગુજરાતી',
  mr: 'मराठी',
  pa: 'ਪੰਜਾਬੀ',
};

export function CarerPublicProfileCard({
  profile,
  previewNote,
}: {
  profile: PublicCarerProfileData;
  previewNote?: string;
}) {
  const { lang, t } = useI18n();

  const memberYear = profile.memberSince ? new Date(profile.memberSince).getFullYear() : null;
  const badges = profile.verifiedBadges ?? [];
  const skills = profile.skills ?? [];
  const pastRoles = profile.pastRoles ?? [];
  const qualifications = profile.qualifications ?? [];
  const languages = profile.languages ?? [];
  const services = profile.services ?? [];
  const reviews = profile.reviews ?? [];

  return (
    <div className="w-full overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      {previewNote && (
        <div className="border-b border-brand-100 bg-brand-50 px-4 py-2 text-xs font-bold text-brand-800">
          {previewNote}
        </div>
      )}

      {/* Header: Avatar + Name + Headline + Rating */}
      <div className="flex flex-wrap items-start gap-4 p-5">
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
          {profile.photo ? (
            <img src={profile.photo} alt={profile.name} className="h-full w-full object-cover" />
          ) : (
            <div className="grid h-full w-full place-items-center bg-slate-100 text-slate-400">
              <User className="h-9 w-9" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-xl font-extrabold text-slate-900">{profile.name || 'Caregiver'}</h3>
            {profile.verified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-extrabold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" /> {t('verifiedTick')}
              </span>
            )}
          </div>

          {profile.headline && (
            <p className="mt-1 line-clamp-2 break-words text-sm font-semibold text-slate-700">
              {profile.headline}
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold text-slate-600">
            <span className="inline-flex items-center gap-1 text-amber-600">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
              <span className="tnum">{(profile.rating ?? 0).toFixed(1)}</span>
              <span className="text-slate-400">({profile.reviewCount ?? 0})</span>
            </span>
            {typeof profile.experienceYears === 'number' && profile.experienceYears > 0 && (
              <span className="tnum">{profile.experienceYears} yrs exp</span>
            )}
            {typeof profile.jobsCompleted === 'number' && profile.jobsCompleted > 0 && (
              <span className="tnum">
                {profile.jobsCompleted} {t('jobsCompletedLabel')}
              </span>
            )}
            {memberYear && (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <Calendar className="h-3.5 w-3.5" /> {t('memberSinceLabel')} {memberYear}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Verified Badges */}
      {badges.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 px-5 py-3">
          {badges.map((b) => (
            <span
              key={b}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-bold text-emerald-800"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              {BADGE_LABELS[b] ?? b}
            </span>
          ))}
        </div>
      )}

      {/* Meta Strip: Service Area, Languages, Availability Summary */}
      {(profile.serviceArea || languages.length > 0 || profile.availabilitySummary) && (
        <div className="grid gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-sm text-slate-700 sm:grid-cols-2">
          {profile.serviceArea && (
            <div className="flex items-center gap-2 font-semibold">
              <MapPin className="h-4 w-4 shrink-0 text-brand-600" />
              <span className="truncate">{profile.serviceArea}</span>
            </div>
          )}
          {languages.length > 0 && (
            <div className="flex items-center gap-2 font-semibold">
              <Globe2 className="h-4 w-4 shrink-0 text-brand-600" />
              <span className="truncate">{languages.map((l) => LANG_LABELS[l] ?? l.toUpperCase()).join(', ')}</span>
            </div>
          )}
          {profile.availabilitySummary && (
            <div className="flex items-center gap-2 font-semibold sm:col-span-2">
              <Clock className="h-4 w-4 shrink-0 text-brand-600" />
              <span className="truncate">{profile.availabilitySummary}</span>
            </div>
          )}
        </div>
      )}

      <div className="space-y-4 p-5">
        {/* Bio */}
        {profile.bio && profile.bio.trim().length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">{t('aboutCarer')}</h4>
            <p className="mt-1.5 whitespace-pre-line break-words text-base leading-relaxed text-slate-700">
              {profile.bio}
            </p>
          </section>
        )}

        {/* Skills Chips */}
        {skills.length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">{t('skillsHeading')}</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {skills.map((sk) => (
                <span
                  key={sk.id}
                  className="rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-bold text-brand-800"
                >
                  {sk.name[lang] || sk.name.en}
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Past Roles */}
        {pastRoles.length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">{t('pastRolesHeading')}</h4>
            <div className="mt-2 space-y-2">
              {pastRoles.map((r, i) => (
                <div key={`${r.title}-${i}`} className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Briefcase className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-900">{r.title}</div>
                      <div className="text-xs font-medium text-slate-500">{PLACE_TYPE_LABELS[r.placeType] ?? r.placeType}</div>
                    </div>
                  </div>
                  <span className="tnum shrink-0 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-slate-700 border border-slate-200">
                    {r.years} {r.years === 1 ? 'yr' : 'yrs'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Qualifications (verified tick ONLY when admin verified) */}
        {qualifications.length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">{t('qualificationsHeading')}</h4>
            <div className="mt-2 space-y-2">
              {qualifications.map((q, i) => (
                <div key={q.id ?? `${q.name}-${i}`} className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Award className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                    <div className="min-w-0">
                      <div className="break-words text-sm font-bold text-slate-900">{q.name}</div>
                      <div className="break-words text-xs font-medium text-slate-500">
                        {q.institute} · {q.year}
                      </div>
                    </div>
                  </div>
                  {q.verified && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {t('verifiedTick')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Services & Hourly Rates */}
        {services.length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">Services</h4>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {services.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="truncate text-sm font-bold text-slate-800">{s.name[lang] || s.name.en}</span>
                  <span className="tnum shrink-0 text-sm font-extrabold text-brand-700">{rupees(s.ratePaise)}/hr</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Reviews */}
        {reviews.length > 0 && (
          <section>
            <h4 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">{t('reviewsHeading')}</h4>
            <div className="mt-2 space-y-2">
              {reviews.slice(0, 5).map((rv, i) => (
                <div key={i} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <span className="text-slate-800">{rv.reviewerName}</span>
                    <span className="tnum inline-flex items-center gap-0.5 text-amber-600">
                      <Star className="h-3 w-3 fill-amber-400" /> {rv.rating.toFixed(1)}
                    </span>
                  </div>
                  {rv.comment && <p className="mt-1 break-words text-sm text-slate-600">{rv.comment}</p>}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
