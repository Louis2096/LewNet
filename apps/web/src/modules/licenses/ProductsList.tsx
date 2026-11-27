import { useQuery } from '@tanstack/react-query';
import { Package, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Form';
import { Badge, EmptyState, PageHeader } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { PRODUCT_KINDS } from '@/lib/labels';
import { useDebounced } from '@/lib/utils';
import { ProductFormModal } from './components';
import type { Product } from './types';

export default function ProductsList() {
  const { can } = useAuth();
  const { params, update, query, setSort } = useListParams({ sort: 'name' });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [creating, setCreating] = useState(false);
  const { data, isFetching } = useQuery({ queryKey: ['products', query], queryFn: () => api.get<Page<Product>>('/api/licenses/products', query), placeholderData: (p) => p });
  const columns: Column<Product>[] = [
    {
      key: 'name',
      header: t('Produkt'),
      sortKey: 'name',
      cell: (p) => (
        <div>
          <div className="font-medium">{p.name}</div>
          {p.version && <div className="text-xs text-zinc-500">{t('Version')} {p.version}</div>}
        </div>
      ),
    },
    { key: 'manufacturer', header: t('Hersteller'), sortKey: 'manufacturer', cell: (p) => p.manufacturer ?? p.vendorName ?? '–' },
    { key: 'category', header: t('Kategorie'), sortKey: 'category', cell: (p) => p.category ?? '–' },
    { key: 'kind', header: t('Art'), sortKey: 'kind', cell: (p) => <Badge tone={p.kind === 'own' ? 'purple' : 'gray'}>{t(PRODUCT_KINDS[p.kind] ?? p.kind)}</Badge> },
    { key: 'count', header: t('Lizenzen'), className: 'text-right tabular-nums', headerClassName: 'text-right', cell: (p) => p.licenseCount ?? 0 },
  ];
  return (
    <div>
      <PageHeader
        title={t('Produkte')}
        subtitle={t('Software, für die Lizenzen erfasst oder vergeben werden')}
        icon={<Package className="size-5" />}
        actions={
          can('licenses.manage') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              {t('Neues Produkt')}
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        rows={data?.items}
        loading={isFetching}
        total={data?.total}
        params={params}
        onPage={(p) => update({ page: p }, false)}
        onSort={setSort}
        rowLink={(p) => `/licenses/products/${p.id}`}
        empty={<EmptyState icon={<Package className="size-6" />} title={t('Noch keine Produkte')} description={t('Produkte werden auch automatisch beim Lizenz-Import angelegt.')} />}
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} />
            <Select className="w-auto" value={params.filters.kind ?? ''} onChange={(e) => update({ kind: e.target.value })}>
              <option value="">{t('Alle Arten')}</option>
              {Object.entries(PRODUCT_KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
          </>
        }
      />
      {creating && <ProductFormModal product={null} onClose={() => setCreating(false)} />}
    </div>
  );
}
