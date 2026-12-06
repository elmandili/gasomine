import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import type { AuthUser, Station } from '../lib/types';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  error: Error | null;
  login: (values: { login: string; password: string; remember: boolean }) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (user: AuthUser) => void;
  retry: () => void;
}
const AuthContext = createContext<AuthContextValue | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const query = useQuery<AuthUser | null, Error>({
    queryKey: ['auth'],
    queryFn: async () => {
      try {
        return await api<AuthUser>('/auth/me');
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
  const login = async (values: { login: string; password: string; remember: boolean }) => {
    const user = await api<AuthUser>('/auth/login', { method: 'POST', body: values });
    await client.cancelQueries();
    client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
    client.setQueryData(['auth'], user);
  };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    await client.cancelQueries();
    client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
    client.setQueryData(['auth'], null);
  };
  return (
    <AuthContext
      value={{
        user: query.data ?? null,
        isLoading: query.isPending,
        error: query.error,
        login,
        logout,
        updateUser: (user) => client.setQueryData(['auth'], user),
        retry: () => {
          void query.refetch();
        },
      }}
    >
      {children}
    </AuthContext>
  );
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is required.');
  return context;
}
const StationContext = createContext<Station | undefined>(undefined);
export const StationProvider = StationContext.Provider;
export function useStation() {
  return useContext(StationContext);
}
export function useFormat() {
  const station = useStation();
  const currency = station?.currency || 'MAD';
  const timezone = station?.timezone || 'Africa/Casablanca';
  return {
    currency,
    money: (minor: number | null | undefined, digits = 2) =>
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format((minor ?? 0) / 100),
    liters: (ml: number | null | undefined, digits = 1) =>
      `${new Intl.NumberFormat('en', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format((ml ?? 0) / 1000)} L`,
    price: (price: number) =>
      `${new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(price / 10000)} ${currency}/L`,
    date: (
      value: string | null | undefined,
      options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
    ) =>
      value
        ? new Intl.DateTimeFormat('en', { timeZone: timezone, ...options }).format(new Date(value))
        : '—',
    dateTime: (value: string | null | undefined) =>
      value
        ? new Intl.DateTimeFormat('en', {
            timeZone: timezone,
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(value))
        : '—',
    time: (value: string | null | undefined) =>
      value
        ? new Intl.DateTimeFormat('en', {
            timeZone: timezone,
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(value))
        : '—',
  };
}
