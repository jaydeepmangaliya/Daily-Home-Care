import { useEffect, useState } from 'react';
import {
  Check, Home, Loader2, LocateFixed, MapPin, Navigation, Plus, Search, Trash2, Users, X,
} from 'lucide-react';
import { api } from '../api';
import { LiveLocation } from '../location';

export interface SavedAddress {
  id: string;
  label: string;
  line1: string;
  landmark?: string | null;
  area?: string | null;
  pincode?: string | null;
  lat?: number;
  lng?: number;
}

export interface PlaceChoice {
  area: string | null;
  city: string;
  state: string;
  pincode: string | null;
  displayName: string;
  lat: number;
  lng: number;
  serviceable?: boolean;
  nearbyCarersCount?: number;
}

export type ActiveLocation =
  | { kind: 'live' }
  | { kind: 'saved'; address: SavedAddress }
  | { kind: 'place'; place: PlaceChoice };

const QUICK_CITIES: PlaceChoice[] = [
  { area: 'Porbandar', city: 'Porbandar', state: 'Gujarat', pincode: null, displayName: 'Porbandar, Gujarat', lat: 21.6417, lng: 69.6293 },
  { area: 'Rajkot', city: 'Rajkot', state: 'Gujarat', pincode: null, displayName: 'Rajkot, Gujarat', lat: 22.3039, lng: 70.8022 },
  { area: 'Ahmedabad', city: 'Ahmedabad', state: 'Gujarat', pincode: null, displayName: 'Ahmedabad, Gujarat', lat: 23.0225, lng: 72.5714 },
  { area: 'Jamnagar', city: 'Jamnagar', state: 'Gujarat', pincode: null, displayName: 'Jamnagar, Gujarat', lat: 22.4707, lng: 70.0577 },
  { area: 'Junagadh', city: 'Junagadh', state: 'Gujarat', pincode: null, displayName: 'Junagadh, Gujarat', lat: 21.5222, lng: 70.4579 },
  { area: 'Bhavnagar', city: 'Bhavnagar', state: 'Gujarat', pincode: null, displayName: 'Bhavnagar, Gujarat', lat: 21.7645, lng: 72.1519 },
  { area: 'Surat', city: 'Surat', state: 'Gujarat', pincode: null, displayName: 'Surat, Gujarat', lat: 21.1702, lng: 72.8311 },
  { area: 'Vadodara', city: 'Vadodara', state: 'Gujarat', pincode: null, displayName: 'Vadodara, Gujarat', lat: 22.3072, lng: 73.1812 },
];

const LABEL_PRESETS = ["Father's Home", "Mother's Home", 'Home', 'Parents House', 'Office'];

interface Props {
  open: boolean;
  initialView?: 'pick' | 'add';
  bookedFor: 'self' | 'other';
  recipientRelation?: string;
  liveLoc: LiveLocation | null;
  locStatus: string;
  detectLiveGps: () => Promise<LiveLocation | null>;
  addresses: SavedAddress[];
  active: ActiveLocation;
  onSelect: (next: ActiveLocation) => void;
  onAddressSaved: (addr: SavedAddress) => Promise<void> | void;
  onAddressDeleted?: (id: string) => Promise<void> | void;
  onClose: () => void;
}

