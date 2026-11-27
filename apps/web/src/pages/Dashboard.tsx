import { useQuery } from '@tanstack/react-query';
import { Building2, CalendarClock, FileSpreadsheet, KeyRound, MonitorSmartphone, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { RankedBars } from '@/components/charts';
import { ButtonLink } from '@/components/ui/Button';
import { Badge, Card, CardTitle, EmptyState, PageLoader, StatTile } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber, fmtPercent, fmtRelative } from '@/lib/format';
import { actionLabel, LICENSE_STATUS } from '@/lib/labels';

interface Widget {
  id: string;
  module: string;
  title: string;
  type: 'stats' | 'list' | 'bars';
  data: unknown;
}

interface StatItem {
  label: string;
  value: number;
  link?: string;
  tone?: 'warning' | 'danger';
  format?: 'currency' | 'percent';
  currency?: string;
  hint?: string;
}

interface ListItem {
  title: string;
  subtitle?: string;
  date?: string;
  daysLeft?: number | null;
  status?: string;
  link: string;
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 11 ? t('Guten Morgen') : h < 18 ? t('Guten Tag') : t('Guten Abend');
}

function StatsWidget({ w }: { w: Widget }) {
  const items = w.data as StatItem[];
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-zinc-500">{t(w.title)}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {items.map((s) => (
          <StatTile
            key={s.label}
            label={t(s.label)}
            to={s.link}
            tone={s.tone}
            hint={s.hint}
            value={s.format === 'currency' ? fmtMoney(s.value, s.currency) : s.format === 'percent' ? fmtPercent(s.value) : fmtNumber(s.value)}
          />
        ))}
      </div>
    </section>
  );
}

function ListWidget({ w }: { w: Widget }) {
  if (w.id === 'core.activity') {
    const rows = w.data as Array<{ id: number; action: string; summary: string | null; user_name: string | null; created_at: string }>;
    return (
      <Card>
        <CardTitle actions={<Link to="/admin/audit" className="text-xs font-medium text-accent-600 hover:underline">{t('Alle anzeigen')}</Link>}>{t(w.title)}</CardTitle>
        {rows.length === 0 ? (
          <p className="text-sm text-zinc-500">{t('Noch keine Aktivitäten.')}</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">{actionLabel(r.action)}</div>
                  <div className="truncate text-xs text-zinc-500">{[r.summary, r.user_name].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="shrink-0 text-xs text-zinc-400">{fmtRelative(r.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    );
  }
  const items = w.data as ListItem[];
  const isLicense = w.module === 'licenses';
  return (
    <Card>
      <CardTitle
        actions={
          <Link to={isLicense ? '/licenses?status=valid&sort=expiresAt' : '/spreadsheets'} className="text-xs font-medium text-accent-600 hover:underline">
            {t('Alle anzeigen')}
          </Link>
        }
      >
        {t(w.title)}
      </CardTitle>
      {items.length === 0 ? (
        <p className="text-sm text-zinc-500">{isLicense ? t('In den nächsten Monaten laufen keine Lizenzen ab.') : t('Noch keine Einträge.')}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {items.map((it) => (
            <li key={it.link}>
              <Link to={it.link} className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                <div className="flex min-w-0 items-center gap-2.5">
                  {isLicense ? <CalendarClock className="size-4 shrink-0 text-zinc-400" /> : <FileSpreadsheet className="size-4 shrink-0 text-emerald-600" />}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-200">{it.title}</div>
                    {it.subtitle && <div className="truncate text-xs text-zinc-500">{it.subtitle}</div>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isLicense ? (
                    <>
                      <span className="text-xs text-zinc-500">{fmtDate(it.date)}</span>
                      <Badge tone={LICENSE_STATUS[it.status ?? 'active']?.tone ?? 'gray'}>
                        {it.daysLeft === 0 ? t('heute') : it.daysLeft === 1 ? t('morgen') : t('in {n} Tagen', { n: it.daysLeft ?? 0 })}
                      </Badge>
                    </>
                  ) : (
                    <span className="text-xs text-zinc-400">{fmtRelative(it.date)}</span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function BarsWidget({ w }: { w: Widget }) {
  const data = w.data as { currency?: string; items: Array<{ label: string; value: number }> };
  return (
    <Card>
      <RankedBars title={t(w.title)} items={data.items} format={(v) => fmtMoney(v, data.currency)} labelHeader={t('Hersteller')} valueHeader={t('Kosten pro Jahr')} />
    </Card>
  );
}

export function DashboardPage() {
  const { user, can, canAny, hasModule } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<{ widgets: Widget[] }>('/api/dashboard'), refetchInterval: 120_000 });
  const widgets = data?.widgets ?? [];
  const stats = widgets.filter((w) => w.type === 'stats');
  const others = widgets.filter((w) => w.type !== 'stats');
  const actions = [
    hasModule('licenses') && can('licenses.manage') && { to: '/licenses/new', label: t('Neue Lizenz'), icon: KeyRound },
    hasModule('spreadsheets') && can('spreadsheets.create') && { to: '/spreadsheets?new=1', label: t('Neue Tabelle'), icon: FileSpreadsheet },
    hasModule('assets') && can('assets.manage') && { to: '/assets?new=1', label: t('Neues Gerät'), icon: MonitorSmartphone },
    hasModule('contacts') && can('contacts.manage') && { to: '/contacts/organizations?new=1', label: t('Neue Organisation'), icon: Building2 },
  ].filter(Boolean) as Array<{ to: string; label: string; icon: typeof KeyRound }>;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {greeting()}, {user?.name.split(' ')[0]}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((a) => (
              <ButtonLink key={a.to} to={a.to} size="sm" icon={<Plus className="size-4" />}>
                {a.label}
              </ButtonLink>
            ))}
          </div>
        )}
      </div>

      {isLoading && <PageLoader />}
      {!isLoading && widgets.length === 0 && (
        <Card>
          <EmptyState
            title={t('Willkommen')}
            description={canAny('admin.settings') ? t('Aktivieren Sie Module in den Einstellungen, um loszulegen.') : t('Für Ihr Konto sind noch keine Module freigegeben.')}
          />
        </Card>
      )}
      {stats.map((w) => (
        <StatsWidget key={w.id} w={w} />
      ))}
      {others.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          {others.map((w) => (w.type === 'bars' ? <BarsWidget key={w.id} w={w} /> : <ListWidget key={w.id} w={w} />))}
        </div>
      )}
    </div>
  );
}
