import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, tokens } from './api';

export interface User { id: string; phone: string; fullName: string | null; roles: string[]; language: string }
interface AuthCtx { user: User | null; loading: boolean; refreshUser: () => Promise<User | null>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    if (!tokens.access) { setUser(null); return null; }
    try { const { data } = await api<{ data: User }>('/me'); setUser(data); return data; }
    catch { setUser(null); return null; }
  }, []);

  useEffect(() => { refreshUser().finally(() => setLoading(false)); }, [refreshUser]);

  const logout = async () => {
    const r = tokens.refresh;
    if (r) await api('/auth/logout', { method: 'POST', body: { refreshToken: r }, auth: false }).catch(() => {});
    tokens.clear(); setUser(null);
  };
  return <Ctx.Provider value={{ user, loading, refreshUser, logout }}>{children}</Ctx.Provider>;
}
export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
};
