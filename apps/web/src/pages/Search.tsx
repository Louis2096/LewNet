import { useQuery } from '@tanstack/react-query';
import { Building2, FileSpreadsheet, KeyRound, MonitorSmartphone, Package, Search, UserRound, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Input } from '@/components/ui/Form';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api } from '@/lib/api';

interface Result {
  module: string;
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  url: string;
}

const ICONS: Record<string, typeof KeyRound> = {
  license: KeyRound,
  license_product: Package,
  organization: Building2,
  contact: Users,
  asset: MonitorSmartphone,
  workbook: FileSpreadsheet,
  user: UserRound,
};

const GROUPS: Record<string, string> = {
  license: 'Lizenzen',
  license_product: 'Produkte',
  organization: 'Organisationen',
  contact: 'Ansprechpartner',
  asset: 'Inventar',
  workbook: 'Arbeitsmappen',
  user: 'Benutzer',
};

export default function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const { data, isFetching } = useQuery({ queryKey: ['search', q], queryFn: () => api.get<{ results: Result[] }>('/api/search', { q }), enabled: q.length > 0 });
  const groups = new Map<string, Result[]>();
  for (const r of data?.results ?? []) groups.set(r.type, [...(groups.get(r.type) ?? []), r]);
  return (
    <div>
      <PageHeader title={t('Suche')} />
      <form
        className="mb-6 flex max-w-xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSp(text.trim() ? { q: text.trim() } : {});
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-zinc-400" />
          <Input className="pl-8" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Suchen nach Lizenzen, Kontakten, Geräten …')} autoFocus />
        </div>
      </form>
      {isFetching && <Spinner />}
      {q && !isFetching && data?.results.length === 0 && <EmptyState title={t('Keine Treffer für „{q}“', { q })} />}
      <div className="space-y-6">
        {[...groups.entries()].map(([type, items]) => {
          const Icon = ICONS[type] ?? Search;
          return (
            <Card key={type} padded={false}>
              <div className="border-b border-zinc-200 px-5 py-2.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:border-zinc-800">{t(GROUPS[type] ?? type)}</div>
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {items.map((r) => (
                  <li key={`${r.type}-${r.id}`}>
                    <Link to={r.url} className="flex items-center gap-3 px-5 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                      <Icon className="size-4 text-zinc-400" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{r.title}</div>
                        {r.subtitle && <div className="truncate text-xs text-zinc-500">{r.subtitle}</div>}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
