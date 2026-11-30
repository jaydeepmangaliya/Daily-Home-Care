import { useCallback, useEffect, useState } from 'react';
import { Clock, Play, Radio, Save, Server, Settings } from 'lucide-react';
import { api } from '../../api';

interface Props {
  ops: any;
  onSuccess: (msg: string) => void;
  onError: (err: string) => void;
  onChanged: () => void;
}

const SETTING_META: Record<string, { label: string; type: 'number' | 'text' | 'bool'; hint: string }> = {
  commission_pct: { label: 'Platform commission (%)', type: 'number', hint: 'Caregiver automatically receives 100 − commission %' },
  emergency_surge_pct: { label: 'Emergency surge (%)', type: 'number', hint: 'Added for immediate 30-min arrival bookings' },
  max_search_km: { label: 'Max search radius (km)', type: 'number', hint: 'Hard cap on nearest-carer search radius' },
  offer_ttl_normal_min: { label: 'Normal offer timeout (min)', type: 'number', hint: 'Minutes before auto-offering next nearest caregiver' },
  offer_ttl_emergency_min: { label: 'Emergency offer timeout (min)', type: 'number', hint: 'Faster timeout for urgent requests' },
  max_offer_tries: { label: 'Max caregiver offer tries', type: 'number', hint: 'Number of caregivers tried before booking expires' },
  support_phone: { label: 'Support helpline phone', type: 'text', hint: 'Shown across the app and booking screens' },
  maintenance_mode: { label: 'Maintenance mode', type: 'bool', hint: 'Flag platform maintenance state' },
};

export function AdminSettingsTab({ ops, onSuccess, onError, onChanged }: Props) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/settings');
      const map: Record<string, string> = {};
      for (const item of r.data ?? []) map[item.key] = item.value;
      setValues(map);
    } catch (e: any) {
      onError(e.message);
    }
  }, [onError]);

  useEffect(() => { load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError('');
    try {
      await api('/admin/settings', { method: 'PUT', body: { settings: values } });
      onSuccess('Platform settings saved and logged to audit trail.');
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function triggerExpiry() {
    setBusy(true);
    onError('');
    try {
      const r = await api('/admin/system/expire-offers', { method: 'POST' });
      onSuccess(`Offer expiry sweep complete — checked ${r.data.checked}, expired ${r.data.expired}.`);
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const uptimeMin = ops ? Math.floor((ops.uptimeSeconds ?? 0) / 60) : 0;

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-12">
      {/* Platform Settings Form */}
      <form onSubmit={save} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-brand-600" />
          <h2 className="text-base font-extrabold text-slate-900">Platform Rules &amp; Configuration</h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">All changes are stored in MySQL and logged to the immutable audit log.</p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {Object.entries(SETTING_META).map(([key, meta]) => (
            <div key={key} className={meta.type === 'bool' ? 'sm:col-span-2' : ''}>
              {meta.type === 'bool' ? (
                <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{meta.label}</div>
                    <div className="text-xs text-slate-500">{meta.hint}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={values[key] === 'true'}
                    onChange={(e) => setValues({ ...values, [key]: e.target.checked ? 'true' : 'false' })}
                    className="h-5 w-5 accent-brand-600"
                  />
                </label>
              ) : (
                <>
                  <label className="block text-xs font-extrabold text-slate-700">{meta.label}</label>
                  <input
                    type={meta.type}
                    value={values[key] ?? ''}
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                    className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold focus:border-brand-600 focus:outline-none"
                  />
                  <div className="mt-0.5 text-[11px] text-slate-400">{meta.hint}</div>
                </>
              )}
            </div>
          ))}
        </div>

        <button
          disabled={busy}
          type="submit"
          className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-6 text-sm font-extrabold text-white shadow-xs hover:bg-brand-700 disabled:opacity-50"
        >
          <Save className="h-4 w-4" /> {busy ? 'Saving…' : 'Save platform settings'}
        </button>
      </form>

      {/* Live System Health & Ops Tools */}
      <div className="space-y-5 lg:col-span-5">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-brand-600" />
            <h2 className="text-base font-extrabold text-slate-900">Live System Health</h2>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-emerald-50/80 p-4">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                <Radio className="h-3.5 w-3.5" /> Live WS Users
              </div>
              <div className="tnum mt-1 text-2xl font-extrabold text-emerald-900">{ops?.realtime?.connectedUsers ?? 0}</div>
              <div className="tnum text-[11px] text-emerald-700">{ops?.realtime?.totalConnections ?? 0} open sockets</div>
            </div>
            <div className="rounded-2xl bg-slate-50 p-4">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
                <Clock className="h-3.5 w-3.5" /> API Uptime
              </div>
              <div className="tnum mt-1 text-2xl font-extrabold text-slate-900">{uptimeMin} min</div>
              <div className="text-[11px] text-slate-500">MySQL + WebSocket OK</div>
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-extrabold text-slate-900">Manual System Jobs</h2>
          <p className="mt-1 text-xs text-slate-500">Trigger background operations immediately without waiting for the scheduler.</p>

          <button
            type="button"
            disabled={busy}
            onClick={triggerExpiry}
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 text-xs font-extrabold text-brand-800 hover:bg-brand-100 disabled:opacity-50"
          >
            <Play className="h-4 w-4" /> Run Offer Expiry &amp; Auto-Match Sweep Now
          </button>
        </div>
      </div>
    </div>
  );
}
