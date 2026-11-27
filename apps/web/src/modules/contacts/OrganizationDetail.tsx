import { useQuery } from '@tanstack/react-query';
import { Building2, Globe, Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, type Column } from '@/components/DataTable';
import { Attachments, customFieldItems, History, useCustomFields } from '@/components/entity';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, DescriptionList, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage, type Page } from '@/lib/api';
import { ORG_KINDS } from '@/lib/labels';
import { ExpiryCell, LicenseStatusBadge } from '../licenses/components';
import type { License } from '../licenses/types';
import { OrganizationForm, PersonForm, type Organization, type Person } from './forms';

export default function OrganizationDetail() {
  const { id } = useParams();
  const oid = Number(id);
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'overview' | 'licenses' | 'files' | 'history'>('overview');
  const [editing, setEditing] = useState(false);
  const [newPerson, setNewPerson] = useState(false);
  const { data: o, isLoading, error } = useQuery({ queryKey: ['organization', oid], queryFn: () => api.get<Organization & { contacts: Person[] }>(`/api/contacts/organizations/${oid}`) });
  const licenses = useQuery({
    queryKey: ['licenses', { organizationId: oid }],
    queryFn: () => api.get<Page<License>>('/api/licenses', { organizationId: oid, pageSize: 100 }),
    enabled: hasModule('licenses') && can('licenses.view'),
  });
  const { data: defs = [] } = useCustomFields('organization');
  if (isLoading) return <PageLoader />;
  if (!o) return <EmptyState title={errorMessage(error)} />;
  const manage = can('contacts.manage');
  const licenseColumns: Column<License>[] = [
    { key: 'product', header: t('Produkt'), cell: (l) => <span className="font-medium">{l.productName}</span> },
    { key: 'name', header: t('Bezeichnung'), cell: (l) => l.name ?? '–' },
    { key: 'status', header: t('Status'), cell: (l) => <LicenseStatusBadge status={l.effectiveStatus} /> },
    { key: 'expires', header: t('Ablauf'), cell: (l) => <ExpiryCell license={l} /> },
  ];
  return (
    <div>
      <PageHeader
        back={{ to: '/contacts/organizations', label: t('Organisationen') }}
        icon={<Building2 className="size-5" />}
        title={o.name}
        subtitle={
          <span className="flex items-center gap-2">
            <Badge>{t(ORG_KINDS[o.kind] ?? o.kind)}</Badge>
            {[o.postalCode, o.city].filter(Boolean).join(' ')}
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
                  if (!(await confirm({ title: t('Organisation löschen?'), message: t('Ansprechpartner bleiben ohne Organisation erhalten.'), danger: true, confirmLabel: t('Löschen') }))) return;
                  try {
                    await api.delete(`/api/contacts/organizations/${o.id}`);
                    navigate('/contacts/organizations');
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
          { id: 'licenses', label: t('Lizenzen'), count: licenses.data?.total, hidden: !hasModule('licenses') || !can('licenses.view') },
          { id: 'files', label: t('Anhänge') },
          { id: 'history', label: t('Verlauf') },
        ]}
      />
      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardTitle>{t('Stammdaten')}</CardTitle>
            <DescriptionList
              items={[
                { label: t('Kundennummer'), value: o.customerNumber },
                { label: t('USt-IdNr.'), value: o.vatId },
                { label: t('E-Mail'), value: o.email ? <a className="inline-flex items-center gap-1 text-accent-600 hover:underline" href={`mailto:${o.email}`}><Mail className="size-3.5" />{o.email}</a> : null },
                { label: t('Telefon'), value: o.phone ? <a className="inline-flex items-center gap-1 hover:underline" href={`tel:${o.phone}`}><Phone className="size-3.5" />{o.phone}</a> : null },
                { label: t('Website'), value: o.website ? <a className="inline-flex items-center gap-1 text-accent-600 hover:underline" href={o.website.startsWith('http') ? o.website : `https://${o.website}`} target="_blank" rel="noreferrer noopener"><Globe className="size-3.5" />{o.website}</a> : null },
                { label: t('Adresse'), value: [o.street, [o.postalCode, o.city].filter(Boolean).join(' '), o.country].filter(Boolean).join(', ') },
                { label: t('Schlagwörter'), value: o.tags.length ? <div className="flex flex-wrap gap-1">{o.tags.map((x) => <Badge key={x}>{x}</Badge>)}</div> : null },
                ...customFieldItems(defs, o.customFields),
                { label: t('Notizen'), value: o.notes ? <span className="whitespace-pre-wrap">{o.notes}</span> : null, wide: true },
              ]}
            />
          </Card>
          <Card>
            <CardTitle actions={manage && <Button size="xs" icon={<Plus className="size-3.5" />} onClick={() => setNewPerson(true)}>{t('Neu')}</Button>}>{t('Ansprechpartner')}</CardTitle>
            {o.contacts.length === 0 ? (
              <p className="text-sm text-zinc-500">{t('Noch keine Ansprechpartner.')}</p>
            ) : (
              <ul className="space-y-3">
                {o.contacts.map((p) => (
                  <li key={p.id}>
                    <Link to={`/contacts/persons/${p.id}`} className="font-medium text-zinc-900 hover:text-accent-600 dark:text-zinc-100">
                      {p.fullName}
                    </Link>
                    <div className="text-xs text-zinc-500">{[p.position, p.email, p.phone].filter(Boolean).join(' · ')}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      {tab === 'licenses' && <DataTable columns={licenseColumns} rows={licenses.data?.items} loading={licenses.isFetching} rowLink={(l) => `/licenses/${l.id}`} />}
      {tab === 'files' && (
        <Card>
          <Attachments entityType="organization" entityId={o.id} canEdit={manage} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <History entityType="organization" entityId={o.id} />
        </Card>
      )}
      {editing && <OrganizationForm org={o} onClose={() => setEditing(false)} />}
      {newPerson && <PersonForm person={null} organization={{ id: o.id, name: o.name }} onClose={() => setNewPerson(false)} />}
    </div>
  );
}
