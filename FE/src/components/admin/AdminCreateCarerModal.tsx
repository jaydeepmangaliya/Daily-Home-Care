import { useEffect, useState } from 'react';
import { Check, Loader2, MapPin, Search, X } from 'lucide-react';
import { api } from '../../api';
import { rupees } from '../../utils';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (msg: string) => void;
  onError: (err: string) => void;
}

export function AdminCreateCarerModal({ open, onClose, onCreated, onError }: Props) {
  const [services, setServices] = useState<any[]>([]);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<'female' | 'male' | 'other'>('female');
  const [experienceYears, setExperienceYears] = useState('4');
  const [serviceRadiusKm, setServiceRadiusKm] = useState('10');
  const [bio, setBio] = useState('');
  const [schedulePreset, setSchedulePreset] = useState<'daily' | 'weekdays' | 'nights'>('daily');
  const [verificationStatus, setVerificationStatus] = useState<'approved' | 'pending'>('approved');
  const [selectedServices, setSelectedServices] = useState<Record<number, string>>({});

  // City / Place Search (e.g. Porbandar, Bhanvad, Ahmedabad, Rajkot)
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickedPlace, setPickedPlace] = useState<{ displayName: string; lat: number; lng: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api('/admin/services').then((r) => {
      const list = (r.data ?? []).filter((s: any) => s.isActive);
      setServices(list);
      if (list.length > 0 && Object.keys(selectedServices).length === 0) {
        const def = list.find((s: any) => s.code === 'elderly_companion') ?? list[0];
        setSelectedServices({ [def.id]: String(Math.round((def.minRatePaise + def.maxRatePaise) / 200)) });
      }
    }).catch(() => {});
  }, [open]);

  useEffect(() => {
    const q = placeQuery.trim();
    if (!open || q.length < 2 || (pickedPlace && q === pickedPlace.displayName)) {
      setPlaceResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      api('/location/search', { auth: false, query: { q } })
        .then((r) => { if (alive) setPlaceResults(r.data ?? []); })
        .catch(() => { if (alive) setPlaceResults([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [placeQuery, pickedPlace, open]);

  if (!open) return null;

  function toggleSvc(s: any) {
    setSelectedServices((prev) => {
      const copy = { ...prev };
      if (copy[s.id] !== undefined) delete copy[s.id];
      else copy[s.id] = String(Math.round((s.minRatePaise + s.maxRatePaise) / 200));
      return copy;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pickedPlace) return onError('Search and select the caregiver’s city/area (e.g. Porbandar, Bhanvad).');
    const svcEntries = Object.entries(selectedServices).map(([sid, rateStr]) => ({
      serviceId: Number(sid),
      hourlyRatePaise: Math.round(Number(rateStr) * 100),
    }));
    if (svcEntries.length === 0) return onError('Select at least one service for this caregiver.');

    setBusy(true);
    onError('');
    try {
      await api('/admin/carers', {
        method: 'POST',
        body: {
          fullName: fullName.trim(),
          phone: phone.trim(),
          gender,
          bio: bio.trim() || `Verified caregiver based in ${pickedPlace.displayName}.`,
          experienceYears: Number(experienceYears),
          homeLat: pickedPlace.lat,
          homeLng: pickedPlace.lng,
          serviceRadiusKm: Number(serviceRadiusKm),
          languages: ['gu', 'hi', 'en'],
          services: svcEntries,
          schedulePreset,
          verificationStatus,
        },
      });
      onCreated(`Added ${verificationStatus} caregiver ${fullName.trim()} in ${pickedPlace.displayName}!`);
      setFullName('');
      setPhone('');
      setBio('');
      setPickedPlace(null);
      setPlaceQuery('');
      onClose();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Onboard Caregiver in Any City</h2>
            <p className="text-xs text-slate-500">Directly register &amp; approve a verified caregiver in Porbandar, Bhanvad, Ahmedabad, or any town.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-bold text-slate-600">Full name *</label>
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Kiranben Jadeja" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600">Indian mobile *</label>
            <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543211" className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
          </div>
        </div>

        {/* City / Location Picker */}
        <div>
          <label className="text-xs font-bold text-slate-600">Home city / area * (type Porbandar, Bhanvad, etc.)</label>
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={placeQuery}
              onChange={(e) => { setPlaceQuery(e.target.value); setPickedPlace(null); }}
              placeholder="Search any city or town in India…"
              className="min-h-10 w-full rounded-xl border border-slate-300 pr-9 pl-9 text-sm font-medium focus:border-brand-600 focus:outline-none"
            />
            {searching && <Loader2 className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-brand-600" />}
          </div>
          {pickedPlace && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
              <Check className="h-3.5 w-3.5" /> {pickedPlace.displayName} ({pickedPlace.lat.toFixed(3)}, {pickedPlace.lng.toFixed(3)})
            </div>
          )}
          {placeResults.length > 0 && (
            <div className="mt-1.5 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {placeResults.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => { setPickedPlace({ displayName: p.displayName, lat: p.lat, lng: p.lng }); setPlaceQuery(p.displayName); setPlaceResults([]); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-bold text-slate-800 hover:bg-brand-50"
                >
                  <MapPin className="h-3.5 w-3.5 text-brand-600" /> {p.displayName}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="text-xs font-bold text-slate-600">Gender</label>
            <select value={gender} onChange={(e) => setGender(e.target.value as any)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm font-semibold">
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600">Experience (yrs)</label>
            <input type="number" min={0} max={50} value={experienceYears} onChange={(e) => setExperienceYears(e.target.value)} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600">Radius (km)</label>
            <input type="number" min={1} max={50} value={serviceRadiusKm} onChange={(e) => setServiceRadiusKm(e.target.value)} className="tnum mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-600">Weekly schedule</label>
            <select value={schedulePreset} onChange={(e) => setSchedulePreset(e.target.value as any)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
              <option value="daily">Daily 7 AM – 9 PM</option>
              <option value="weekdays">Mon–Fri 8 AM – 8 PM</option>
              <option value="nights">Night shift 8 PM – 7 AM</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600">Initial KYC status</label>
            <select value={verificationStatus} onChange={(e) => setVerificationStatus(e.target.value as any)} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
              <option value="approved">Approved immediately (Live)</option>
              <option value="pending">Pending review</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold text-slate-600">Services &amp; hourly rate (₹/hr) *</label>
          <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            {services.map((s) => {
              const checked = selectedServices[s.id] !== undefined;
              return (
                <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 font-bold text-slate-800">
                    <input type="checkbox" checked={checked} onChange={() => toggleSvc(s)} className="h-4 w-4 accent-brand-600" />
                    {s.nameEn} <span className="font-normal text-slate-400">({rupees(s.minRatePaise)}–{rupees(s.maxRatePaise)})</span>
                  </label>
                  {checked && (
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={selectedServices[s.id]}
                      onChange={(e) => setSelectedServices({ ...selectedServices, [s.id]: e.target.value })}
                      className="tnum h-8 w-24 rounded-lg border border-slate-300 bg-white px-2 text-right font-bold"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-slate-600">Short bio (optional)</label>
          <input value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Experienced elderly companion & home care helper" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
        </div>

        <button disabled={busy} type="submit" className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? 'Creating caregiver…' : 'Save & onboard caregiver'}
        </button>
      </form>
    </div>
  );
}
