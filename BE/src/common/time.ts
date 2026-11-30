const IST_OFFSET_MIN = 330;

export interface IstSegment { weekday: number; start: string; end: string }

const pad = (n: number) => String(n).padStart(2, '0');
const hms = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const toIst = (d: Date) => new Date(d.getTime() + IST_OFFSET_MIN * 60000);

/**
 * Split a UTC time range into IST wall-clock segments (one per calendar day) so it can be
 * compared with weekly availability rows (which are stored in IST).
 * A night shift 22:00-06:00 becomes two segments: [Mon 22:00-23:59:59] and [Tue 00:00-06:00].
 */
export function istSegments(startUtc: Date, endUtc: Date): IstSegment[] {
  const s = toIst(startUtc);
  const e = toIst(endUtc);
  const sameDay = s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth() && s.getUTCDate() === e.getUTCDate();
  if (sameDay) return [{ weekday: s.getUTCDay(), start: hms(s), end: hms(e) }];
  return [
    { weekday: s.getUTCDay(), start: hms(s), end: '23:59:59' },
    { weekday: e.getUTCDay(), start: '00:00:00', end: hms(e) },
  ];
}
