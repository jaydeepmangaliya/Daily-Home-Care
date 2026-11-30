export const rupees = (paise: number) => '₹' + Math.round(paise / 100).toLocaleString('en-IN');

export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const m = phone.match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
}

export function formatDateTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

export function formatEta(minutes: number): string {
  const m = Math.max(5, Math.round(minutes));
  if (m < 60) return `~${m} min to reach`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `~${hrs} hr ${rem} min to reach` : `~${hrs} hr to reach`;
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const STATUS_LABELS: Record<string, string> = {
  requested: 'Requested',
  accepted: 'Accepted',
  on_the_way: 'On the way',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired (no caregiver)',
};

export function statusBadgeClass(status: string): string {
  switch (status) {
    case 'requested':
    case 'pending':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'accepted':
    case 'on_the_way':
    case 'in_progress':
    case 'approved':
      return 'bg-brand-50 text-brand-800 border-brand-200';
    case 'completed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'cancelled':
    case 'expired':
    case 'rejected':
    case 'suspended':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function toDatetimeLocalValue(iso?: string): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
