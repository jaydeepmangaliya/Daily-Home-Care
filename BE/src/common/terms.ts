/**
 * Single source of truth for user-facing caregiver terminology across backend messages,
 * error responses, system chat messages, and notifications.
 *
 * NOTE: Database tables/columns, API routes (/carer, /carers), role enums (CARER),
 * and code identifiers intentionally remain unchanged.
 */
export const TERMS = {
  caregiver: {
    en: 'Caregiver',
    hi: 'केयरगिवर', // NEEDS NATIVE REVIEW
    gu: 'કેરગીવર', // NEEDS NATIVE REVIEW
  },
  caregivers: {
    en: 'Caregivers',
    hi: 'केयरगिवर', // NEEDS NATIVE REVIEW
    gu: 'કેરગીવર', // NEEDS NATIVE REVIEW
  },
  caregiverPartner: {
    en: 'Care Partner',
    hi: 'केयर पार्टनर', // NEEDS NATIVE REVIEW
    gu: 'કેર પાર્ટનર', // NEEDS NATIVE REVIEW
  },
} as const;

export const TERM_CAREGIVER = TERMS.caregiver.en;
export const TERM_CAREGIVER_LOWER = TERMS.caregiver.en.toLowerCase();
export const TERM_CAREGIVERS_LOWER = TERMS.caregivers.en.toLowerCase();
export const TERM_CARE_PARTNER = TERMS.caregiverPartner.en;
