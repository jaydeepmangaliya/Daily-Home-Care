import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, Layers, Loader2, LocateFixed, MapPin, X,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { loadGoogleMapsApi, MAP_PROVIDER } from '../config/maps';

export interface ConfirmedPinAddress {
  houseFlat: string;
  line1: string;
  area: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  lat: number;
  lng: number;
  displayName: string;
  serviceable: boolean;
  nearbyCarersCount: number;
  contactName?: string;
  contactPhone?: string;
}

/** Kept exported for any legacy imports. */
export type PinnedDestination = ConfirmedPinAddress & { customLine1?: string };

interface StateCitiesEntry {
  state: string;
  cities: Array<{ name: string; isActive: boolean; lat?: number; lng?: number }>;
}

interface MapPinPickerModalProps {
  open: boolean;
  mode?: 'primary' | 'someone_else';
  initialLat?: number;
  initialLng?: number;
  initialAddress?: Partial<ConfirmedPinAddress>;
  title?: string;
  onClose: () => void;
  onConfirm: (pin: ConfirmedPinAddress) => void;
}

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const SAT_TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

// Client-side reverse-geocode cache keyed by rounded coordinates (~11 m grid) to avoid redundant API calls
const clientReverseCache = new Map<string, any>();

function makeDraggablePinIcon() {
  return L.divIcon({
    className: '',
    iconSize: [38, 48],
    iconAnchor: [19, 46],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div style="width:32px;height:32px;border-radius:9999px;background:#dc2626;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(220,38,38,0.5);display:flex;align-items:center;justify-content:center;">
          <div style="width:9px;height:9px;border-radius:9999px;background:#ffffff;"></div>
        </div>
        <div style="width:3px;height:14px;background:#0f172a;border-radius:2px;"></div>
      </div>
    `,
  });
}

export function MapPinPickerModal({
  open,
  mode = 'someone_else',
  initialLat = 22.3039,
  initialLng = 70.8022,
  initialAddress,
  title,
  onClose,
  onConfirm,
}: MapPinPickerModalProps) {
  const { t } = useI18n();

  // Step A (State -> City) is shown first when booking for someone else; primary mode goes straight to map
  const [step, setStep] = useState<'city' | 'map'>(mode === 'someone_else' ? 'city' : 'map');
  const [statesList, setStatesList] = useState<StateCitiesEntry[]>([]);
  const [selectedState, setSelectedState] = useState(initialAddress?.state || 'Gujarat');
  const [selectedCity, setSelectedCity] = useState(initialAddress?.city || 'Rajkot');
  const [geocodingCity, setGeocodingCity] = useState(false);

  const [mapStyle, setMapStyle] = useState<'street' | 'satellite'>('street');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: initialAddress?.lat ?? initialLat,
    lng: initialAddress?.lng ?? initialLng,
  });
  const [resolving, setResolving] = useState(false);
  const [manualFallback, setManualFallback] = useState(false);
  const [serviceable, setServiceable] = useState(true);
  const [nearbyCarersCount, setNearbyCarersCount] = useState(0);

  // Editable address & contact fields
  const [houseFlat, setHouseFlat] = useState(initialAddress?.houseFlat || '');
  const [streetArea, setStreetArea] = useState(initialAddress?.line1 || initialAddress?.area || '');
  const [landmark, setLandmark] = useState(initialAddress?.landmark || '');
  const [cityField, setCityField] = useState(initialAddress?.city || '');
  const [stateField, setStateField] = useState(initialAddress?.state || '');
  const [pincode, setPincode] = useState(initialAddress?.pincode || '');
  const [contactName, setContactName] = useState(initialAddress?.contactName || '');
  const [contactPhone, setContactPhone] = useState(initialAddress?.contactPhone || '');
  const [formError, setFormError] = useState('');

  const mapBoxRef = useRef<HTMLDivElement | null>(null);
  const gMapRef = useRef<any>(null);
  const gMarkerRef = useRef<any>(null);
  const lMapRef = useRef<L.Map | null>(null);
  const lMarkerRef = useRef<L.Marker | null>(null);
  const lTileRef = useRef<L.TileLayer | null>(null);

  // Load Indian states + cities once when modal opens
  useEffect(() => {
    if (!open || statesList.length > 0) return;
    api('/location/states-cities', { auth: false })
      .then((r) => {
        if (Array.isArray(r.data?.states)) {
          setStatesList(r.data.states);
        }
      })
      .catch(() => {});
  }, [open, statesList.length]);

  // Reset form state whenever modal opens
  useEffect(() => {
    if (!open) return;
    setStep(mode === 'someone_else' ? 'city' : 'map');
    setCoords({
      lat: initialAddress?.lat ?? initialLat,
      lng: initialAddress?.lng ?? initialLng,
    });
    setHouseFlat(initialAddress?.houseFlat || '');
    setStreetArea(initialAddress?.line1 || initialAddress?.area || '');
    setLandmark(initialAddress?.landmark || '');
    setCityField(initialAddress?.city || '');
    setStateField(initialAddress?.state || '');
    setPincode(initialAddress?.pincode || '');
    setContactName(initialAddress?.contactName || '');
    setContactPhone(initialAddress?.contactPhone || '');
    setSelectedState(initialAddress?.state || 'Gujarat');
    setSelectedCity(initialAddress?.city || 'Rajkot');
    setFormError('');
    setManualFallback(false);
  }, [open, mode, initialLat, initialLng, initialAddress]);

  const currentCities = statesList.find((s) => s.state === selectedState)?.cities ?? [];

  // Step A -> Step B: geocode "City, State" and center map
  const handleContinueToMap = async () => {
    if (!selectedState || !selectedCity) {
      setFormError('Please select both State and City.');
      return;
    }
    setFormError('');
    setGeocodingCity(true);
    try {
      const { data } = await api('/location/geocode', {
        query: { city: selectedCity, state: selectedState },
        auth: false,
      });
      setCoords({ lat: Number(data.lat), lng: Number(data.lng) });
      setCityField(data.city || selectedCity);
      setStateField(data.state || selectedState);
      setServiceable(!!data.serviceable);
      setNearbyCarersCount(Number(data.nearbyCarersCount ?? 0));
      setStep('map');
    } catch (e: any) {
      setFormError(e?.message || 'Could not find that city. Please try another.');
    } finally {
      setGeocodingCity(false);
    }
  };

  // Mount interactive map (Google Maps JS API when configured, Leaflet + OSM fallback in dev)
  useEffect(() => {
    if (!open || step !== 'map') return;
    const el = mapBoxRef.current;
    if (!el) return;

    if (MAP_PROVIDER === 'google') {
      let cancelled = false;
      loadGoogleMapsApi()
        .then((gmaps) => {
          if (cancelled || !mapBoxRef.current) return;
          const map = new gmaps.Map(mapBoxRef.current, {
            center: { lat: coords.lat, lng: coords.lng },
            zoom: 15,
            mapTypeId: mapStyle === 'satellite' ? 'hybrid' : 'roadmap',
            streetViewControl: false,
            mapTypeControl: false,
            fullscreenControl: false,
            gestureHandling: 'greedy',
          });
          const marker = new gmaps.Marker({
            position: { lat: coords.lat, lng: coords.lng },
            map,
            draggable: true,
            title: 'Drag to move pin',
          });
          marker.addListener('dragend', () => {
            const p = marker.getPosition();
            if (p) setCoords({ lat: Number(p.lat().toFixed(6)), lng: Number(p.lng().toFixed(6)) });
          });
          map.addListener('click', (e: any) => {
            if (!e.latLng) return;
            marker.setPosition(e.latLng);
            map.panTo(e.latLng);
            setCoords({ lat: Number(e.latLng.lat().toFixed(6)), lng: Number(e.latLng.lng().toFixed(6)) });
          });
          gMapRef.current = map;
          gMarkerRef.current = marker;
        })
        .catch(() => {});

      return () => {
        cancelled = true;
        gMapRef.current = null;
        gMarkerRef.current = null;
      };
    }

    // Leaflet fallback
    const map = L.map(el, { zoomControl: true, attributionControl: false }).setView([coords.lat, coords.lng], 15);
    lTileRef.current = L.tileLayer(mapStyle === 'satellite' ? SAT_TILE_URL : OSM_TILE_URL, { maxZoom: 19 }).addTo(map);
    const marker = L.marker([coords.lat, coords.lng], { draggable: true, icon: makeDraggablePinIcon() }).addTo(map);

    marker.on('dragend', () => {
      const p = marker.getLatLng();
      setCoords({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
    });
    map.on('click', (e: L.LeafletMouseEvent) => {
      marker.setLatLng(e.latlng);
      map.panTo(e.latlng, { animate: true });
      setCoords({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) });
    });

    lMapRef.current = map;
    lMarkerRef.current = marker;
    const tmr = setTimeout(() => map.invalidateSize(), 80);

    return () => {
      clearTimeout(tmr);
      map.remove();
      lMapRef.current = null;
      lMarkerRef.current = null;
      lTileRef.current = null;
    };
  }, [open, step]);

  // Switch street / satellite layer without remounting map
  useEffect(() => {
    if (gMapRef.current) {
      gMapRef.current.setMapTypeId(mapStyle === 'satellite' ? 'hybrid' : 'roadmap');
    }
    if (lMapRef.current) {
      if (lTileRef.current) lMapRef.current.removeLayer(lTileRef.current);
      lTileRef.current = L.tileLayer(mapStyle === 'satellite' ? SAT_TILE_URL : OSM_TILE_URL, { maxZoom: 19 }).addTo(lMapRef.current);
    }
  }, [mapStyle]);

  // Debounced (500 ms) reverse-geocoding on every pin move (cached by rounded coords)
  useEffect(() => {
    if (!open || step !== 'map') return;
    let cancelled = false;
    const cacheKey = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`;

    const applyGeo = (d: any) => {
      setServiceable(!!d.serviceable);
      setNearbyCarersCount(Number(d.nearbyCarersCount ?? 0));
      setManualFallback(!!d.manualFallback);
      if (!d.manualFallback) {
        const autoStreet = d.street || d.area || '';
        if (autoStreet) setStreetArea(autoStreet);
        if (d.city) setCityField(d.city);
        if (d.state) setStateField(d.state);
        if (d.pincode) setPincode(d.pincode);
      }
    };

    const cached = clientReverseCache.get(cacheKey);
    if (cached) {
      applyGeo(cached);
      return;
    }

    setResolving(true);
    const timer = setTimeout(() => {
      api('/location/reverse', { query: { lat: coords.lat, lng: coords.lng }, auth: false })
        .then((r) => {
          if (cancelled || !r.data) return;
          if (!r.data.manualFallback) clientReverseCache.set(cacheKey, r.data);
          applyGeo(r.data);
        })
        .catch(() => {
          if (!cancelled) setManualFallback(true);
        })
        .finally(() => {
          if (!cancelled) setResolving(false);
        });
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, step, coords.lat, coords.lng]);

  const movePinTo = useCallback((lat: number, lng: number) => {
    const clean = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    setCoords(clean);
    if (gMapRef.current && gMarkerRef.current) {
      const pos = { lat: clean.lat, lng: clean.lng };
      gMarkerRef.current.setPosition(pos);
      gMapRef.current.panTo(pos);
      gMapRef.current.setZoom(16);
    }
    if (lMapRef.current && lMarkerRef.current) {
      lMarkerRef.current.setLatLng([clean.lat, clean.lng]);
      lMapRef.current.setView([clean.lat, clean.lng], 16, { animate: true });
    }
  }, []);

  const handleUseMyLocation = () => {
    if (!('geolocation' in navigator)) {
      setFormError('GPS is not supported in this browser.');
      return;
    }
    setFormError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => movePinTo(pos.coords.latitude, pos.coords.longitude),
      () => setFormError('Could not read GPS. Please drag the pin on the map instead.'),
      { enableHighAccuracy: true, timeout: 8_000 },
    );
  };

  const handleConfirm = () => {
    setFormError('');
    if (mode === 'someone_else' && !serviceable) {
      setFormError(t('outOfServiceCity'));
      return;
    }
    const cleanStreet = streetArea.trim();
    const cleanHouse = houseFlat.trim();
    const line1 = [cleanHouse, cleanStreet].filter(Boolean).join(', ') || `${cityField || 'Location'}`;
    if (line1.length < 3) {
      setFormError('Please enter the street / area address.');
      return;
    }
    if (mode === 'someone_else' && contactName.trim().length < 2) {
      setFormError('Please enter the person’s name for the visit.');
      return;
    }
    const cleanCity = cityField.trim() || selectedCity;
    const cleanState = stateField.trim() || selectedState;
    const cleanPin = pincode.replace(/\D/g, '').slice(0, 6);

    onConfirm({
      houseFlat: cleanHouse,
      line1,
      area: cleanStreet || cleanCity,
      landmark: landmark.trim(),
      city: cleanCity,
      state: cleanState,
      pincode: cleanPin.length === 6 ? cleanPin : '',
      lat: coords.lat,
      lng: coords.lng,
      displayName: [cleanStreet || cleanCity, cleanCity, cleanState].filter(Boolean).join(', '),
      serviceable,
      nearbyCarersCount,
      ...(mode === 'someone_else'
        ? { contactName: contactName.trim(), contactPhone: contactPhone.trim() }
        : {}),
    });
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[900] flex flex-col bg-white sm:items-center sm:justify-center sm:bg-slate-900/60 sm:p-4 sm:backdrop-blur-xs"
    >
      <div className="flex h-full w-full flex-col overflow-hidden bg-white sm:max-h-[92vh] sm:max-w-2xl sm:rounded-3xl sm:shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {mode === 'someone_else' && step === 'map' && (
              <button
                type="button"
                onClick={() => setStep('city')}
                aria-label="Back to city selection"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <h2 className="truncate text-lg font-extrabold text-slate-900">
              {title || (mode === 'primary' ? t('myAddressTitle') : 'Select visit location')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* STEP A: State -> City dropdowns (Someone Else flow) */}
        {step === 'city' ? (
          <div className="flex flex-1 flex-col justify-between overflow-y-auto p-5 sm:p-6">
            <div className="space-y-5">
              <p className="text-base font-medium text-slate-700">
                Choose the state and city where the caregiver needs to visit.
              </p>

              <div>
                <label htmlFor="pin-state" className="block text-sm font-extrabold text-slate-800">
                  {t('pickStateLabel')}
                </label>
                <select
                  id="pin-state"
                  value={selectedState}
                  onChange={(e) => {
                    const nextState = e.target.value;
                    setSelectedState(nextState);
                    const firstCity = statesList.find((s) => s.state === nextState)?.cities[0]?.name || '';
                    setSelectedCity(firstCity);
                  }}
                  className="mt-2 min-h-12 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 text-base font-bold text-slate-900 focus:border-brand-600 focus:outline-none"
                >
                  {(statesList.length > 0 ? statesList : [{ state: 'Gujarat', cities: [{ name: 'Rajkot', isActive: true }] }]).map((s) => (
                    <option key={s.state} value={s.state}>{s.state}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pin-city" className="block text-sm font-extrabold text-slate-800">
                  {t('pickCityLabel')}
                </label>
                <select
                  id="pin-city"
                  value={selectedCity}
                  onChange={(e) => setSelectedCity(e.target.value)}
                  className="mt-2 min-h-12 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 text-base font-bold text-slate-900 focus:border-brand-600 focus:outline-none"
                >
                  {(currentCities.length > 0 ? currentCities : [{ name: 'Rajkot', isActive: true }]).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}{c.isActive ? ' ✓ Active' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {formError && (
                <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-base font-bold text-rose-800">
                  {formError}
                </div>
              )}
            </div>

            <div className="pt-6">
              <button
                type="button"
                disabled={geocodingCity || !selectedCity}
                onClick={handleContinueToMap}
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-6 text-lg font-extrabold text-white shadow-md hover:bg-brand-700 disabled:opacity-50"
              >
                {geocodingCity ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />}
                <span>{t('continueToMap')}</span>
              </button>
            </div>
          </div>
        ) : (
          /* STEP B, C, D, E: Full interactive map + draggable pin + editable fields + sticky Confirm button */
          <>
            <div className="flex-1 overflow-y-auto">
              {/* Out-of-service-area banner */}
              {!serviceable && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 border-b border-amber-300 bg-amber-50 px-4 py-3 text-base font-extrabold text-amber-950"
                >
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <span>{t('outOfServiceCity')} — you can still browse the map or pick an active city.</span>
                </div>
              )}

              {/* Map Canvas */}
              <div className="relative h-[42vh] min-h-[260px] w-full bg-slate-100">
                <div ref={mapBoxRef} className="h-full w-full" />

                {/* Top hint pill */}
                <div className="pointer-events-none absolute top-2.5 right-3 left-3 z-[400] flex justify-center">
                  <span className="rounded-full bg-slate-900/85 px-3.5 py-1.5 text-xs font-bold text-white shadow-md">
                    {resolving ? 'Finding address…' : t('pinDragHint')}
                  </span>
                </div>

                {/* Bottom-right Map Controls: Satellite toggle + Use my current location */}
                <div className="absolute right-3 bottom-3 z-[400] flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMapStyle((s) => (s === 'street' ? 'satellite' : 'street'))}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-2xl border border-slate-300 bg-white px-3.5 text-sm font-extrabold text-slate-900 shadow-lg hover:bg-slate-50"
                  >
                    <Layers className="h-4 w-4 text-brand-700" />
                    <span>{mapStyle === 'street' ? 'Satellite' : 'Map'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUseMyLocation}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-2xl border border-brand-300 bg-white px-3.5 text-sm font-extrabold text-brand-800 shadow-lg hover:bg-brand-50"
                  >
                    <LocateFixed className="h-4 w-4 text-brand-600" />
                    <span>GPS</span>
                  </button>
                </div>
              </div>

              {/* Editable Address & Contact Details */}
              <div className="space-y-3.5 p-4 sm:p-5">
                {manualFallback && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm font-bold text-amber-900">
                    {t('manualAddressHint')}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-sm font-bold text-slate-700">{t('houseFlatLabel')}</label>
                    <input
                      value={houseFlat}
                      onChange={(e) => setHouseFlat(e.target.value)}
                      placeholder="e.g. Flat 204, Shanti Niketan"
                      className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-slate-700">{t('landmarkLabel')}</label>
                    <input
                      value={landmark}
                      onChange={(e) => setLandmark(e.target.value)}
                      placeholder="e.g. Near Crystal Mall"
                      className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-700">{t('streetAreaLabel')} *</label>
                  <input
                    value={streetArea}
                    onChange={(e) => setStreetArea(e.target.value)}
                    placeholder="e.g. Kalawad Road, Rajkot"
                    className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-sm font-bold text-slate-700">City</label>
                    <input
                      value={cityField}
                      onChange={(e) => setCityField(e.target.value)}
                      className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-slate-700">State</label>
                    <input
                      value={stateField}
                      onChange={(e) => setStateField(e.target.value)}
                      className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-slate-700">{t('pincodeLabel')}</label>
                    <input
                      value={pincode}
                      maxLength={6}
                      onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="360005"
                      className="tnum mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>

                {mode === 'someone_else' && (
                  <div className="grid gap-3 border-t border-slate-200 pt-3.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-bold text-slate-700">{t('contactNameLabel')} *</label>
                      <input
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="e.g. Kantaben Patel"
                        className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-700">{t('contactPhoneLabel')}</label>
                      <input
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="10-digit mobile number"
                        className="tnum mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base font-medium text-slate-900 focus:border-brand-600 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {formError && (
                  <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-base font-bold text-rose-800">
                    {formError}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Bottom Confirm Action */}
            <div className="shrink-0 border-t border-slate-200 bg-white p-4 sm:px-5">
              <button
                type="button"
                disabled={mode === 'someone_else' && !serviceable}
                onClick={handleConfirm}
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-6 text-lg font-extrabold text-white shadow-md transition hover:bg-brand-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>{mode === 'primary' ? t('saveMyAddressBtn') : t('confirmLocationBtn')}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
