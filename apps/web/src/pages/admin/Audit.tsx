import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { Input, Select } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { actionLabel, FIELD_LABELS } from '@/lib/labels';
import { useDebounced } from '@/lib/utils';

interface Entry {
  id: number;
  user_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
  changes: Record<string, [unknown, unknown]> | null;
  ip: string | null;
  created_at: string;
}

const short = (v: unknown) => {
  const s = v === null || v === undefined || v === '' ? '–' : typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};

export default function AuditPage() {
  const { params, update, query } = useListParams({ pageSize: 50 });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, isFetching } = useQuery({ queryKey: ['audit', query], queryFn: () => api.get<Page<Entry>>('/api/audit', query), placeholderData: (p) => p });
  const columns: Column<Entry>[] = [
    { key: 'time', header: t('Zeitpunkt'), cell: (e) => <span className="whitespace-nowrap text-zinc-500">{fmtDateTime(e.created_at)}</span> },
    { key: 'user', header: t('Benutzer'), cell: (e) => e.user_name ?? <span className="text-zinc-400">{t('System')}</span> },
    { key: 'action', header: t('Aktion'), cell: (e) => <span className="font-medium">{actionLabel(e.action)}</span> },
    {
      key: 'summary',
      header: t('Details'),
      cell: (e) => (
        <div className="max-w-md space-y-0.5">
          {e.summary && <div className="text-zinc-700 dark:text-zinc-300">{e.summary}</div>}
          {e.changes &&
            Object.entries(e.changes)
              .slice(0, 4)
              .map(([k, v]) => (
                <div key={k} className="flex flex-wrap items-center gap-1 text-xs text-zinc-500">
                  <span className="font-medium">{t(FIELD_LABELS[k] ?? k)}:</span> {short(Array.isArray(v) ? v[0] : '')} <ArrowRight className="size-3" /> {short(Array.isArray(v) ? v[1] : v)}
                </div>
              ))}
        </div>
      ),
    },
    { key: 'ip', header: 'IP', cell: (e) => <span className="font-mono text-xs text-zinc-400">{e.ip}</span> },
  ];
  return (
    <div>
      <PageHeader title={t('Protokoll')} subtitle={t('Alle Änderungen und sicherheitsrelevanten Ereignisse')} />
      <DataTable
        columns={columns}
        rows={data?.items}
        loading={isFetching}
        total={data?.total}
        params={params}
        onPage={(p) => update({ page: p }, false)}
        dense
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} />
            <Select className="w-auto" value={params.filters.action ?? ''} onChange={(e) => update({ action: e.target.value })}>
              <option value="">{t('Alle Aktionen')}</option>
              <option value="auth.">{t('Anmeldungen')}</option>
              <option value="user.">{t('Benutzer')}</option>
              <option value="license">{t('Lizenzen')}</option>
              <option value="organization.">{t('Organisationen')}</option>
              <option value="contact.">{t('Ansprechpartner')}</option>
              <option value="asset.">{t('Inventar')}</option>
              <option value="workbook.">{t('Tabellen')}</option>
              <option value="settings.">{t('Einstellungen')}</option>
              <option value="role.">{t('Rollen')}</option>
            </Select>
            <Input type="date" className="w-auto" value={params.filters.from ?? ''} onChange={(e) => update({ from: e.target.value })} aria-label={t('Von')} />
            <Input type="date" className="w-auto" value={params.filters.to ?? ''} onChange={(e) => update({ to: e.target.value })} aria-label={t('Bis')} />
          </>
        }
      />
    </div>
  );
}
