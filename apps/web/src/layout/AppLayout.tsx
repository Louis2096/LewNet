import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  ChevronDown,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  Monitor,
  MonitorSmartphone,
  Moon,
  Package,
  Plug,
  ScrollText,
  Search,
  Settings,
  Sheet,
  ShieldCheck,
  Sun,
  UserCog,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { applyTheme, useAuth } from '@/auth/AuthContext';
import { Menu } from '@/components/ui/Menu';
import { Avatar, Kbd } from '@/components/ui/Misc';
import { t, useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm?: string;
  anyPerm?: string[];
  module?: string;
  end?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  { label: 'Übersicht', items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true }] },
  {
    label: 'Lizenzen',
    items: [
      { to: '/licenses', label: 'Lizenzen', icon: KeyRound, perm: 'licenses.view', module: 'licenses', end: true },
      { to: '/licenses/products', label: 'Produkte', icon: Package, perm: 'licenses.view', module: 'licenses' },
      { to: '/licenses/integration', label: 'Integration & API', icon: Plug, perm: 'licenses.view', module: 'licenses' },
    ],
  },
  {
    label: 'Verwaltung',
    items: [
      { to: '/contacts/organizations', label: 'Organisationen', icon: Building2, perm: 'contacts.view', module: 'contacts' },
      { to: '/contacts/persons', label: 'Ansprechpartner', icon: Users, perm: 'contacts.view', module: 'contacts' },
      { to: '/assets', label: 'Inventar', icon: MonitorSmartphone, perm: 'assets.view', module: 'assets' },
    ],
  },
  {
    label: 'Tabellen',
    items: [{ to: '/spreadsheets', label: 'Arbeitsmappen', icon: Sheet, anyPerm: ['spreadsheets.view', 'spreadsheets.create'], module: 'spreadsheets' }],
  },
  {
    label: 'Administration',
    items: [
      { to: '/admin/users', label: 'Benutzer', icon: UserCog, perm: 'admin.users' },
      { to: '/admin/roles', label: 'Rollen', icon: ShieldCheck, perm: 'admin.roles' },
      { to: '/admin/settings', label: 'Einstellungen', icon: Settings, perm: 'admin.settings' },
      { to: '/admin/audit', label: 'Protokoll', icon: ScrollText, perm: 'admin.audit' },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can, canAny, hasModule, system } = useAuth();
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => (!i.module || hasModule(i.module)) && (!i.perm || can(i.perm)) && (!i.anyPerm || canAny(...i.anyPerm))),
  })).filter((g) => g.items.length);
  return (
    <div className="flex h-full flex-col">
      <Link to="/" onClick={onNavigate} className="flex h-14 shrink-0 items-center gap-2.5 px-5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-accent-600 text-sm font-bold text-white shadow-sm">{(system?.siteName ?? 'L').slice(0, 1)}</span>
        <span className="truncate text-base font-semibold text-zinc-900 dark:text-zinc-50">{system?.siteName ?? 'LewNet'}</span>
      </Link>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pt-2 pb-6">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="mb-1 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">{t(g.label)}</div>
            <ul className="space-y-0.5">
              {g.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
                        isActive ? 'bg-accent-50 text-accent-700 dark:bg-accent-900/40 dark:text-accent-200' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
                      )
                    }
                  >
                    <item.icon className="size-4 shrink-0" />
                    {t(item.label)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-zinc-200 px-5 py-3 text-xs text-zinc-400 dark:border-zinc-800">
        {system?.companyName ? `${system.companyName} · ` : ''}LewNet {system?.version}
      </div>
    </div>
  );
}

function GlobalSearch() {
  const navigate = useNavigate();
  const ref = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <form
      className="relative hidden w-full max-w-md md:block"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-zinc-400" />
      <input
        ref={ref}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t('Suchen nach Lizenzen, Kontakten, Geräten …')}
        className="h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 pr-12 pl-8 text-sm placeholder:text-zinc-400 focus:border-accent-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:focus:bg-zinc-900"
      />
      <span className="absolute top-1.5 right-2">
        <Kbd>Strg K</Kbd>
      </span>
    </form>
  );
}

