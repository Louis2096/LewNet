import { useQuery } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { Button } from '@/components/ui/Button';
import { Avatar, EmptyState, PageHeader } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { useDebounced } from '@/lib/utils';
import { PersonForm, type Person } from './forms';

export default function PersonsList() {
  const { can } = useAuth();
  const { params, update, query, setSort } = useListParams({ sort: 'lastName' });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [creating, setCreating] = useState(false);
  const { data, isFetching } = useQuery({ queryKey: ['persons', query], queryFn: () => api.get<Page<Person>>('/api/contacts/persons', query), placeholderData: (p) => p });
  const columns: Column<Person>[] = [
    {
      key: 'name',
      header: t('Name'),
      sortKey: 'lastName',
      cell: (p) => (
        <div className="flex items-center gap-3">
          <Avatar name={p.fullName} size={30} />
          <div>
            <div className="font-medium">{p.fullName}</div>
            {p.position && <div className="text-xs text-zinc-500">{p.position}</div>}
          </div>
        </div>
      ),
    },
    {
      key: 'org',
      header: t('Organisation'),
      sortKey: 'organization',
      cell: (p) =>
        p.organizationId ? (
          <Link to={`/contacts/organizations/${p.organizationId}`} className="text-accent-600 hover:underline">
            {p.organizationName}
          </Link>
        ) : (
          '–'
        ),
    },
    { key: 'email', header: t('E-Mail'), sortKey: 'email', cell: (p) => p.email ?? '–' },
    { key: 'phone', header: t('Telefon'), cell: (p) => p.phone ?? p.mobile ?? '–' },
  ];
  return (
    <div>
      <PageHeader
        title={t('Ansprechpartner')}
        subtitle={t('Personen bei Kunden, Lieferanten und Partnern')}
        icon={<Users className="size-5" />}
        actions={
          can('contacts.manage') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              {t('Neuer Ansprechpartner')}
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
        rowLink={(p) => `/contacts/persons/${p.id}`}
        empty={<EmptyState icon={<Users className="size-6" />} title={t('Keine Ansprechpartner gefunden')} />}
        toolbar={<SearchBox value={params.q} onChange={setQ} placeholder={t('Name, E-Mail, Organisation …')} />}
      />
      {creating && <PersonForm person={null} onClose={() => setCreating(false)} />}
    </div>
  );
}
