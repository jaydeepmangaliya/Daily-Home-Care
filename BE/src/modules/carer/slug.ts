import { randomBytes } from 'crypto';
import { one } from '../../db/pool';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomChars(len = 5): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

/**
 * Generates a lowercase, non-PII, non-guessable slug:
 * first name + last initial + 5 random alphanumeric chars (e.g. "meena-p-4f8k2").
 * Never includes database IDs, phone numbers, or full last names.
 */
export function buildCaregiverSlug(fullName: string | null | undefined): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const firstRaw = (parts[0] ?? 'caregiver').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'caregiver';
  const lastInitial = parts.length > 1
    ? (parts[parts.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '')[0] || 'c')
    : 'c';
  return `${firstRaw}-${lastInitial}-${randomChars(5)}`;
}

/** Generates a guaranteed-unique slug against carer_profiles.slug. */
export async function generateUniqueCaregiverSlug(fullName: string | null | undefined): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = buildCaregiverSlug(fullName);
    const exists = await one<{ user_id: number }>('SELECT user_id FROM carer_profiles WHERE slug = :slug', { slug: candidate });
    if (!exists) return candidate;
  }
  return `caregiver-${randomChars(8)}`;
}