function NotificationBell() {
  const { data } = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api.get<{ unreadCount: number }>('/api/notifications/unread-count'),
    refetchInterval: 60_000,
  });
  const n = data?.unreadCount ?? 0;
  return (
    <Link to="/notifications" className="relative rounded-md p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100" aria-label={t('Benachrichtigungen')}>
      <Bell className="size-5" />
      {n > 0 && <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const setTheme = async (theme: 'light' | 'dark' | 'system') => {
    localStorage.setItem('lewnet.theme', theme);
    applyTheme(theme);
    await api.patch('/api/profile', { theme }).catch(() => undefined);
  };
  if (!user) return null;
  return (
    <Menu
      trigger={({ onClick }) => (
        <button type="button" onClick={onClick} className="flex items-center gap-2 rounded-md py-1 pr-1.5 pl-1 hover:bg-zinc-100 dark:hover:bg-zinc-800">
          <Avatar name={user.name} size={28} />
          <span className="hidden max-w-36 truncate text-sm font-medium lg:block">{user.name}</span>
          <ChevronDown className="size-4 text-zinc-400" />
        </button>
      )}
      items={[
        { label: <span className="text-xs text-zinc-500">{user.email}</span>, disabled: true },
        { separator: true, label: '' },
        { label: t('Profil'), icon: <UserRound className="size-4" />, onClick: () => navigate('/profile') },
        { separator: true, label: '' },
        { label: t('Hell'), icon: <Sun className="size-4" />, onClick: () => void setTheme('light') },
        { label: t('Dunkel'), icon: <Moon className="size-4" />, onClick: () => void setTheme('dark') },
        { label: t('System'), icon: <Monitor className="size-4" />, onClick: () => void setTheme('system') },
        { separator: true, label: '', hidden: locale === 'de' },
        {
          // English is only partially translated: offered in the profile, quick switch back to German only
          label: 'Deutsch',
          hidden: locale === 'de',
          icon: <span className="text-xs font-semibold">DE</span>,
          onClick: () => {
            void api.patch('/api/profile', { locale: 'de' }).finally(() => setLocale('de'));
          },
        },
        { separator: true, label: '' },
        {
          label: t('Abmelden'),
          icon: <LogOut className="size-4" />,
          onClick: () => {
            void logout().then(() => navigate('/login'));
          },
        },
      ]}
    />
  );
}

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const fullBleed = /^\/spreadsheets\/\d+/.test(location.pathname);
  useEffect(() => setMobileOpen(false), [location.pathname]);
  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 border-r border-zinc-200 bg-white lg:block dark:border-zinc-800 dark:bg-zinc-900">
        <Sidebar />
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-zinc-950/40" onClick={() => setMobileOpen(false)} />
          <aside className="animate-fade-in absolute inset-y-0 left-0 w-64 bg-white shadow-xl dark:bg-zinc-900">
            <button type="button" className="absolute top-3 right-3 rounded p-1 text-zinc-500" onClick={() => setMobileOpen(false)} aria-label={t('Schließen')}>
              <X className="size-5" />
            </button>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-zinc-200 bg-white/80 px-4 backdrop-blur lg:px-6 dark:border-zinc-800 dark:bg-zinc-900/80">
          <button type="button" className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 lg:hidden dark:text-zinc-300" onClick={() => setMobileOpen(true)} aria-label="Menü">
            <MenuIcon className="size-5" />
          </button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1">
            <Link to="/search" className="rounded-md p-2 text-zinc-500 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800" aria-label={t('Suche')}>
              <Search className="size-5" />
            </Link>
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        <main className={cn('min-h-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto')}>
          {fullBleed ? (
            <Outlet />
          ) : (
            <div className="mx-auto max-w-7xl px-4 py-6 lg:px-8">
              <Outlet />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
