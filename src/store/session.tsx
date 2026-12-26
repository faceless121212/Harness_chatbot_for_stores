// Customer sign-in state from GET /api/account/me, refreshed after login/logout.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api.ts';
import type { Customer } from './lib.ts';

type SessionValue = {
  customer: Customer | null;
  loading: boolean;
  refresh: () => Promise<Customer | null>;
  login: (email: string, password: string) => Promise<Customer>;
  register: (email: string, password: string, name: string) => Promise<Customer>;
  logout: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ customer: Customer | null }>('/account/me');
      setCustomer(r.customer);
      return r.customer;
    } catch {
      setCustomer(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ customer: Customer }>('/account/login', { method: 'POST', body: { email, password } });
    setCustomer(r.customer);
    return r.customer;
  }, []);
  const register = useCallback(async (email: string, password: string, name: string) => {
    const r = await api<{ customer: Customer }>('/account/register', { method: 'POST', body: { email, password, name } });
    setCustomer(r.customer);
    return r.customer;
  }, []);
  const logout = useCallback(async () => {
    await api('/account/logout', { method: 'POST', body: {} });
    setCustomer(null);
  }, []);

  return (
    <SessionContext.Provider value={{ customer, loading, refresh, login, register, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}
