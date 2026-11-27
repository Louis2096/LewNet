import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { inputClass } from './ui/Form';
import { EmptyState, Pagination, Spinner } from './ui/Misc';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortKey?: string;
  className?: string;
  headerClassName?: string;
  hidden?: boolean;
}

export interface ListParams {
  q: string;
  page: number;
  pageSize: number;
  sort?: string;
  dir: 'asc' | 'desc';
  filters: Record<string, string>;
}

/** List state (search, page, sort, filters) kept in the URL query string. */
export function useListParams(defaults: { sort?: string; dir?: 'asc' | 'desc'; pageSize?: number } = {}) {
  const [sp, setSp] = useSearchParams();
  const params: ListParams = useMemo(() => {
    const filters: Record<string, string> = {};
    for (const [k, v] of sp.entries()) if (!['q', 'page', 'sort', 'dir', 'pageSize'].includes(k)) filters[k] = v;
    return {
      q: sp.get('q') ?? '',
      page: Number(sp.get('page') ?? 1) || 1,
      pageSize: Number(sp.get('pageSize') ?? defaults.pageSize ?? 25),
      sort: sp.get('sort') ?? defaults.sort,
      dir: (sp.get('dir') as 'asc' | 'desc') ?? defaults.dir ?? 'asc',
      filters,
    };
  }, [sp, defaults.sort, defaults.dir, defaults.pageSize]);

  const update = (patch: Partial<Record<string, string | number | undefined | null>>, resetPage = true) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '') next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage && !('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };

  const query = { q: params.q || undefined, page: params.page, pageSize: params.pageSize, sort: params.sort, dir: params.dir, ...params.filters };
  return { params, update, query, setSort: (sort: string) => update({ sort, dir: params.sort === sort && params.dir === 'asc' ? 'desc' : 'asc' }), reset: () => setSp(new URLSearchParams(), { replace: true }) };
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-zinc-400" />
      <input type="search" className={cn(inputClass, 'h-9 pl-8')} placeholder={placeholder ?? t('Suchen …')} defaultValue={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function DataTable<T extends { id: number | string }>({
  columns,
  rows,
  loading,
  total,
  params,
  onPage,
  onSort,
  rowLink,
  empty,
  toolbar,
  footer,
  dense,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  total?: number;
  params?: ListParams;
  onPage?: (p: number) => void;
  onSort?: (key: string) => void;
  rowLink?: (row: T) => string;
  empty?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  dense?: boolean;
}) {
  const navigate = useNavigate();
  const cols = columns.filter((c) => !c.hidden);
  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">{toolbar}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-xs font-medium tracking-wide text-zinc-500 uppercase dark:bg-zinc-900/60 dark:text-zinc-400">
            <tr>
              {cols.map((c) => {
                const sorted = params?.sort === c.sortKey;
                return (
                  <th key={c.key} className={cn('px-4 py-2.5 whitespace-nowrap', c.headerClassName)} scope="col">
                    {c.sortKey && onSort ? (
                      <button type="button" onClick={() => onSort(c.sortKey!)} className="inline-flex items-center gap-1 uppercase hover:text-zinc-800 dark:hover:text-zinc-200">
                        {c.header}
                        {sorted ? params?.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {loading && !rows?.length && (
              <tr>
                <td colSpan={cols.length} className="px-4 py-12 text-center">
                  <Spinner className="mx-auto" />
                </td>
              </tr>
            )}
            {!loading && rows?.length === 0 && (
              <tr>
                <td colSpan={cols.length}>{empty ?? <EmptyState title={t('Keine Einträge gefunden.')} />}</td>
              </tr>
            )}
            {rows?.map((row) => (
              <tr
                key={row.id}
                className={cn('transition-colors', rowLink && 'cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50', loading && 'opacity-60')}
                onClick={(e) => {
                  if (!rowLink) return;
                  if ((e.target as HTMLElement).closest('a,button,input,select')) return;
                  const to = rowLink(row);
                  if (e.metaKey || e.ctrlKey) window.open(to, '_blank');
                  else navigate(to);
                }}
              >
                {cols.map((c) => (
                  <td key={c.key} className={cn('px-4 align-middle', dense ? 'py-1.5' : 'py-2.5', c.className)}>
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer}
        </table>
      </div>
      {params && onPage && total !== undefined && total > 0 && <Pagination page={params.page} pageSize={params.pageSize} total={total} onPage={onPage} />}
    </div>
  );
}
