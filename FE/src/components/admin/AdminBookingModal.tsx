import { useState } from 'react';
import { ShieldAlert, UserCheck, X } from 'lucide-react';
import { api } from '../../api';
import { formatDateTime, rupees, toDatetimeLocalValue } from '../../utils';

interface Props {
  booking: any;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (err: string) => void;
  onOpenAssign: (booking: any) => void;
}

const STATUSES = ['requested', 'accepted', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'expired'] as const;
const PAY_STATUSES = ['pending', 'test_paid', 'cash_due', 'cash_collected', 'refunded'] as const;

export function AdminBookingModal({ booking, onClose, onSaved, onError, onOpenAssign }: Props) {
  const [status, setStatus] = useState(booking.status);
  const [paymentStatus, setPaymentStatus] = useState(booking.paymentStatus);
  const [totalRupees, setTotalRupees] = useState(String(Math.round(booking.totalPaise / 100)));
  const [startAt, setStartAt] = useState(toDatetimeLocalValue(booking.startAt));
  const [durationMin, setDurationMin] = useState(String(booking.durationMin));
  const [notes, setNotes] = useState(booking.notes || '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const previewPaise = Math.max(0, Math.round(Number(totalRupees || 0) * 100));
  const previewComm = Math.round(previewPaise * 0.2);
  const previewEarn = previewPaise - previewComm;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError('');
    try {
      await api(`/admin/bookings/${booking.id}`, {
        method: 'PATCH',
        body: {
          status,
          paymentStatus,
          totalPaise: previewPaise,
          startAt: new Date(startAt).toISOString(),
          durationMin: Number(durationMin),
          notes: notes.trim(),
          reason: reason.trim() || 'Admin override',
        },
      });
      onSaved(`Booking #${booking.id.slice(0, 8)} updated (status: ${status}, payment: ${paymentStatus}).`);
      onClose();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Full Booking Control</h2>
            <p className="text-xs font-semibold text-slate-500">
              #{booking.id.slice(0, 8)} · {booking.serviceName} · {booking.area}
            </p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
        </div>

        {/* Summary Strip */}
        <div className="space-y-1 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div className="flex justify-between"><span className="text-slate-500">Customer</span><b className="text-slate-900">{booking.customerName} ({booking.customerPhone})</b></div>
          {booking.bookedFor === 'other' && booking.recipientName && (
            <div className="flex justify-between"><span className="text-slate-500">Care recipient</span><b className="text-brand-800">{booking.recipientName} ({booking.recipientRelation}) {booking.recipientPhone ? `· ${booking.recipientPhone}` : ''}</b></div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-500">Assigned caregiver</span>
            <b className="text-slate-900">{booking.carerName ? `${booking.carerName} (${booking.carerPhone || ''})` : 'Unassigned'}</b>
          </div>
          <div className="flex justify-between"><span className="text-slate-500">Scheduled</span><b className="tnum">{formatDateTime(booking.startAt)}</b></div>
          {booking.checkinOtp && (
            <div className="flex justify-between"><span className="text-slate-500">Check-in OTP</span><b className="tnum tracking-widest text-brand-700">{booking.checkinOtp}</b></div>
          )}
        </div>

        {['requested', 'expired', 'accepted', 'on_the_way'].includes(booking.status) && (
          <button
            type="button"
            onClick={() => { onClose(); onOpenAssign(booking); }}
            className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 text-xs font-extrabold text-brand-800 hover:bg-brand-100"
          >
            <UserCheck className="h-4 w-4" /> {booking.carerName ? 'Reassign / Swap Caregiver' : 'Assign Caregiver Now'}
          </button>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-600">Force status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold">
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Payment status</label>
            <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold">
              {PAY_STATUSES.map((p) => <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-600">Start date &amp; time</label>
            <input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs font-semibold" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Duration (minutes)</label>
            <input type="number" min={30} max={720} step={30} value={durationMin} onChange={(e) => setDurationMin(e.target.value)} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold" />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-600">Total price override (₹)</label>
          <input type="number" min={0} max={500000} value={totalRupees} onChange={(e) => setTotalRupees(e.target.value)} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold" />
          <div className="mt-1 text-[11px] text-slate-500">
            Platform 20%: <b>{rupees(previewComm)}</b> · Caregiver 80%: <b>{rupees(previewEarn)}</b>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-600">Care notes</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-600">Admin override reason (audit log)</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Caregiver completed visit; phone battery died" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-semibold text-amber-900">
          <ShieldAlert className="h-4 w-4 shrink-0" /> Status updates push immediately over WebSocket to both customer &amp; caregiver.
        </div>

        <button disabled={busy} type="submit" className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? 'Applying override…' : 'Apply booking override'}
        </button>
      </form>
    </div>
  );
}
