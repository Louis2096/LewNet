import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Download, FileSpreadsheet, KeyRound, Plus, Sparkles, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { customFieldItems, ImportWizard, useCustomFields } from '@/components/entity';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Checkbox, Select } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Badge, EmptyState, PageHeader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, download, type Page } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { DIRECTIONS, LICENSE_TYPES } from '@/lib/labels';
import { cn, useDebounced } from '@/lib/utils';
import { ExpiryCell, GenerateModal, LicenseStatusBadge, SeatsMeter } from './components';
import type { License } from './types';

const STATUS_TABS = [
  { id: '', label: 'Alle' },
  { id: 'valid', label: 'Gültig' },
  { id: 'expiring', label: 'Läuft bald ab' },
  { id: 'expired', label: 'Abgelaufen' },
  { id: 'cancelled', label: 'Gekündigt' },
  { id: 'revoked', label: 'Widerrufen' },
];

export default function LicensesList() {
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { params, update, query, setSort, reset } = useListParams({ sort: 'expiresAt' });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [importOpen, setImportOpen] = useState(false);
  const [importOutbound, setImportOutbound] = useState(false);
  const [generate, setGenerate] = useState(false);
  const { data, isFetching, refetch } = useQuery({ queryKey: ['licenses', query], queryFn: () => api.get<Page<License>>('/api/licenses', query), placeholderData: (p) => p });
  const { data: categories = [] } = useQuery({ queryKey: ['product-categories'], queryFn: () => api.get<string[]>('/api/licenses/products/categories') });
  const { data: fieldDefs = [] } = useCustomFields('license');
  const listFields = fieldDefs.filter((f) => f.showInList);

  const exportQuery = { ...query, page: undefined, pageSize: undefined };
  const doExport = (format: 'xlsx' | 'csv') => {
    const sp = new URLSearchParams({ format });
    for (const [k, v] of Object.entries(exportQuery)) if (v !== undefined && v !== '' && v !== null) sp.set(k, String(v));
    void download(`/api/licenses/export?${sp}`, `Lizenzen.${format}`).catch((e) => toast.error(e));
  };
  const toWorkbook = async () => {
    try {
      const r = await api.post<{ id: number }>('/api/spreadsheets', { title: `${t('Lizenzübersicht')} ${new Date().toLocaleDateString('de-DE')}`, template: 'licenses' });
      navigate(`/spreadsheets/${r.id}`);
    } catch (e) {
      toast.error(e);
    }
  };

  const columns: Column<License>[] = [
    {
      key: 'product',
      header: t('Produkt'),
      sortKey: 'product',
      cell: (l) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100">
            {l.productName}
            {l.direction === 'outbound' && <Badge tone="purple">{t('Kunde')}</Badge>}
          </div>
          <div className="truncate text-xs text-zinc-500">{[l.name, l.manufacturer].filter(Boolean).join(' · ') || '–'}</div>
        </div>
      ),
    },
    { key: 'type', header: t('Typ'), sortKey: 'type', cell: (l) => <span className="text-zinc-600 dark:text-zinc-400">{t(LICENSE_TYPES[l.type] ?? l.type)}</span> },
    { key: 'status', header: t('Status'), sortKey: 'status', cell: (l) => <LicenseStatusBadge status={l.effectiveStatus} /> },
    { key: 'holder', header: t('Lizenznehmer / Lieferant'), sortKey: 'organization', cell: (l) => <span className="text-zinc-600 dark:text-zinc-400">{l.holderName ?? l.organizationName ?? '–'}</span> },
    { key: 'seats', header: t('Plätze'), sortKey: 'seats', cell: (l) => (l.direction === 'outbound' ? <span className="text-xs text-zinc-500">{l.activationCount ?? 0} / {l.maxActivations ?? '∞'} {t('Akt.')}</span> : <SeatsMeter used={l.assignedCount ?? 0} total={l.seats} />) },
    { key: 'expires', header: t('Ablauf'), sortKey: 'expiresAt', cell: (l) => <ExpiryCell license={l} /> },
    { key: 'cost', header: t('Kosten/Jahr'), sortKey: 'cost', className: 'text-right tabular-nums', headerClassName: 'text-right', cell: (l) => (l.annualCost ? fmtMoney(l.annualCost, l.currency) : <span className="text-zinc-400">–</span>) },
    ...listFields.map((f) => ({ key: `cf_${f.key}`, header: f.label, cell: (l: License) => customFieldItems([f], l.customFields)[0]?.value ?? '–' })),
  ];

  const hasFilters = Object.keys(params.filters).length > 0 || params.q;
  return (
    <div>
      <PageHeader
        title={t('Lizenzen')}
        subtitle={t('Software-Lizenzen, Abonnements und Kundenlizenzen im Überblick')}
        icon={<KeyRound className="size-5" />}
        actions={
          <>
            <Menu
              trigger={({ onClick }) => (
                <Button onClick={onClick} icon={<Download className="size-4" />}>
                  {t('Exportieren')} <ChevronDown className="size-3.5" />
                </Button>
              )}
              items={[
                { label: 'Excel (.xlsx)', onClick: () => doExport('xlsx') },
                { label: 'CSV', onClick: () => doExport('csv') },
                { separator: true, label: '', hidden: !hasModule('spreadsheets') || !can('spreadsheets.create') },
                { label: t('Als Tabelle öffnen (mit Formeln)'), icon: <FileSpreadsheet className="size-4" />, hidden: !hasModule('spreadsheets') || !can('spreadsheets.create'), onClick: () => void toWorkbook() },
              ]}
            />
            {can('licenses.manage') && (
              <Button icon={<Upload className="size-4" />} onClick={() => setImportOpen(true)}>
                {t('Importieren')}
              </Button>
            )}
            {can('licenses.issue') && (
              <Button icon={<Sparkles className="size-4" />} onClick={() => setGenerate(true)}>
                {t('Schlüssel erzeugen')}
              </Button>
            )}
            {can('licenses.manage') && (
              <ButtonLink to="/licenses/new" variant="primary" icon={<Plus className="size-4" />}>
                {t('Neue Lizenz')}
              </ButtonLink>
            )}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-1">
        {STATUS_TABS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => update({ status: s.id })}
            className={cn(
              'rounded-full px-3 py-1 text-sm font-medium transition-colors',
              (params.filters.status ?? '') === s.id ? 'bg-accent-600 text-white' : 'bg-white text-zinc-600 ring-1 ring-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800',
            )}
          >
            {t(s.label)}
          </button>
        ))}
      </div>
      <DataTable
        columns={columns}
        rows={data?.items}
        loading={isFetching}
        total={data?.total}
        params={params}
        onPage={(p) => update({ page: p }, false)}
        onSort={setSort}
        rowLink={(l) => `/licenses/${l.id}`}
        empty={
          <EmptyState
            icon={<KeyRound className="size-6" />}
            title={hasFilters ? t('Keine Lizenzen für diese Filter.') : t('Noch keine Lizenzen erfasst')}
            description={hasFilters ? undefined : t('Legen Sie Ihre erste Lizenz an oder importieren Sie eine bestehende Excel-Liste.')}
            action={
              hasFilters ? (
                <Button onClick={reset}>{t('Filter zurücksetzen')}</Button>
              ) : can('licenses.manage') ? (
                <div className="flex gap-2">
                  <Button onClick={() => setImportOpen(true)} icon={<Upload className="size-4" />}>
                    {t('Importieren')}
                  </Button>
                  <ButtonLink to="/licenses/new" variant="primary" icon={<Plus className="size-4" />}>
                    {t('Neue Lizenz')}
                  </ButtonLink>
                </div>
              ) : undefined
            }
          />
        }
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} placeholder={t('Produkt, Lizenznehmer, Bestellnummer …')} />
            <Select className="w-auto" value={params.filters.direction ?? ''} onChange={(e) => update({ direction: e.target.value })}>
              <option value="">{t('Alle Arten')}</option>
              {Object.entries(DIRECTIONS).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
            <Select className="w-auto" value={params.filters.type ?? ''} onChange={(e) => update({ type: e.target.value })}>
              <option value="">{t('Alle Typen')}</option>
              {Object.entries(LICENSE_TYPES).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
            {categories.length > 0 && (
              <Select className="w-auto" value={params.filters.category ?? ''} onChange={(e) => update({ category: e.target.value })}>
                <option value="">{t('Alle Kategorien')}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            )}
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={reset}>
                {t('Filter zurücksetzen')}
              </Button>
            )}
          </>
        }
      />
      <ImportWizard
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('Lizenzen importieren')}
        endpoint="/api/licenses/import"
        extraBody={{ direction: importOutbound ? 'outbound' : 'inbound', createProducts: true, createOrganizations: true }}
        extraOptions={<Checkbox label={t('Es handelt sich um Kundenlizenzen (vergeben)')} checked={importOutbound} onChange={setImportOutbound} />}
        onDone={() => void refetch()}
        fields={[
          { key: 'product', label: t('Produkt'), required: true, aliases: ['Software', 'Programm', 'Produktname', 'Product'] },
          { key: 'manufacturer', label: t('Hersteller'), aliases: ['Vendor', 'Anbieter'] },
          { key: 'category', label: t('Kategorie') },
          { key: 'name', label: t('Bezeichnung'), aliases: ['Beschreibung', 'Description'] },
          { key: 'licenseKey', label: t('Lizenzschlüssel'), aliases: ['Key', 'Schlüssel', 'Seriennummer', 'Lizenznummer'] },
          { key: 'type', label: t('Lizenztyp'), aliases: ['Typ', 'Type'] },
          { key: 'status', label: t('Status') },
          { key: 'seats', label: t('Plätze'), aliases: ['Anzahl', 'Lizenzen', 'Seats', 'Menge'] },
          { key: 'organization', label: t('Lieferant / Kunde'), aliases: ['Lieferant', 'Kunde', 'Händler', 'Organisation'] },
          { key: 'holderName', label: t('Lizenznehmer') },
          { key: 'owner', label: t('Verantwortlich (Name/E-Mail)'), aliases: ['Verantwortlich', 'Owner'] },
          { key: 'purchaseDate', label: t('Kaufdatum'), aliases: ['Gekauft', 'Kauf'] },
          { key: 'startDate', label: t('Beginn'), aliases: ['Start', 'Vertragsbeginn'] },
          { key: 'expiresAt', label: t('Ablaufdatum'), aliases: ['Ablauf', 'Gültig bis', 'Ende', 'Vertragsende', 'Expires'] },
          { key: 'autoRenew', label: t('Automatische Verlängerung'), aliases: ['Auto-Verlängerung', 'Verlängerung'] },
          { key: 'noticePeriodDays', label: t('Kündigungsfrist (Tage)'), aliases: ['Kündigungsfrist'] },
          { key: 'billingCycle', label: t('Abrechnung'), aliases: ['Zahlweise', 'Intervall'] },
          { key: 'cost', label: t('Kosten'), aliases: ['Preis', 'Betrag', 'Kosten netto'] },
          { key: 'currency', label: t('Währung') },
          { key: 'orderNumber', label: t('Bestellnummer') },
          { key: 'invoiceNumber', label: t('Rechnungsnummer') },
          { key: 'costCenter', label: t('Kostenstelle') },
          { key: 'tags', label: t('Schlagwörter') },
          { key: 'notes', label: t('Notizen'), aliases: ['Bemerkung', 'Kommentar'] },
        ]}
      />
      {generate && <GenerateModal onClose={() => setGenerate(false)} />}
    </div>
  );
}
