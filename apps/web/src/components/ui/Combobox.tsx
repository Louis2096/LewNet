import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { cn, useDebounced } from '@/lib/utils';
import { inputClass } from './Form';

export interface Option {
  value: number | string;
  label: string;
  hint?: string;
}

/**
 * Searchable select that loads options from an API endpoint (`?q=`).
 * `selectedLabel` is shown for the current value before options are loaded.
 */
export function AsyncSelect({
  url,
  value,
  onChange,
  map,
  placeholder = 'Auswählen …',
  selectedLabel,
  params,
  id,
  disabled,
}: {
  url: string;
  value: number | string | null | undefined;
  onChange: (value: number | null, option: Option | null) => void;
  map: (row: never) => Option;
  placeholder?: string;
  selectedLabel?: string | null;
  params?: Record<string, string | number | undefined>;
  id?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [label, setLabel] = useState<string | null | undefined>(selectedLabel);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q, 200);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setLabel(selectedLabel), [selectedLabel]);
  const { data = [], isFetching } = useQuery({
    queryKey: ['lookup', url, debounced, params],
    queryFn: async () => ((await api.get<unknown[]>(url, { q: debounced, ...params })) as never[]).map(map),
    enabled: open,
    staleTime: 10_000,
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  useEffect(() => setActive(0), [data]);
  const pick = (o: Option | null) => {
    setLabel(o?.label ?? null);
    onChange(o ? Number(o.value) : null, o);
    setOpen(false);
    setQ('');
  };
  return (
    <div ref={ref} className="relative">
      <div className={cn(inputClass, 'flex h-9 items-center gap-1 pr-1', disabled && 'opacity-60')}>
        <input
          id={id}
          disabled={disabled}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-400"
          placeholder={value ? (label ?? String(value)) : placeholder}
          value={open ? q : value ? (label ?? String(value)) : ''}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, data.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && open && data[active]) {
              e.preventDefault();
              pick(data[active]!);
            } else if (e.key === 'Escape') setOpen(false);
          }}
        />
        {value ? (
          <button type="button" className="rounded p-1 text-zinc-400 hover:text-zinc-700" onClick={() => pick(null)} aria-label="Auswahl entfernen" disabled={disabled}>
            <X className="size-3.5" />
          </button>
        ) : (
          <ChevronsUpDown className="mr-1 size-4 text-zinc-400" />
        )}
      </div>
      {open && (
        <div className="absolute z-40 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          {isFetching && data.length === 0 && <div className="px-3 py-2 text-sm text-zinc-500">Suche …</div>}
          {!isFetching && data.length === 0 && <div className="px-3 py-2 text-sm text-zinc-500">Keine Treffer</div>}
          {data.map((o, i) => (
            <button
              key={o.value}
              type="button"
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
              className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm', i === active ? 'bg-accent-50 dark:bg-accent-900/30' : '')}
            >
              <span className="flex size-4 items-center">{String(o.value) === String(value) && <Check className="size-4 text-accent-600" />}</span>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.hint && <span className="truncate text-xs text-zinc-400">{o.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const userOption = (u: { id: number; name: string; email: string }): Option => ({ value: u.id, label: u.name, hint: u.email });
export const orgOption = (o: { id: number; name: string; city?: string | null }): Option => ({ value: o.id, label: o.name, hint: o.city ?? undefined });
export const personOption = (p: { id: number; name: string; organizationName?: string | null }): Option => ({ value: p.id, label: p.name, hint: p.organizationName ?? undefined });
export const assetOption = (a: { id: number; name: string; assetTag?: string | null }): Option => ({ value: a.id, label: a.name, hint: a.assetTag ?? undefined });
export const productOption = (p: { id: number; name: string; manufacturer?: string | null }): Option => ({ value: p.id, label: p.name, hint: p.manufacturer ?? undefined });
