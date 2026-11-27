import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Package, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, type Column } from '@/components/DataTable';
import { Attachments, History } from '@/components/entity';
import { Button, ButtonLink } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, DescriptionList, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage, type Page } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { LICENSE_TYPES, PRODUCT_KINDS } from '@/lib/labels';
import { ExpiryCell, GenerateModal, LicenseStatusBadge } from './components';
import { ProductFormModal } from './components';
import type { License, Product } from './types';

export default function ProductDetail() {
  const { id } = useParams();
  const pid = Number(id);
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'licenses' | 'details' | 'files' | 'history'>('licenses');
  const [editing, setEditing] = useState(false);
  const [generate, setGenerate] = useState(false);
  const { data: p, isLoading, error } = useQuery({ queryKey: ['product', pid], queryFn: () => api.get<Product>(`/api/licenses/products/${pid}`) });
  const licenses = useQuery({ queryKey: ['licenses', { productId: pid }], queryFn: () => api.get<Page<License>>('/api/licenses', { productId: pid, pageSize: 100 }) });
  if (isLoading) return <PageLoader />;
  if (!p) return <EmptyState title={errorMessage(error)} />;
  const columns: Column<License>[] = [
    { key: 'name', header: t('Bezeichnung'), cell: (l) => <div className="font-medium">{l.name ?? l.holderName ?? `#${l.id}`}</div> },
    { key: 'key', header: t('Schlüssel'), cell: (l) => <code className="font-mono text-xs">{l.licenseKey ?? '–'}</code> },
    { key: 'type', header: t('Typ'), cell: (l) => t(LICENSE_TYPES[l.type] ?? l.type) },
    { key: 'status', header: t('Status'), cell: (l) => <LicenseStatusBadge status={l.effectiveStatus} /> },
    { key: 'expires', header: t('Ablauf'), cell: (l) => <ExpiryCell license={l} /> },
    { key: 'cost', header: t('Kosten/Jahr'), className: 'text-right', headerClassName: 'text-right', cell: (l) => (l.annualCost ? fmtMoney(l.annualCost, l.currency) : '–') },
  ];
  return (
    <div>
      <PageHeader
        back={{ to: '/licenses/products', label: t('Produkte') }}
        icon={<Package className="size-5" />}
        title={p.name}
        subtitle={
          <span className="flex items-center gap-2">
            <Badge tone={p.kind === 'own' ? 'purple' : 'gray'}>{t(PRODUCT_KINDS[p.kind])}</Badge>
            {p.manufacturer}
          </span>
        }
        actions={
          can('licenses.manage') && (
            <>
              {p.kind === 'own' && can('licenses.issue') && (
                <Button icon={<Sparkles className="size-4" />} onClick={() => setGenerate(true)}>
                  {t('Schlüssel erzeugen')}
                </Button>
              )}
              <ButtonLink to={`/licenses/new?productId=${p.id}`} icon={<Plus className="size-4" />}>
                {t('Lizenz hinzufügen')}
              </ButtonLink>
              <Button variant="primary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                {t('Bearbeiten')}
              </Button>
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (!(await confirm({ title: t('Produkt löschen?'), danger: true, confirmLabel: t('Löschen') }))) return;
                  try {
                    await api.delete(`/api/licenses/products/${p.id}`);
                    navigate('/licenses/products');
                  } catch (e) {
                    toast.error(e);
                  }
                }}
              />
            </>
          )
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'licenses', label: t('Lizenzen'), count: licenses.data?.total },
          { id: 'details', label: t('Details') },
          { id: 'files', label: t('Anhänge') },
          { id: 'history', label: t('Verlauf') },
        ]}
      />
      {tab === 'licenses' && <DataTable columns={columns} rows={licenses.data?.items} loading={licenses.isFetching} rowLink={(l) => `/licenses/${l.id}`} />}
      {tab === 'details' && (
        <Card className="max-w-3xl">
          <CardTitle>{t('Produktdaten')}</CardTitle>
          <DescriptionList
            items={[
              { label: t('Hersteller'), value: p.manufacturer },
              { label: t('Lieferant'), value: p.vendorName },
              { label: t('Kategorie'), value: p.category },
              { label: t('Version'), value: p.version },
              {
                label: t('Website'),
                value: p.website ? (
                  <a href={p.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent-600 hover:underline">
                    {p.website} <ExternalLink className="size-3" />
                  </a>
                ) : null,
              },
              { label: t('Produktcode'), value: p.productCode ? <code>{p.productCode}</code> : null, hidden: p.kind !== 'own' },
              { label: t('Schlüsselvorlage'), value: p.keyTemplate ? <code>{p.keyTemplate}</code> : null, hidden: p.kind !== 'own' },
              { label: t('Standard-Laufzeit'), value: p.defaultDurationMonths ? `${p.defaultDurationMonths} ${t('Monate')}` : null, hidden: p.kind !== 'own' },
              { label: t('Standard-Features'), value: p.defaultFeatures.join(', '), hidden: p.kind !== 'own' },
              { label: t('Beschreibung'), value: p.description, wide: true },
            ]}
          />
        </Card>
      )}
      {tab === 'files' && (
        <Card>
          <Attachments entityType="license_product" entityId={p.id} canEdit={can('licenses.manage')} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <History entityType="license_product" entityId={p.id} />
        </Card>
      )}
      {editing && <ProductFormModal product={p} onClose={() => setEditing(false)} />}
      {generate && <GenerateModal product={p} onClose={() => setGenerate(false)} />}
    </div>
  );
}
