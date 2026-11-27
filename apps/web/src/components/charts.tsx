/**
 * Small, dependency-free charts following the data-viz guidelines:
 * one validated series hue, thin marks (<= 24px) with a 4px rounded data end,
 * hairline grid, selective direct labels, hover/focus tooltips and a table view.
 */
import { BarChart3, Table2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';

export interface ChartItem {
  label: string;
  value: number;
}

function ChartFrame({ title, children, table, actions }: { title: ReactNode; children: ReactNode; table: ReactNode; actions?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="viz-root m-0">
      <div className="mb-3 flex items-center justify-between gap-2">
        <figcaption className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{title}</figcaption>
        <div className="flex items-center gap-1">
          {actions}
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-pressed={asTable}
          >
            {asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
            {asTable ? t('Diagramm') : t('Tabelle')}
          </button>
        </div>
      </div>
      {asTable ? table : children}
    </figure>
  );
}

function DataTableView({ items, format, labelHeader, valueHeader }: { items: ChartItem[]; format: (v: number) => string; labelHeader: string; valueHeader: string }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
          <th className="py-1.5 font-medium">{labelHeader}</th>
          <th className="py-1.5 text-right font-medium">{valueHeader}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.label} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800/60">
            <td className="py-1.5 text-zinc-700 dark:text-zinc-300">{it.label}</td>
            <td className="py-1.5 text-right text-zinc-900 tabular-nums dark:text-zinc-100">{format(it.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Tooltip({ label, value }: { label: string; value: string }) {
  return (
    <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md dark:border-zinc-700 dark:bg-zinc-900">
      <div className="font-semibold text-zinc-900 dark:text-zinc-50">{value}</div>
      <div className="text-zinc-500">{label}</div>
    </div>
  );
}

/** Ranked horizontal bars (largest first) for comparing magnitudes across categories. */
export function RankedBars({ title, items, format, labelHeader = t('Kategorie'), valueHeader = t('Wert') }: { title: ReactNode; items: ChartItem[]; format: (v: number) => string; labelHeader?: string; valueHeader?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const max = Math.max(...sorted.map((i) => i.value), 0) || 1;
  return (
    <ChartFrame title={title} table={<DataTableView items={sorted} format={format} labelHeader={labelHeader} valueHeader={valueHeader} />}>
      <ul className="space-y-2.5" role="list">
        {sorted.map((it, i) => {
          const pct = Math.max(0.5, (it.value / max) * 100);
          return (
            <li key={it.label} className="grid grid-cols-[minmax(6rem,10rem)_1fr] items-center gap-3 text-sm">
              <span className="truncate text-zinc-600 dark:text-zinc-400" title={it.label}>
                {it.label}
              </span>
              {/* track reserves room on the right so the value label always fits after the bar end */}
              <div className="relative h-4 pr-24">
                <div className="relative h-full">
                  <div
                    className="absolute inset-y-0 left-0 outline-none"
                    style={{ width: `${pct}%`, minWidth: 3 }}
                    tabIndex={0}
                    role="img"
                    aria-label={`${it.label}: ${format(it.value)}`}
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                  >
                    {/* generous hit area around the thin bar */}
                    <span className="absolute -inset-y-1.5 inset-x-0" aria-hidden />
                    <span className={cn('absolute inset-0 rounded-r-[4px] transition-[filter]', hover === i && 'brightness-110')} style={{ background: 'var(--series-1)' }} />
                    {hover === i && <Tooltip label={it.label} value={format(it.value)} />}
                  </div>
                  <span className="absolute top-1/2 -translate-y-1/2 text-xs font-medium whitespace-nowrap text-zinc-700 tabular-nums dark:text-zinc-300" style={{ left: `calc(${pct}% + 6px)` }}>
                    {format(it.value)}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </ChartFrame>
  );
}

/** Vertical columns for a short time series (e.g. per month). Only the maximum is labeled directly. */
export function Columns({ title, items, format, labelHeader = t('Zeitraum'), valueHeader = t('Anzahl'), height = 140 }: { title: ReactNode; items: ChartItem[]; format: (v: number) => string; labelHeader?: string; valueHeader?: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const rawMax = Math.max(...items.map((i) => i.value), 0);
  const niceMax = rawMax <= 4 ? Math.max(1, rawMax) : Math.ceil(rawMax / 2) * 2;
  const maxIndex = items.findIndex((i) => i.value === rawMax && rawMax > 0);
  const ticks = [0, niceMax / 2, niceMax].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <ChartFrame title={title} table={<DataTableView items={items} format={format} labelHeader={labelHeader} valueHeader={valueHeader} />}>
      <div className="flex gap-2">
        <div className="relative w-6 shrink-0 text-right text-[10px] text-zinc-400 tabular-nums" style={{ height }}>
          {ticks.map((v) => (
            <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: height - (v / niceMax) * height }}>
              {format(v)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }}>
            {ticks.map((v) => (
              <div key={v} className="absolute inset-x-0 border-t border-zinc-200 dark:border-zinc-800" style={{ top: height - (v / niceMax) * height }} aria-hidden />
            ))}
            <div className="absolute inset-0 flex items-end justify-around gap-[2px]">
              {items.map((it, i) => {
                const h = niceMax ? (it.value / niceMax) * height : 0;
                return (
                  <div
                    key={it.label}
                    className="relative flex h-full flex-1 items-end justify-center outline-none"
                    tabIndex={0}
                    role="img"
                    aria-label={`${it.label}: ${format(it.value)}`}
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                  >
                    {it.value > 0 && (
                      <span
                        className={cn('relative block w-full max-w-6 rounded-t-[4px] transition-[filter]', hover === i && 'brightness-110')}
                        style={{ height: Math.max(2, h), background: 'var(--series-1)' }}
                      >
                        {i === maxIndex && hover !== i && (
                          <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-[10px] font-semibold text-zinc-700 dark:text-zinc-300">{format(it.value)}</span>
                        )}
                      </span>
                    )}
                    {hover === i && <Tooltip label={it.label} value={format(it.value)} />}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-1.5 flex justify-around gap-[2px] text-[10px] text-zinc-500">
            {items.map((it) => (
              <span key={it.label} className="flex-1 truncate text-center">
                {it.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </ChartFrame>
  );
}
