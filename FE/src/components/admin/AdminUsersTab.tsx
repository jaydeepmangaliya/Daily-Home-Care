import { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCircle2, KeyRound, Pencil, Plus, Search, Shield, Trash2, Unlock, X } from 'lucide-react';
import { api } from '../../api';
import { formatDateTime, formatPhone, statusBadgeClass } from '../../utils';

const ALL_ROLES = ['PATIENT', 'CARER', 'ADMIN'] as const;

interface Props {
  onSuccess: (msg: string) => void;
  onError: (err: string) => void;
  onChanged: () => void;
}

export function AdminUsersTab({ onSuccess, onError, onChanged }: Props) {
  const [users, setUsers] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    phone: '', fullName: '', email: '', password: '', roles: ['PATIENT'] as string[],
  });

  const [editing, setEditing] = useState<any>(null);
  const [editForm, setEditForm] = useState({
    fullName: '', email: '', status: 'active' as 'active' | 'blocked', roles: [] as string[], password: '', note: '',
  });

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/users', { query: { q: q.trim() || undefined, role: role || undefined, status: status || undefined } });
      setUsers(r.data ?? []);
    } catch (e: any) {
      onError(e.message);
    }
  }, [q, role, status, onError]);

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  function openEdit(u: any) {
    setEditing(u);
    setEditForm({
      fullName: u.fullName || '',
      email: u.email || '',
      status: u.status === 'blocked' ? 'blocked' : 'active',
      roles: [...(u.roles || [])],
      password: '',
      note: '',
    });
  }

  function selectIsolatedRole(r: string, setList: (next: string[]) => void) {
    setList([r]);
  }

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (createForm.roles.length === 0) return onError('Select at least one role.');
    setBusy(true);
    onError('');
    try {
      await api('/admin/users', {
        method: 'POST',
        body: {
          phone: createForm.phone,
          fullName: createForm.fullName,
          email: createForm.email.trim() || undefined,
          password: createForm.password.trim() || undefined,
          roles: createForm.roles,
        },
      });
      setCreating(false);
      setCreateForm({ phone: '', fullName: '', email: '', password: '', roles: ['PATIENT'] });
      onSuccess('User created successfully.');
      await load();
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (editForm.roles.length === 0) return onError('User must have at least one role.');
    setBusy(true);
    onError('');
    try {
      await api(`/admin/users/${editing.id}`, {
        method: 'PATCH',
        body: {
          fullName: editForm.fullName.trim() || undefined,
          email: editForm.email.trim() || null,
          status: editForm.status,
          roles: editForm.roles,
          password: editForm.password.trim() || undefined,
          note: editForm.note.trim() || undefined,
        },
      });
      setEditing(null);
      onSuccess(`Updated user ${editForm.fullName || editing.phone}.`);
      await load();
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function quickBlockToggle(u: any) {
    const nextStatus = u.status === 'blocked' ? 'active' : 'blocked';
    setBusy(true);
    onError('');
    try {
      await api(`/admin/users/${u.id}`, {
        method: 'PATCH',
        body: { status: nextStatus, note: nextStatus === 'blocked' ? 'Blocked by admin' : 'Unblocked by admin' },
      });
      onSuccess(`User ${u.fullName || u.phone} is now ${nextStatus}.`);
      await load();
      onChanged();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function unlockOtp(u: any) {
    setBusy(true);
    onError('');
    try {
      await api(`/admin/users/${u.id}/unlock-otp`, { method: 'POST' });
      onSuccess(`Cleared OTP lockout for ${u.phone}.`);
      await load();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteUser(u: any) {
    const label = u.fullName ? `${u.fullName} (${formatPhone(u.phone)})` : formatPhone(u.phone);
    if (!window.confirm(`Permanently delete ${label}? This removes their profile, KYC docs, and account data and cannot be undone.`)) {
      return;
    }
    setBusy(true);
    onError('');
    try {
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
      onSuccess(`Deleted user ${label}.`);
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
        <div className="relative min-w-0 w-full flex-1 sm:min-w-64 sm:w-auto">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, phone, or email…"
            className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm font-medium focus:border-brand-600 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-xs font-extrabold text-white shadow-2xs hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" /> Create User / Admin
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {[['', 'All roles'], ['PATIENT', 'Patients'], ['CARER', 'Caregivers'], ['ADMIN', 'Admins']].map(([v, label]) => (
          <button
            key={label}
            onClick={() => setRole(v)}
            className={`rounded-full border px-3 py-1 text-xs font-bold transition ${role === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-600'}`}
          >
            {label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-slate-200" />
        {[['', 'Any status'], ['active', 'Active'], ['blocked', 'Blocked']].map(([v, label]) => (
          <button
            key={label}
            onClick={() => setStatus(v)}
            className={`rounded-full border px-3 py-1 text-xs font-bold transition ${status === v ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3">Roles</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Activity</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3">
                  <b className="text-slate-900">{u.fullName || 'Unnamed'}</b>
                  <div className="text-xs text-slate-400">Joined {formatDateTime(u.createdAt)}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="tnum font-semibold text-slate-800">{formatPhone(u.phone)}</div>
                  {u.email && <div className="text-xs text-slate-500">{u.email}</div>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {u.roles.length ? u.roles.map((r: string) => (
                      <span key={r} className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold ${
                        r === 'ADMIN' ? 'bg-purple-100 text-purple-800' : r === 'CARER' ? 'bg-brand-50 text-brand-800' : 'bg-slate-100 text-slate-700'
                      }`}>{r}</span>
                    )) : <span className="text-xs text-slate-400">No role</span>}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                    u.status === 'blocked' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}>
                    {u.status.toUpperCase()}
                  </span>
                  {u.carerStatus && (
                    <div className="mt-1">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(u.carerStatus)}`}>
                        Carer: {u.carerStatus}
                      </span>
                    </div>
                  )}
                </td>
                <td className="tnum px-4 py-3 text-xs font-semibold text-slate-600">
                  {u.bookingsCount} booking{u.bookingsCount === 1 ? '' : 's'}
                  {u.otpLockedUntil && <div className="mt-0.5 font-bold text-rose-600">OTP Locked</div>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => openEdit(u)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600 hover:text-brand-700">
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => quickBlockToggle(u)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-bold ${
                        u.status === 'blocked'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                      }`}
                    >
                      {u.status === 'blocked' ? <><CheckCircle2 className="h-3.5 w-3.5" /> Unblock</> : <><Ban className="h-3.5 w-3.5" /> Block</>}
                    </button>
                    {u.otpLockedUntil && (
                      <button type="button" disabled={busy} onClick={() => unlockOtp(u)} className="inline-flex items-center gap-1 rounded-xl bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">
                        <Unlock className="h-3.5 w-3.5" /> Unlock OTP
                      </button>
                    )}
                    {!(u.roles || []).includes('ADMIN') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => deleteUser(u)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {users.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No matching users.</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Create User Modal */}
      {creating && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setCreating(false)}>
          <form onSubmit={submitCreate} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3.5 rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Create User / Admin</h3>
              <button type="button" onClick={() => setCreating(false)} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Full name *</label>
              <input required value={createForm.fullName} onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })} placeholder="e.g. Suresh Mehta" className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Indian mobile number *</label>
              <input required value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} placeholder="9876543210" className="tnum mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-bold text-slate-600">Email (optional)</label>
                <input type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} placeholder="ops@dailyhomecare.in" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Password (min 8)</label>
                <input type="password" minLength={8} value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} placeholder="Optional" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-600">Account role * (strictly 1 isolated role)</label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ROLES.map((r) => (
                  <button key={r} type="button" onClick={() => selectIsolatedRole(r, (roles) => setCreateForm({ ...createForm, roles }))}
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${createForm.roles.includes(r) ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-700'}`}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <button disabled={busy} type="submit" className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? 'Creating…' : 'Create account'}
            </button>
          </form>
        </div>
      )}

      {/* Edit User Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setEditing(null)}>
          <form onSubmit={submitEdit} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3.5 rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Edit User</h3>
                <p className="tnum text-xs text-slate-500">{formatPhone(editing.phone)}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500"><X className="h-4 w-4" /></button>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Full name</label>
              <input value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Email</label>
              <input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} placeholder="Leave empty to clear" className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 flex items-center gap-1 text-xs font-bold text-slate-600"><Shield className="h-3.5 w-3.5 text-brand-600" /> Account role (strictly 1 isolated role)</label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ROLES.map((r) => (
                  <button key={r} type="button" onClick={() => selectIsolatedRole(r, (roles) => setEditForm({ ...editForm, roles }))}
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${editForm.roles.includes(r) ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-700'}`}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-bold text-slate-600">Account status</label>
                <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as any })} className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
                  <option value="active">Active</option>
                  <option value="blocked">Blocked</option>
                </select>
              </div>
              <div>
                <label className="inline-flex items-center gap-1 text-xs font-bold text-slate-600"><KeyRound className="h-3 w-3" /> Reset password</label>
                <input type="password" minLength={8} value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} placeholder="Leave blank" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Audit note (optional)</label>
              <input value={editForm.note} onChange={(e) => setEditForm({ ...editForm, note: e.target.value })} placeholder="Reason for update" className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <button disabled={busy} type="submit" className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? 'Saving…' : 'Save user changes'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
