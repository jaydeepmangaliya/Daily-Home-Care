import { ApiError } from '../../common/errors';

/** Field limits enforced across API and UI. */
export const CARER_LIMITS = {
  HEADLINE_MAX: 60,
  BIO_MAX: 300,
  EXPERIENCE_MIN: 0,
  EXPERIENCE_MAX: 40,
  PAST_ROLES_MAX: 3,
  SKILLS_MAX: 8,
  QUALIFICATIONS_MAX: 3,
  LANGUAGES_MAX: 5,
  REFERENCES_MAX: 2,
  PHOTO_MIN_PX: 400,
  PHOTO_MAX_BYTES: 5 * 1024 * 1024,
} as const;

const PHONE_RE = /(?:\+?\d[\d\s\-().]{8,}\d)/;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const URL_RE = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|in|org|net|co|io|me)\b|wa\.me|t\.me)/i;
const DIRECT_PAY_RE = /\b(?:upi|gpay|google\s*pay|phonepe|paytm|pay\s*directly|cash\s*directly|whatsapp\s*me|call\s*me\s*at|bank\s*transfer|direct\s*payment)\b/i;

const PROFANITY_WORDS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'damn', 'crap', 'slut', 'dick',
  'chutiya', 'madarchod', 'bhenchod', 'harami', 'kamina', 'gandu', 'sala',
];
const PROFANITY_RE = new RegExp(`\\b(?:${PROFANITY_WORDS.join('|')})\\b`, 'i');

/**
 * Validates public carer text fields (headline, bio, past role titles/institutes).
 * Blocks phone numbers, emails, URLs, off-platform payment terms ("UPI", "pay directly"), and profanity.
 */
export function assertSafePublicText(text: string | null | undefined, fieldLabel: string) {
  if (!text) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  if (PHONE_RE.test(trimmed)) {
    throw new ApiError(
      400,
      'CONTACT_INFO_BLOCKED',
      `Do not include phone numbers in ${fieldLabel}. Patients contact you through DailyHomeCare.`,
    );
  }
  if (EMAIL_RE.test(trimmed)) {
    throw new ApiError(
      400,
      'CONTACT_INFO_BLOCKED',
      `Do not include email addresses in ${fieldLabel}.`,
    );
  }
  if (URL_RE.test(trimmed)) {
    throw new ApiError(
      400,
      'CONTACT_INFO_BLOCKED',
      `Do not include website links or social URLs in ${fieldLabel}.`,
    );
  }
  if (DIRECT_PAY_RE.test(trimmed)) {
    throw new ApiError(
      400,
      'CONTACT_INFO_BLOCKED',
      `Do not mention UPI, direct payment, or off-platform contact in ${fieldLabel}.`,
    );
  }
  if (PROFANITY_RE.test(trimmed)) {
    throw new ApiError(
      400,
      'PROFANITY_BLOCKED',
      `Please remove inappropriate language from ${fieldLabel}.`,
    );
  }
}

export interface CompletenessBreakdown {
  photo: number;
  bio: number;
  skills: number;
  experience: number;
  qualifications: number;
  languages: number;
  services: number;
}

export interface ProfileCompleteness {
  score: number;
  maxScore: 100;
  isComplete: boolean;
  breakdown: CompletenessBreakdown;
  tips: string[];
}

/**
 * Computes carer profile completeness score (0-100):
 * photo 20, bio 15, skills 15, experience 15, qualifications 15, languages 10, services 10.
 */
export function computeCarerCompleteness(input: {
  hasPhoto: boolean;
  hasBio: boolean;
  skillsCount: number;
  experienceYears: number;
  pastRolesCount: number;
  qualificationsCount: number;
  languagesCount: number;
  servicesCount: number;
}): ProfileCompleteness {
  const breakdown: CompletenessBreakdown = {
    photo: input.hasPhoto ? 20 : 0,
    bio: input.hasBio ? 15 : 0,
    skills: input.skillsCount > 0 ? 15 : 0,
    experience: input.experienceYears > 0 || input.pastRolesCount > 0 ? 15 : 0,
    qualifications: input.qualificationsCount > 0 ? 15 : 0,
    languages: input.languagesCount > 0 ? 10 : 0,
    services: input.servicesCount > 0 ? 10 : 0,
  };

  const tips: string[] = [];
  if (!breakdown.photo) tips.push('Upload a clear square profile photo (+20%)');
  if (!breakdown.bio) tips.push('Write a short bio describing your care experience (+15%)');
  if (!breakdown.skills) tips.push('Select at least 1 care skill (+15%)');
  if (!breakdown.experience) tips.push('Add your years of experience or a past role (+15%)');
  if (!breakdown.qualifications) tips.push('Add at least 1 qualification or care certificate (+15%)');
  if (!breakdown.languages) tips.push('Choose the languages you speak (+10%)');
  if (!breakdown.services) tips.push('Select at least 1 service and set your hourly rate (+10%)');

  const score =
    breakdown.photo +
    breakdown.bio +
    breakdown.skills +
    breakdown.experience +
    breakdown.qualifications +
    breakdown.languages +
    breakdown.services;

  return {
    score,
    maxScore: 100,
    isComplete: score === 100,
    breakdown,
    tips,
  };
}
