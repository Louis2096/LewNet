import { useQuery } from '@tanstack/react-query';
import { Mail, Pencil, Phone, Trash2, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Attachments, customFieldItems, History, useCustomFields } from '@/components/entity';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/Modal';
import { Card, CardTitle, DescriptionList, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { PersonForm, type Person } from './forms';

export default function PersonDetail() {
  const { id } = useParams();
  const pid = Number(id);
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'overview' | 'files' | 'history'>('overview');
  const [editing, setEditing] = useState(false);
  const { data: p, isLoading, error } = useQuery({ queryKey: ['person', pid], queryFn: () => api.get<Person>(`/api/contacts/persons/${pid}`) });
  const { data: defs = [] } = useCustomFields('contact');
  if (isLoading) return <PageLoader />;
  if (!p) return <EmptyState title={errorMessage(error)} />;
  const manage = can('contacts.manage');
  return (
    <div>
      <PageHeader
        back={{ to: '/contacts/persons', label: t('Ansprechpartner') }}
        icon={<UserRound className="size-5" />}
        title={[p.salutation, p.fullName].filter(Boolean).join(' ')}
        subtitle={[p.position, p.organizationName].filter(Boolean).join(' · ')}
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
                  if (!(await confirm({ title: t('Ansprechpartner löschen?'), danger: true, confirmLabel: t('Löschen') }))) return;
                  try {
                    await api.delete(`/api/contacts/persons/${p.id}`);
                    navigate('/contacts/persons');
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
        <Card className="max-w-3xl">
          <CardTitle>{t('Kontaktdaten')}</CardTitle>
          <DescriptionList
            items={[
              { label: t('Organisation'), value: p.organizationId ? <Link to={`/contacts/organizations/${p.organizationId}`} className="text-accent-600 hover:underline">{p.organizationName}</Link> : null },
              { label: t('Abteilung'), value: p.department },
              { label: t('E-Mail'), value: p.email ? <a href={`mailto:${p.email}`} className="inline-flex items-center gap-1 text-accent-600 hover:underline"><Mail className="size-3.5" />{p.email}</a> : null },
              { label: t('Telefon'), value: p.phone ? <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 hover:underline"><Phone className="size-3.5" />{p.phone}</a> : null },
              { label: t('Mobil'), value: p.mobile },
              ...customFieldItems(defs, p.customFields),
              { label: t('Notizen'), value: p.notes ? <span className="whitespace-pre-wrap">{p.notes}</span> : null, wide: true },
            ]}
          />
        </Card>
      )}
      {tab === 'files' && (
        <Card>
          <Attachments entityType="contact" entityId={p.id} canEdit={manage} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <History entityType="contact" entityId={p.id} />
        </Card>
      )}
      {editing && <PersonForm person={p} onClose={() => setEditing(false)} />}
    </div>
  );
}
