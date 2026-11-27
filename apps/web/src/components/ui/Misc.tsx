import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { t } from '@/i18n';
import { cn, colorFor, initials } from '@/lib/utils';

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-5 animate-spin text-accent-600', className)} />;
}

export function PageLoader() {
  return (
    <div className="flex h-64 items-center justify-center gap-2 text-sm text-zinc-500">
      <Spinner /> {t('Wird geladen …')}
    </div>
  );
}

export function Card({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <div className={cn('rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900', padded && 'p-5', className)}>
      {children}
    </div>
  );
}

export function CardTitle({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-4 flex items-center justify-between gap-3', className)}>
      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{children}</h2>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back, icon }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { to: string; label: string }; icon?: ReactNode }) {
  return (
    <div className="mb-6">
      {back && (
        <Link to={back.to} className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-accent-600">
          <ChevronLeft className="size-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          {icon && <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-50 text-accent-600 dark:bg-accent-900/40 dark:text-accent-300">{icon}</div>}
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">{title}</h1>
            {subtitle && <div className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export type Tone = 'gray' | 'green' | 'yellow' | 'red' | 'blue' | 'accent' | 'purple';

const tones: Record<Tone, string> = {
  gray: 'bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900',
  yellow: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900',
  red: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/60 dark:text-red-300 dark:ring-red-900',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-900',
  accent: 'bg-accent-50 text-accent-700 ring-accent-200 dark:bg-accent-900/40 dark:text-accent-200 dark:ring-accent-800',
  purple: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:ring-violet-900',
};

export function Badge({ children, tone = 'gray', className, dot }: { children: ReactNode; tone?: Tone; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">{icon ?? <Inbox className="size-6" />}</div>
      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-zinc-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Avatar({ name, size = 32, color }: { name: string; size?: number; color?: string }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none"
      style={{ width: size, height: size, fontSize: size * 0.38, background: color ?? colorFor(name) }}
      title={name}
    >
      {initials(name)}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-zinc-300 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800">{children}</kbd>;
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-zinc-200 px-4 py-2.5 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
      <span>
        {from}–{to} {t('von')} {total}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="rounded-md p-1 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label={t('Zurück')}
        >
          <ChevronLeft className="size-4" />
        </button>
        <span className="px-2 tabular-nums">{t('Seite {page} von {pages}', { page, pages })}</span>
        <button
          type="button"
          className="rounded-md p-1 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label={t('Weiter')}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Label/value list for detail pages. */
export function DescriptionList({ items, cols = 2 }: { items: Array<{ label: ReactNode; value: ReactNode; hidden?: boolean; wide?: boolean }>; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-2 lg:grid-cols-3')}>
      {items
        .filter((i) => !i.hidden)
        .map((item, i) => (
          <div key={i} className={cn('min-w-0', item.wide && 'sm:col-span-full')}>
            <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{item.label}</dt>
            <dd className="mt-1 text-sm break-words text-zinc-900 dark:text-zinc-100">{item.value === null || item.value === undefined || item.value === '' ? <span className="text-zinc-400">–</span> : item.value}</dd>
          </div>
        ))}
    </dl>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: ReactNode; count?: number; hidden?: boolean }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800" role="tablist">
      {tabs
        .filter((tab) => !tab.hidden)
        .map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={value === tab.id}
            onClick={() => onChange(tab.id)}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              value === tab.id ? 'border-accent-600 text-accent-700 dark:text-accent-300' : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200',
            )}
          >
            {tab.label}
            {tab.count !== undefined && <span className="rounded-full bg-zinc-100 px-1.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{tab.count}</span>}
          </button>
        ))}
    </div>
  );
}

export function StatTile({ label, value, hint, tone, to }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: 'warning' | 'danger'; to?: string }) {
  const body = (
    <div
      className={cn(
        'h-full rounded-xl border bg-white p-4 shadow-sm transition-colors dark:bg-zinc-900',
        tone === 'warning' ? 'border-amber-200 dark:border-amber-900/60' : tone === 'danger' ? 'border-red-200 dark:border-red-900/60' : 'border-zinc-200 dark:border-zinc-800',
        to && 'hover:border-accent-300 dark:hover:border-accent-700',
      )}
    >
      <div className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{label}</div>
      <div className="mt-1.5 flex items-center gap-1.5 text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
        {tone && <AlertTriangle className={cn('size-5 shrink-0', tone === 'warning' ? 'text-amber-500' : 'text-red-500')} aria-label={tone === 'warning' ? 'Warnung' : 'Kritisch'} />}
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
  return to ? (
    <Link to={to} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}
