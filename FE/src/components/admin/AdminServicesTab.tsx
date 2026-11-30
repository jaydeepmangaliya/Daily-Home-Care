import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Power, Stethoscope, X } from 'lucide-react';
import { api } from '../../api';
import { rupees } from '../../utils';

interface Props {
  onSuccess: (msg: string) => void;
  onError: (err: string) => void;
  onChanged: () => void;
}

const EMPTY_FORM = {
  code: '', nameEn: '', nameHi: '', nameGu: '', descriptionEn: '',
  minRupees: '200', maxRupees: '600', isClinical: false, isActive: true,
};

export function AdminServicesTab({ onSuccess, onError, onChanged }: Props) {
  const [services, setServices] = useState<any[]>([]);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/services');
      setServices(r.data ?? []);
    } catch (e: any) {
      onError(e.message);
    }
  }, [onError]);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setEditId(null);
    setForm(EMPTY_FORM);
    setModalMode('create');
  }

  function openEdit(s: any) {
    setEditId(s.id);
    setForm({
      code: s.code,
      nameEn: s.nameEn,
      nameHi: s.nameHi,
      nameGu: s.nameGu,
      descriptionEn: s.descriptionEn || '',
      minRupees: String(Math.round(s.minRatePaise / 100)),
      maxRupees: String(Math.round(s.maxRatePaise / 100)),
      isClinical: !!s.isClinical,
      isActive: !!s.isActive,
    });
    setModalMode('edit');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError('');
    try {
      const payload = {
        nameEn: form.nameEn.trim(),
        nameHi: form.nameHi.trim() || form.nameEn.trim(),
        nameGu: form.nameGu.trim() || form.nameEn.trim(),
        descriptionEn: form.descriptionEn.trim() || undefined,
        minRatePaise: Math.round(Number(form.minRupees) * 100),
        maxRatePaise: Math.round(Number(form.maxRupees) * 100),
        isClinical: form.isClinical,
        isActive: form.isActive,
      };
      if (modalMode === 'create') {
        await api('/admin/services', { method: 'POST', body: { code: form.code.trim().toLowerCase(), ...payload } });
        onSuccess(`Created service "${payload.nameEn}".`);
      } else if (editId) {
        await api(`/admin/services/${editId}`, { method: 'PATCH', body: payload });
        onSuccess(`Updated service "${payload.nameEn}".`);
      }
      setModalMode(null);
      await load();
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(s: any) {
    setBusy(true);
    onError('');
    try {
      await api(`/admin/services/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } });
      onSuccess(`${s.nameEn} is now ${!s.isActive ? 'enabled' : 'disabled'}.`);
      await load();
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">Services &amp; Hourly Rate Guardrails</h2>
          <p className="text-xs text-slate-500">Add new care categories, edit English/Hindi/Gujarati labels, or adjust min/max pricing.</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-2xs hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" /> Add Service
        </button>
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">Service</th>
              <th className="px-4 py-3">Rate Range</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Usage</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {services.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3">
                  <b className="text-slate-900">{s.nameEn}</b>
                  <div className="text-xs text-slate-500">{s.nameGu} · {s.nameHi}</div>
                  <div className="font-mono text-[11px] text-slate-400">{s.code}</div>
                </td>
                <td className="tnum px-4 py-3 font-bold text-slate-800">
                  {rupees(s.minRatePaise)} – {rupees(s.maxRatePaise)}/hr
                </td>
                <td className="px-4 py-3">
                  {s.isClinical ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-700">
                      <Stethoscope className="h-3 w-3" /> Clinical
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">Non-clinical</span>
                  )}
                </td>
                <td className="tnum px-4 py-3 text-xs font-semibold text-slate-600">
                  {s.carersCount} caregivers · {s.bookingsCount} bookings
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                    s.isActive ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-500'
                  }`}>
                    {s.isActive ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => openEdit(s)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600">
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => toggleActive(s)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-bold ${
                        s.isActive ? 'border-rose-200 text-rose-700 hover:bg-rose-50' : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" /> {s.isActive ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalMode && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setModalMode(null)}>
          <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="w-full max-w-lg space-y-3.5 rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">{modalMode === 'create' ? 'Add New Care Service' : 'Edit Service'}</h3>
              <button type="button" onClick={() => setModalMode(null)} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
            </div>
            {modalMode === 'create' && (
              <div>
                <label className="text-xs font-bold text-slate-600">Service code * (lowercase_underscores)</label>
                <input required pattern="[a-z0-9_]{2,40}" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. dementia_care" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 font-mono text-sm" />
              </div>
            )}
            <div className="grid gap-2.5 sm:grid-cols-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Name (English) *</label>
                <input required value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} placeholder="Dementia care" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Name (Gujarati) *</label>
                <input required value={form.nameGu} onChange={(e) => setForm({ ...form, nameGu: e.target.value })} placeholder="ડિમેન્શિયા સંભાળ" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Name (Hindi) *</label>
                <input required value={form.nameHi} onChange={(e) => setForm({ ...form, nameHi: e.target.value })} placeholder="डिमेंशिया देखभाल" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Description</label>
              <input value={form.descriptionEn} onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })} placeholder="Short description shown to families" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Min hourly rate (₹) *</label>
                <input required type="number" min={50} max={10000} value={form.minRupees} onChange={(e) => setForm({ ...form, minRupees: e.target.value })} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Max hourly rate (₹) *</label>
                <input required type="number" min={50} max={20000} value={form.maxRupees} onChange={(e) => setForm({ ...form, maxRupees: e.target.value })} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold" />
              </div>
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                <input type="checkbox" checked={form.isClinical} onChange={(e) => setForm({ ...form, isClinical: e.target.checked })} className="h-4 w-4 accent-brand-600" />
                Clinical / medical qualification required
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} className="h-4 w-4 accent-brand-600" />
                Active in marketplace
              </label>
            </div>
            <button disabled={busy} type="submit" className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? 'Saving…' : modalMode === 'create' ? 'Create service' : 'Save changes'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
