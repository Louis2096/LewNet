import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Download, MonitorSmartphone, Plus, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { CustomFieldsForm, customFieldItems, ImportWizard, useCustomFields } from '@/components/entity';
import { AsyncSelect, orgOption, userOption } from '@/components/ui/Combobox';
import { Button } from '@/components/ui/Button';
import { Field, FormError, FormGrid, Input, Select, TagInput, Textarea } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Modal } from '@/components/ui/Modal';
import { Badge, EmptyState, PageHeader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, ApiError, download, errorMessage, type Page } from '@/lib/api';
import { fmtDate, fmtMoney, todayIso } from '@/lib/format';
import { ASSET_CATEGORIES, ASSET_STATUS } from '@/lib/labels';
import { cn, useDebounced } from '@/lib/utils';

export interface Asset {
  id: number;
  name: string;
  assetTag: string | null;
  category: string;
  status: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  assignedUserId: number | null;
  assignedUserName: string | null;
  location: string | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  currency: string;
  warrantyUntil: string | null;
  supplierId: number | null;
  supplierName: string | null;
  ipAddress: string | null;
  macAddress: string | null;
  notes: string | null;
  tags: string[];
  customFields: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

const nn = (s: string) => (s.trim() === '' ? null : s);

export function AssetForm({ asset, onClose, onSaved }: { asset: Asset | null; onClose: () => void; onSaved?: (a: Asset) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { hasModule } = useAuth();
  const [v, setV] = useState({
    name: asset?.name ?? '',
    assetTag: asset?.assetTag ?? '',
    category: asset?.category ?? 'laptop',
    status: asset?.status ?? 'in_stock',
    manufacturer: asset?.manufacturer ?? '',
    model: asset?.model ?? '',
    serialNumber: asset?.serialNumber ?? '',
    assignedUserId: asset?.assignedUserId ?? null,
    location: asset?.location ?? '',
    purchaseDate: asset?.purchaseDate ?? '',
    purchasePrice: asset?.purchasePrice ?? null,
    currency: asset?.currency ?? 'EUR',
    warrantyUntil: asset?.warrantyUntil ?? '',
    supplierId: asset?.supplierId ?? null,
    ipAddress: asset?.ipAddress ?? '',
    macAddress: asset?.macAddress ?? '',
    notes: asset?.notes ?? '',
    tags: asset?.tags ?? [],
    customFields: asset?.customFields ?? {},
  });
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...v,
        assetTag: nn(v.assetTag),
        manufacturer: nn(v.manufacturer),
        model: nn(v.model),
        serialNumber: nn(v.serialNumber),
        location: nn(v.location),
        purchaseDate: nn(v.purchaseDate),
        warrantyUntil: nn(v.warrantyUntil),
        ipAddress: nn(v.ipAddress),
        macAddress: nn(v.macAddress),
        notes: nn(v.notes),
      };
      return asset ? api.patch<Asset>(`/api/assets/${asset.id}`, body) : api.post<Asset>('/api/assets', body);
    },
    onSuccess: async (a) => {
      toast.success(t('Gespeichert.'));
      await qc.invalidateQueries({ queryKey: ['assets'] });
      await qc.invalidateQueries({ queryKey: ['asset', a.id] });
      onSaved?.(a);
      onClose();
    },
    onError: (e) => {
      setError(errorMessage(e));
      setDetails(e instanceof ApiError ? (e.details ?? {}) : {});
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={asset ? t('Gerät bearbeiten') : t('Neues Gerät')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={!v.name} onClick={() => save.mutate()}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <FormGrid>
          <Field label={t('Bezeichnung')} required error={details.name}>
            {(id) => <Input id={id} value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Notebook Vertrieb 03" />}
          </Field>
          <Field label={t('Inventarnummer')} error={details.assetTag}>
            {(id) => <Input id={id} value={v.assetTag} onChange={(e) => set('assetTag', e.target.value)} placeholder="INV-0001" />}
          </Field>
          <Field label={t('Kategorie')}>
            {(id) => (
              <Select id={id} value={v.category} onChange={(e) => set('category', e.target.value)}>
                {Object.entries(ASSET_CATEGORIES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Status')}>
            {(id) => (
              <Select id={id} value={v.status} onChange={(e) => set('status', e.target.value)}>
                {Object.entries(ASSET_STATUS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l.label)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Hersteller')}>{(id) => <Input id={id} value={v.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} />}</Field>
          <Field label={t('Modell')}>{(id) => <Input id={id} value={v.model} onChange={(e) => set('model', e.target.value)} />}</Field>
          <Field label={t('Seriennummer')}>{(id) => <Input id={id} value={v.serialNumber} onChange={(e) => set('serialNumber', e.target.value)} />}</Field>
          <Field label={t('Standort')}>{(id) => <Input id={id} value={v.location} onChange={(e) => set('location', e.target.value)} placeholder="z. B. Büro Hamburg, Raum 2.14" />}</Field>
          <Field label={t('Zugewiesen an')}>
            {(id) => <AsyncSelect id={id} url="/api/users/lookup" map={userOption as never} value={v.assignedUserId} selectedLabel={asset?.assignedUserName} onChange={(x) => set('assignedUserId', x)} />}
          </Field>
          {hasModule('contacts') && (
            <Field label={t('Lieferant')}>
              {(id) => <AsyncSelect id={id} url="/api/contacts/organizations/lookup" map={orgOption as never} value={v.supplierId} selectedLabel={asset?.supplierName} onChange={(x) => set('supplierId', x)} />}
            </Field>
          )}
          <Field label={t('Kaufdatum')}>{(id) => <Input id={id} type="date" value={v.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} />}</Field>
          <Field label={t('Garantie bis')}>{(id) => <Input id={id} type="date" value={v.warrantyUntil} onChange={(e) => set('warrantyUntil', e.target.value)} />}</Field>
          <Field label={t('Kaufpreis')}>{(id) => <Input id={id} type="number" step="0.01" min={0} value={v.purchasePrice ?? ''} onChange={(e) => set('purchasePrice', e.target.value === '' ? null : Number(e.target.value))} />}</Field>
          <Field label={t('Währung')}>{(id) => <Input id={id} value={v.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />}</Field>
          <Field label={t('IP-Adresse')}>{(id) => <Input id={id} value={v.ipAddress} onChange={(e) => set('ipAddress', e.target.value)} />}</Field>
          <Field label={t('MAC-Adresse')}>{(id) => <Input id={id} value={v.macAddress} onChange={(e) => set('macAddress', e.target.value)} />}</Field>
        </FormGrid>
        <Field label={t('Schlagwörter')}>{() => <TagInput value={v.tags} onChange={(x) => set('tags', x)} />}</Field>
        <CustomFieldsForm entityType="asset" value={v.customFields} onChange={(x) => set('customFields', x)} errors={details} />
        <Field label={t('Notizen')}>{(id) => <Textarea id={id} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

export default function AssetsList() {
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
  const { data, isFetching, refetch } = useQuery({ queryKey: ['assets', query], queryFn: () => api.get<Page<Asset>>('/api/assets', query), placeholderData: (p) => p });
  const { data: defs = [] } = useCustomFields('asset');
  const today = todayIso();
  const columns: Column<Asset>[] = [
    {
      key: 'name',
      header: t('Gerät'),
      sortKey: 'name',
      cell: (a) => (
        <div>
          <div className="font-medium">{a.name}</div>
          <div className="text-xs text-zinc-500">{[a.assetTag, [a.manufacturer, a.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || '–'}</div>
        </div>
      ),
    },
    { key: 'category', header: t('Kategorie'), sortKey: 'category', cell: (a) => t(ASSET_CATEGORIES[a.category] ?? a.category) },
    { key: 'status', header: t('Status'), sortKey: 'status', cell: (a) => <Badge tone={ASSET_STATUS[a.status]?.tone ?? 'gray'} dot>{t(ASSET_STATUS[a.status]?.label ?? a.status)}</Badge> },
    { key: 'user', header: t('Zugewiesen an'), sortKey: 'assignedUserName', cell: (a) => a.assignedUserName ?? '–' },
    { key: 'location', header: t('Standort'), sortKey: 'location', cell: (a) => a.location ?? '–' },
    {
      key: 'warranty',
      header: t('Garantie bis'),
      sortKey: 'warrantyUntil',
      cell: (a) => (a.warrantyUntil ? <span className={cn(a.warrantyUntil < today && 'text-zinc-400 line-through')}>{fmtDate(a.warrantyUntil)}</span> : '–'),
    },
    { key: 'price', header: t('Kaufpreis'), className: 'text-right tabular-nums', headerClassName: 'text-right', cell: (a) => (a.purchasePrice !== null ? fmtMoney(a.purchasePrice, a.currency) : '–') },
    ...defs.filter((f) => f.showInList).map((f) => ({ key: `cf_${f.key}`, header: f.label, cell: (a: Asset) => customFieldItems([f], a.customFields)[0]?.value ?? '–' })),
  ];
  const exp = (format: 'xlsx' | 'csv') => {
    const p = new URLSearchParams({ format });
    for (const [k, v] of Object.entries({ q: params.q, ...params.filters })) if (v) p.set(k, String(v));
    void download(`/api/assets/export?${p}`).catch((e) => toast.error(e));
  };
  return (
    <div>
      <PageHeader
        title={t('Inventar')}
        subtitle={t('Hardware, Geräte und Betriebsmittel')}
        icon={<MonitorSmartphone className="size-5" />}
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
            {can('assets.manage') && (
              <>
                <Button icon={<Upload className="size-4" />} onClick={() => setImporting(true)}>
                  {t('Importieren')}
                </Button>
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                  {t('Neues Gerät')}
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
        rowLink={(a) => `/assets/${a.id}`}
        empty={<EmptyState icon={<MonitorSmartphone className="size-6" />} title={t('Keine Geräte gefunden')} />}
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} placeholder={t('Bezeichnung, Seriennummer, Benutzer …')} />
            <Select className="w-auto" value={params.filters.status ?? ''} onChange={(e) => update({ status: e.target.value })}>
              <option value="">{t('Alle Status')}</option>
              {Object.entries(ASSET_STATUS).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l.label)}
                </option>
              ))}
            </Select>
            <Select className="w-auto" value={params.filters.category ?? ''} onChange={(e) => update({ category: e.target.value })}>
              <option value="">{t('Alle Kategorien')}</option>
              {Object.entries(ASSET_CATEGORIES).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
            <Select className="w-auto" value={params.filters.warranty ?? ''} onChange={(e) => update({ warranty: e.target.value })}>
              <option value="">{t('Garantie: alle')}</option>
              <option value="expiring">{t('Garantie endet bald')}</option>
              <option value="expired">{t('Garantie abgelaufen')}</option>
            </Select>
          </>
        }
      />
      {creating && <AssetForm asset={null} onClose={() => setCreating(false)} onSaved={(a) => navigate(`/assets/${a.id}`)} />}
      <ImportWizard
        open={importing}
        onClose={() => setImporting(false)}
        title={t('Geräte importieren')}
        endpoint="/api/assets/import"
        onDone={() => void refetch()}
        fields={[
          { key: 'name', label: t('Bezeichnung'), required: true, aliases: ['Name', 'Gerät', 'Gerätename'] },
          { key: 'assetTag', label: t('Inventarnummer'), aliases: ['Inventar-Nr', 'Inventarnr', 'Asset Tag'] },
          { key: 'category', label: t('Kategorie'), aliases: ['Typ', 'Art'] },
          { key: 'status', label: t('Status') },
          { key: 'manufacturer', label: t('Hersteller') },
          { key: 'model', label: t('Modell') },
          { key: 'serialNumber', label: t('Seriennummer'), aliases: ['S/N', 'Serial'] },
          { key: 'assignedUser', label: t('Zugewiesen an (Name/E-Mail)'), aliases: ['Benutzer', 'Mitarbeiter', 'Zugewiesen an'] },
          { key: 'location', label: t('Standort'), aliases: ['Ort', 'Raum'] },
          { key: 'purchaseDate', label: t('Kaufdatum') },
          { key: 'purchasePrice', label: t('Kaufpreis'), aliases: ['Preis'] },
          { key: 'warrantyUntil', label: t('Garantie bis'), aliases: ['Garantie'] },
          { key: 'ipAddress', label: t('IP-Adresse'), aliases: ['IP'] },
          { key: 'macAddress', label: t('MAC-Adresse'), aliases: ['MAC'] },
          { key: 'tags', label: t('Schlagwörter') },
          { key: 'notes', label: t('Notizen') },
        ]}
      />
    </div>
  );
}