export function LocationPickerModal({
  open,
  initialView = 'pick',
  bookedFor,
  recipientRelation,
  liveLoc,
  locStatus,
  detectLiveGps,
  addresses,
  active,
  onSelect,
  onAddressSaved,
  onAddressDeleted,
  onClose,
}: Props) {
  const [view, setView] = useState<'pick' | 'add'>(initialView);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceChoice[]>([]);
  const [searching, setSearching] = useState(false);

  // Add-address form state
  const [addPlace, setAddPlace] = useState<PlaceChoice | null>(null);
  const [addSearch, setAddSearch] = useState('');
  const [addSuggestions, setAddSuggestions] = useState<PlaceChoice[]>([]);
  const [addSearching, setAddSearching] = useState(false);
  const [label, setLabel] = useState('Home');
  const [line1, setLine1] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pincode, setPincode] = useState('');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setView(initialView);
    setQuery('');
    setResults([]);
    setFormErr('');
    if (bookedFor === 'other' && recipientRelation) {
      setLabel(`${recipientRelation}'s Home`);
    } else {
      setLabel('Home');
    }
    if (active.kind === 'place') {
      setAddPlace(active.place);
      setAddSearch(active.place.displayName);
      setPincode(active.place.pincode ?? '');
    } else if (bookedFor === 'self' && liveLoc) {
      setAddPlace({
        area: liveLoc.area,
        city: liveLoc.city,
        state: liveLoc.state,
        pincode: liveLoc.pincode,
        displayName: liveLoc.displayName,
        lat: liveLoc.lat,
        lng: liveLoc.lng,
      });
      setAddSearch(liveLoc.displayName);
      setPincode(liveLoc.pincode ?? '');
    } else {
      setAddPlace(null);
      setAddSearch('');
      setPincode('');
    }
    setLine1('');
    setLandmark('');
  }, [open, initialView, bookedFor, recipientRelation, active, liveLoc]);

  // Debounced place search in Pick view
  useEffect(() => {
    const q = query.trim();
    if (!open || view !== 'pick' || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      api('/location/search', { auth: false, query: { q } })
        .then((r) => { if (alive) setResults(r.data ?? []); })
        .catch(() => { if (alive) setResults([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 260);
    return () => { alive = false; clearTimeout(t); };
  }, [query, open, view]);

  // Debounced place search inside Add Address form
  useEffect(() => {
    const q = addSearch.trim();
    if (!open || view !== 'add' || q.length < 2 || (addPlace && q === addPlace.displayName)) {
      setAddSuggestions([]);
      setAddSearching(false);
      return;
    }
    let alive = true;
    setAddSearching(true);
    const t = setTimeout(() => {
      api('/location/search', { auth: false, query: { q } })
        .then((r) => { if (alive) setAddSuggestions(r.data ?? []); })
        .catch(() => { if (alive) setAddSuggestions([]); })
        .finally(() => { if (alive) setAddSearching(false); });
    }, 260);
    return () => { alive = false; clearTimeout(t); };
  }, [addSearch, addPlace, open, view]);

  if (!open) return null;

  async function useCurrentGpsForForm() {
    setFormErr('');
    const loc = liveLoc ?? (await detectLiveGps());
    if (!loc) {
      setFormErr('Could not detect GPS. You can search and select any city above instead.');
      return;
    }
    const place: PlaceChoice = {
      area: loc.area,
      city: loc.city,
      state: loc.state,
      pincode: loc.pincode,
      displayName: loc.displayName,
      lat: loc.lat,
      lng: loc.lng,
    };
    setAddPlace(place);
    setAddSearch(place.displayName);
    setAddSuggestions([]);
    if (loc.pincode) setPincode(loc.pincode);
  }

  async function handleSaveAddress(e: React.FormEvent) {
    e.preventDefault();
    setFormErr('');
    if (!addPlace) {
      setFormErr('Search and select the city or area first (e.g. Porbandar, Rajkot).');
      return;
    }
    const street = line1.trim();
    if (street.length < 3) {
      setFormErr('Enter flat/house number and street or locality name.');
      return;
    }
    const pin = pincode.trim();
    if (pin && !/^\d{6}$/.test(pin)) {
      setFormErr('Pincode must be 6 digits (or leave it blank).');
      return;
    }
    setSaving(true);
    try {
      const areaLabel = addPlace.area && addPlace.area.toLowerCase() !== addPlace.city.toLowerCase()
        ? `${addPlace.area}, ${addPlace.city}`
        : addPlace.displayName;
      const { data } = await api('/addresses', {
        method: 'POST',
        body: {
          label: label.trim() || 'Home',
          line1: street,
          landmark: landmark.trim() || undefined,
          area: areaLabel,
          pincode: pin || undefined,
          lat: addPlace.lat,
          lng: addPlace.lng,
        },
      });
      await onAddressSaved(data);
      onSelect({ kind: 'saved', address: data });
      onClose();
    } catch (err: any) {
      setFormErr(err.message || 'Could not save address');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api(`/addresses/${id}`, { method: 'DELETE' });
      await onAddressDeleted?.(id);
    } catch {
      // ignore
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Choose care location"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {view === 'add'
                ? 'Add a care address'
                : bookedFor === 'other'
                  ? `Where does ${recipientRelation ? `your ${recipientRelation.toLowerCase()}` : 'the patient'} need care?`
                  : 'Choose care location'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {view === 'add'
                ? 'Save an address in any city — for yourself or a family member.'
                : 'Search any city, area, or pincode in India, or use your live GPS.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-2.5">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
            <button
              type="button"
              onClick={() => setView('pick')}
              className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
                view === 'pick' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Search className="h-3.5 w-3.5" /> Search city or saved
            </button>
            <button
              type="button"
              onClick={() => setView('add')}
              className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
                view === 'add' ? 'bg-white text-brand-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Plus className="h-3.5 w-3.5" /> Add new address
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {view === 'pick' ? (
            <div className="space-y-5">
              {/* Place Search Bar */}
              <div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    autoFocus
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search Porbandar, Rajkot, MG Road, 360575…"
                    className="min-h-12 w-full rounded-2xl border border-slate-300 bg-white pr-10 pl-10 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 focus:outline-none"
                  />
                  {searching && (
                    <Loader2 className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 animate-spin text-brand-600" />
                  )}
                  {!searching && query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Live Autocomplete Suggestions */}
                {query.trim().length >= 2 && (
                  <div className="mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
                    {!searching && results.length === 0 ? (
                      <div className="p-4 text-center text-xs font-medium text-slate-500">
                        No matching places found for “{query}”. Try a nearby town or city name.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {results.map((p, idx) => (
                          <button
                            key={`${p.displayName}-${idx}`}
                            type="button"
                            onClick={() => { onSelect({ kind: 'place', place: p }); onClose(); }}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-brand-50/60"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                                <MapPin className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-sm font-bold text-slate-900">{p.displayName}</div>
                                <div className="text-xs text-slate-500">
                                  {p.pincode ? `PIN ${p.pincode}` : `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`}
                                </div>
                              </div>
                            </div>
                            {typeof p.nearbyCarersCount === 'number' && (
                              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                p.nearbyCarersCount > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                              }`}>
                                {p.nearbyCarersCount > 0 ? `${p.nearbyCarersCount} caregivers` : '0 caregivers yet'}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Use My Live GPS Card */}
              <div>
                <div className="mb-2 text-[11px] font-extrabold tracking-wider text-slate-400 uppercase">
                  Current location
                </div>
                <div
                  className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                    active.kind === 'live'
                      ? 'border-brand-600 bg-brand-50/50 ring-2 ring-brand-600/10'
                      : 'border-slate-200 bg-white hover:border-brand-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => { onSelect({ kind: 'live' }); onClose(); }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white">
                      <Navigation className="h-4 w-4" />
                      <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-400" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                        Use my live GPS
                        {active.kind === 'live' && <Check className="h-4 w-4 text-brand-600" />}
                      </div>
                      <div className="truncate text-xs font-medium text-slate-500">
                        {liveLoc ? liveLoc.displayName : locStatus === 'detecting' ? 'Detecting GPS…' : 'Tap to detect location'}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => detectLiveGps()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-brand-700 hover:border-brand-500"
                  >
                    <LocateFixed className="h-3.5 w-3.5" /> Refresh
                  </button>
                </div>
              </div>

              {/* Quick Cities (for instant 1-tap booking in another city like Porbandar) */}
              {query.trim().length < 2 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-extrabold tracking-wider text-slate-400 uppercase">
                      Quick select city (for family or self)
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_CITIES.map((c) => {
                      const isSel = active.kind === 'place' && active.place.city === c.city;
                      return (
                        <button
                          key={c.city}
                          type="button"
                          onClick={() => { onSelect({ kind: 'place', place: c }); onClose(); }}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                            isSel
                              ? 'border-brand-600 bg-brand-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700'
                          }`}
                        >
                          <MapPin className="h-3 w-3 opacity-70" /> {c.city}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Saved Addresses */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-extrabold tracking-wider text-slate-400 uppercase">
                    Saved addresses ({addresses.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setView('add')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add new
                  </button>
                </div>

                {addresses.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                    No saved addresses yet. Save your home or a parent’s address in another city for 1-tap booking.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {addresses.map((a) => {
                      const isSel = active.kind === 'saved' && active.address.id === a.id;
                      const isFamily = /father|mother|parent|dad|mom|family|grand/i.test(a.label);
                      return (
                        <div
                          key={a.id}
                          className={`flex items-center justify-between gap-2 rounded-2xl border p-3.5 transition ${
                            isSel
                              ? 'border-brand-600 bg-brand-50/50 ring-2 ring-brand-600/10'
                              : 'border-slate-200 bg-white hover:border-brand-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => { onSelect({ kind: 'saved', address: a }); onClose(); }}
                            className="flex min-w-0 flex-1 items-start gap-3 text-left"
                          >
                            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                              isSel ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'
                            }`}>
                              {isFamily ? <Users className="h-4 w-4" /> : <Home className="h-4 w-4" />}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                                <span className="truncate">{a.label}</span>
                                {isSel && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                              </div>
                              <div className="truncate text-xs text-slate-500">
                                {a.line1}{a.area && !a.line1.toLowerCase().includes(a.area.toLowerCase()) ? ` · ${a.area}` : ''}
                              </div>
                            </div>
                          </button>
                          {onAddressDeleted && (
                            <button
                              type="button"
                              onClick={() => handleDelete(a.id)}
                              title="Remove saved address"
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Add New Address Form — works for ANY city (e.g. Porbandar while in Bhanvad) */
            <form onSubmit={handleSaveAddress} className="space-y-4">
              {formErr && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                  {formErr}
                </div>
              )}

              {/* Step 1: City / Area Picker */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-700">1. City or area *</label>
                  <button
                    type="button"
                    onClick={useCurrentGpsForForm}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"
                  >
                    <LocateFixed className="h-3.5 w-3.5" /> Use my GPS
                  </button>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={addSearch}
                    onChange={(e) => { setAddSearch(e.target.value); setAddPlace(null); }}
                    placeholder="Type city or area (e.g. Porbandar, Junagadh, Rajkot)…"
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pr-9 pl-10 text-sm font-medium focus:border-brand-600 focus:outline-none"
                  />
                  {addSearching && <Loader2 className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-brand-600" />}
                </div>
                {addPlace && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                    <Check className="h-3.5 w-3.5" /> Selected: {addPlace.displayName}
                  </div>
                )}
                {addSuggestions.length > 0 && (
                  <div className="mt-1.5 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                    {addSuggestions.map((p, idx) => (
                      <button
                        key={`${p.displayName}-${idx}`}
                        type="button"
                        onClick={() => {
                          setAddPlace(p);
                          setAddSearch(p.displayName);
                          setAddSuggestions([]);
                          if (p.pincode) setPincode(p.pincode);
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-bold text-slate-800 hover:bg-brand-50"
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-600" />
                        <span className="truncate">{p.displayName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Step 2: Label */}
              <div>
                <label className="mb-1.5 block text-xs font-extrabold text-slate-700">2. Save address as</label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {LABEL_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setLabel(preset)}
                      className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                        label === preset
                          ? 'border-brand-600 bg-brand-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-brand-400'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Father's Home — Porbandar"
                  maxLength={40}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                />
              </div>

              {/* Step 3: Street, Landmark & Pincode */}
              <div>
                <label className="mb-1.5 block text-xs font-extrabold text-slate-700">3. House / Flat &amp; Street *</label>
                <input
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="e.g. Plot 14, MG Road, Chhaya, Porbandar"
                  maxLength={200}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-600">Landmark (optional)</label>
                  <input
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    placeholder="e.g. Near Sudama Chowk"
                    maxLength={120}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-600">Pincode (optional)</label>
                  <input
                    inputMode="numeric"
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    placeholder="360575"
                    className="tnum min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-12 flex-1 rounded-xl bg-brand-600 text-sm font-extrabold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save & use this address'}
                </button>
                <button
                  type="button"
                  onClick={() => setView('pick')}
                  className="min-h-12 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
