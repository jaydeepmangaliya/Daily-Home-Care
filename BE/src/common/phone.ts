import { ApiError } from './errors';

/** Accepts 9876543210, 09876543210, +919876543210, 91 98765 43210 -> "+919876543210" (India only for now). */
export function normalizeIndianPhone(input: string): string {
  const digits = input.replace(/[^\d]/g, '');
  let ten = digits;
  if (digits.length === 12 && digits.startsWith('91')) ten = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) ten = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(ten)) throw new ApiError(400, 'PHONE_INVALID', 'Enter a valid 10-digit Indian mobile number');
  return `+91${ten}`;
}

/** Masks an Indian phone number for pre-booking / post-visit display: "+919000000002" -> "+91 ••••••0002". */
export function maskIndianPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 4) return null;
  return `+91 ••••••${digits.slice(-4)}`;
}
