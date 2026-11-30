const BASE = (import.meta.env.VITE_API_URL || '') + '/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

// Demo storage. The mobile app will keep tokens in the Keychain/Keystore instead of localStorage.
const store = {
  get access() { return localStorage.getItem('access'); },
  get refresh() { return localStorage.getItem('refresh'); },
  set(a: string, r: string) { localStorage.setItem('access', a); localStorage.setItem('refresh', r); },
  clear() { localStorage.removeItem('access'); localStorage.removeItem('refresh'); },
};
export const tokens = store;

let refreshing: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  if (!store.refresh) return false;
  refreshing ??= (async () => {
    const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: store.refresh }) });
    if (!res.ok) { store.clear(); return false; }
    const { data } = await res.json();
    store.set(data.accessToken, data.refreshToken);
    return true;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function refreshAccessToken(): Promise<boolean> {
  return tryRefresh();
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, any>; auth?: boolean } = {}): Promise<T> {
  const qs = opts.query
    ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, String(v)])).toString()
    : '';
  const run = () => fetch(`${BASE}${path}${qs}`, {
    method: opts.method ?? 'GET',
    headers: { 'content-type': 'application/json', ...(opts.auth !== false && store.access ? { Authorization: `Bearer ${store.access}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let res = await run();
  if (res.status === 401 && opts.auth !== false && (await tryRefresh())) res = await run();
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'Request failed');
  return json as T;
}

/** Multipart upload helper (does not set Content-Type so the browser writes the boundary). */
export async function apiUpload<T = any>(path: string, formData: FormData): Promise<T> {
  const run = () => fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: store.access ? { Authorization: `Bearer ${store.access}` } : {},
    body: formData,
  });
  let res = await run();
  if (res.status === 401 && (await tryRefresh())) res = await run();
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'Upload failed');
  return json as T;
}

/** Fetch a private document with Bearer auth and return a Blob URL for safe inline rendering. */
export async function fetchAuthenticatedBlob(path: string): Promise<{ url: string; mimeType: string; revoke: () => void }> {
  const run = () => fetch(`${BASE}${path}`, {
    headers: store.access ? { Authorization: `Bearer ${store.access}` } : {},
  });
  let res = await run();
  if (res.status === 401 && (await tryRefresh())) res = await run();
  if (!res.ok) throw new ApiError(res.status, 'FILE_ERROR', 'Could not load document file');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return {
    url,
    mimeType: blob.type || res.headers.get('content-type') || 'application/octet-stream',
    revoke: () => URL.revokeObjectURL(url),
  };
}

/** Fetch a private document with Bearer auth and open it safely in a new tab via Blob URL. */
export async function openAuthenticatedFile(path: string): Promise<void> {
  const { url, revoke } = await fetchAuthenticatedBlob(path);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(revoke, 60_000);
}
