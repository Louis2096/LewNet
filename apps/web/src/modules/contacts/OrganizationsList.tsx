import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronDown, Download, Plus, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { customFieldItems, ImportWizard, useCustomFields } from '@/components/entity';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Badge, EmptyState, PageHeader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, download, type Page } from '@/lib/api';
import { ORG_KINDS } from '@/lib/labels';
import { useDebounced } from '@/lib/utils';
import { OrganizationForm, type Organization } from './forms';

const KIND_TONE: Record<string, 'blue' | 'purple' | 'green' | 'gray'> = { customer: 'blue', supplier: 'purple', partner: 'green', other: 'gray' };

export default function OrganizationsList() {
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const { params, update, query, setSort } = useListParams({ sort: 'name' });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [creating, setCreating] = useState(sp.get('new') === '1');
  const [importing, setImporting] = useState(false);
  const { data, isFetching, refetch } = useQuery({ queryKey: ['organizations', query], queryFn: () => api.get<Page<Organization>>('/api/contacts/organizations', query), placeholderData: (p) => p });
  const { data: defs = [] } = useCustomFields('organization');
  const listFields = defs.filter((f) => f.showInList);
  const columns: Column<Organization>[] = [
    {
      key: 'name',
      header: t('Name'),
      sortKey: 'name',
      cell: (o) => (
        <div>
          <div className="font-medium">{o.name}</div>
          {o.customerNumber && <div className="text-xs text-zinc-500">{t('Nr.')} {o.customerNumber}</div>}
        </div>
      ),
    },
    { key: 'kind', header: t('Art'), sortKey: 'kind', cell: (o) => <Badge tone={KIND_TONE[o.kind] ?? 'gray'}>{t(ORG_KINDS[o.kind] ?? o.kind)}</Badge> },
    { key: 'city', header: t('Ort'), sortKey: 'city', cell: (o) => [o.postalCode, o.city].filter(Boolean).join(' ') || '–' },
    { key: 'contact', header: t('Kontakt'), cell: (o) => <div className="text-xs text-zinc-600 dark:text-zinc-400">{[o.email, o.phone].filter(Boolean).join(' · ') || '–'}</div> },
    { key: 'persons', header: t('Ansprechpartner'), className: 'text-right tabular-nums', headerClassName: 'text-right', cell: (o) => o.contactCount ?? 0 },
    ...listFields.map((f) => ({ key: `cf_${f.key}`, header: f.label, cell: (o: Organization) => customFieldItems([f], o.customFields)[0]?.value ?? '–' })),
  ];
  const exp = (format: 'xlsx' | 'csv') => {
    const p = new URLSearchParams({ format });
    if (params.q) p.set('q', params.q);
    if (params.filters.kind) p.set('kind', params.filters.kind);
    void download(`/api/contacts/organizations/export?${p}`).catch((e) => toast.error(e));
  };
  return (
    <div>
      <PageHeader
        title={t('Organisationen')}
        subtitle={t('Kunden, Lieferanten und Partner')}
        icon={<Building2 className="size-5" />}
        actions={
          <>
            <Menu
              trigger={({ onClick }) => (
                <Button onClick={onClick} icon={<Download className="size-4" />}>
                  {t('Exportieren')} <ChevronDown className="size-3.5" />
                </Button>
              )}
              items={[
                { label: 'Excel (.xlsx)', onClick: () => exp('xlsx') },
                { label: 'CSV', onClick: () => exp('csv') },
              ]}
            />
            {can('contacts.manage') && (
              <>
                <Button icon={<Upload className="size-4" />} onClick={() => setImporting(true)}>
                  {t('Importieren')}
                </Button>
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                  {t('Neue Organisation')}
                </Button>
              </>
            )}
          </>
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
        rowLink={(o) => `/contacts/organizations/${o.id}`}
        empty={<EmptyState icon={<Building2 className="size-6" />} title={t('Keine Organisationen gefunden')} />}
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} placeholder={t('Name, Ort, Kundennummer …')} />
            <Select className="w-auto" value={params.filters.kind ?? ''} onChange={(e) => update({ kind: e.target.value })}>
              <option value="">{t('Alle Arten')}</option>
              {Object.entries(ORG_KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
          </>
        }
      />
      {creating && <OrganizationForm org={null} onClose={() => setCreating(false)} onSaved={(o) => navigate(`/contacts/organizations/${o.id}`)} />}
      <ImportWizard
        open={importing}
        onClose={() => setImporting(false)}
        title={t('Organisationen importieren')}
        endpoint="/api/contacts/organizations/import"
        onDone={() => void refetch()}
        fields={[
          { key: 'name', label: t('Name'), required: true, aliases: ['Firma', 'Firmenname', 'Unternehmen', 'Company'] },
          { key: 'kind', label: t('Art'), aliases: ['Typ'] },
          { key: 'customerNumber', label: t('Kundennummer'), aliases: ['Kd-Nr', 'Kundennr'] },
          { key: 'email', label: t('E-Mail'), aliases: ['Mail'] },
          { key: 'phone', label: t('Telefon'), aliases: ['Tel'] },
          { key: 'website', label: t('Website'), aliases: ['Web', 'Homepage'] },
          { key: 'street', label: t('Straße'), aliases: ['Adresse', 'Anschrift'] },
          { key: 'postalCode', label: t('PLZ'), aliases: ['Postleitzahl'] },
          { key: 'city', label: t('Ort'), aliases: ['Stadt'] },
          { key: 'country', label: t('Land') },
          { key: 'vatId', label: t('USt-IdNr.'), aliases: ['UStID', 'USt-ID'] },
          { key: 'tags', label: t('Schlagwörter') },
          { key: 'notes', label: t('Notizen') },
        ]}
      />
    </div>
  );
}
