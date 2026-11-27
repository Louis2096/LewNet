import { useQuery } from '@tanstack/react-query';
import { MonitorSmartphone, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Attachments, customFieldItems, History, useCustomFields } from '@/components/entity';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, DescriptionList, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtMoney } from '@/lib/format';
import { ASSET_CATEGORIES, ASSET_STATUS } from '@/lib/labels';
import { AssetForm, type Asset } from './AssetsList';

export default function AssetDetail() {
  const { id } = useParams();
  const aid = Number(id);
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'overview' | 'files' | 'history'>('overview');
  const [editing, setEditing] = useState(false);
  const { data: a, isLoading, error } = useQuery({ queryKey: ['asset', aid], queryFn: () => api.get<Asset>(`/api/assets/${aid}`) });
  const { data: defs = [] } = useCustomFields('asset');
  if (isLoading) return <PageLoader />;
  if (!a) return <EmptyState title={errorMessage(error)} />;
  const manage = can('assets.manage');
  const status = ASSET_STATUS[a.status];
  return (
    <div>
      <PageHeader
        back={{ to: '/assets', label: t('Inventar') }}
        icon={<MonitorSmartphone className="size-5" />}
        title={a.name}
        subtitle={
          <span className="flex items-center gap-2">
            <Badge tone={status?.tone ?? 'gray'} dot>
              {t(status?.label ?? a.status)}
            </Badge>
            {t(ASSET_CATEGORIES[a.category] ?? a.category)} {a.assetTag && `· ${a.assetTag}`}
          </span>
        }
        actions={
          manage && (
            <>
              <Button variant="primary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                {t('Bearbeiten')}
              </Button>
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                aria-label={t('Löschen')}
                onClick={async () => {
                  if (!(await confirm({ title: t('Gerät löschen?'), danger: true, confirmLabel: t('Löschen') }))) return;
                  try {
                    await api.delete(`/api/assets/${a.id}`);
                    navigate('/assets');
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
          { id: 'overview', label: t('Übersicht') },
          { id: 'files', label: t('Anhänge') },
          { id: 'history', label: t('Verlauf') },
        ]}
      />
      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardTitle>{t('Gerätedaten')}</CardTitle>
            <DescriptionList
              items={[
                { label: t('Hersteller'), value: a.manufacturer },
                { label: t('Modell'), value: a.model },
                { label: t('Seriennummer'), value: a.serialNumber ? <code>{a.serialNumber}</code> : null },
                { label: t('Inventarnummer'), value: a.assetTag },
                { label: t('Zugewiesen an'), value: a.assignedUserName },
                { label: t('Standort'), value: a.location },
                { label: t('IP-Adresse'), value: a.ipAddress ? <code>{a.ipAddress}</code> : null },
                { label: t('MAC-Adresse'), value: a.macAddress ? <code>{a.macAddress}</code> : null },
                { label: t('Schlagwörter'), value: a.tags.length ? <div className="flex flex-wrap gap-1">{a.tags.map((x) => <Badge key={x}>{x}</Badge>)}</div> : null },
                ...customFieldItems(defs, a.customFields),
                { label: t('Notizen'), value: a.notes ? <span className="whitespace-pre-wrap">{a.notes}</span> : null, wide: true },
              ]}
            />
          </Card>
          <Card>
            <CardTitle>{t('Beschaffung')}</CardTitle>
            <DescriptionList
              cols={1}
              items={[
                { label: t('Kaufdatum'), value: fmtDate(a.purchaseDate) },
                { label: t('Kaufpreis'), value: a.purchasePrice !== null ? fmtMoney(a.purchasePrice, a.currency) : null },
                { label: t('Garantie bis'), value: fmtDate(a.warrantyUntil) },
                { label: t('Lieferant'), value: a.supplierId ? <Link to={`/contacts/organizations/${a.supplierId}`} className="text-accent-600 hover:underline">{a.supplierName}</Link> : null },
              ]}
            />
          </Card>
        </div>
      )}
      {tab === 'files' && (
        <Card>
          <Attachments entityType="asset" entityId={a.id} canEdit={manage} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <History entityType="asset" entityId={a.id} />
        </Card>
      )}
      {editing && <AssetForm asset={a} onClose={() => setEditing(false)} />}
    </div>
  );
}
