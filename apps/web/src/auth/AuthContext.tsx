import { hasPermission } from '@lewnet/shared/permissions';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { storedLocale, useI18n } from '@/i18n';
import { api, ApiError, setAuthHandlers } from '@/lib/api';

export interface RoleRef {
  id: number;
  key: string;
  name: string;
}

export interface CurrentUser {
  id: number;
  email: string;
  name: string;
  status: string;
  locale: 'de' | 'en';
  theme: 'system' | 'light' | 'dark';
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roles: RoleRef[];
  preferences: Record<string, unknown>;
}

export interface SystemInfo {
  version: string;
  siteName: string;
  companyName: string;
  defaultLocale: 'de' | 'en';
  accentColor: string;
  loginMessage: string;
  registration: 'disabled' | 'open';
  passwordMinLength: number;
  needsSetup: boolean;
  mailConfigured: boolean;
  modules: Array<{ id: string; name: string; icon?: string; description: string }>;
}

interface AuthValue {
  user: CurrentUser | null;
  permissions: string[];
  loading: boolean;
  system: SystemInfo | undefined;
  can: (permission: string) => boolean;
  canAny: (...permissions: string[]) => boolean;
  hasModule: (id: string) => boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function applyTheme(theme: string | undefined) {
  const dark = theme === 'dark' || ((!theme || theme === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { setLocale } = useI18n();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const res = await api.get<{ user: CurrentUser | null; permissions: string[] }>('/api/auth/session');
        return res.user ? { user: res.user, permissions: res.permissions } : null;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
  const system = useQuery({ queryKey: ['system', !!me.data], queryFn: () => api.get<SystemInfo>('/api/system/info'), staleTime: 60_000 });

  useEffect(() => {
    setAuthHandlers({
      unauthorized: () => qc.setQueryData(['me'], null),
      passwordChange: () => void qc.invalidateQueries({ queryKey: ['me'] }),
    });
  }, [qc]);

  const user = me.data?.user ?? null;
  useEffect(() => {
    applyTheme(user?.theme ?? localStorage.getItem('lewnet.theme') ?? 'system');
  }, [user?.theme]);

  const defaultLocale = system.data?.defaultLocale;
  useEffect(() => {
    if (user?.locale) setLocale(user.locale);
    else if (!storedLocale() && (defaultLocale === 'de' || defaultLocale === 'en')) setLocale(defaultLocale, false);
  }, [user?.locale, defaultLocale, setLocale]);

  useEffect(() => {
    const color = system.data?.accentColor;
    if (color) document.documentElement.style.setProperty('--accent', color);
    if (system.data?.siteName) document.title = system.data.siteName;
  }, [system.data?.accentColor, system.data?.siteName]);

  const value = useMemo<AuthValue>(() => {
    const permissions = me.data?.permissions ?? [];
    const modules = new Set(system.data?.modules.map((m) => m.id) ?? []);
    return {
      user,
      permissions,
      loading: me.isLoading,
      system: system.data,
      can: (p) => hasPermission(permissions, p),
      canAny: (...ps) => ps.some((p) => hasPermission(permissions, p)),
      hasModule: (id) => modules.has(id),
      refresh: async () => {
        await qc.invalidateQueries({ queryKey: ['me'] });
        await qc.invalidateQueries({ queryKey: ['system'] });
      },
      logout: async () => {
        await api.post('/api/auth/logout').catch(() => undefined);
        // keep the 'me' query (its observer drives the redirect), drop everything else of this session
        qc.setQueryData(['me'], null);
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      },
    };
  }, [me.data, me.isLoading, system.data, user, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
