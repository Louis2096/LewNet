import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarPlus, KeyRound, MonitorOff, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Attachments, customFieldItems, History, useCustomFields } from '@/components/entity';
import { assetOption, AsyncSelect, personOption, userOption } from '@/components/ui/Combobox';
import { Button, ButtonLink, IconButton } from '@/components/ui/Button';
import { Checkbox, Field, FormError, Input, Select } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, DescriptionList, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtRelative } from '@/lib/format';
import { BILLING, DIRECTIONS, LICENSE_TYPES } from '@/lib/labels';
import { ExpiryCell, KeyDisplay, LicenseStatusBadge, SeatsMeter } from './components';
import type { LicenseDetail as Detail } from './types';

function AssignModal({ license, onClose }: { license: Detail; onClose: () => void }) {
  const qc = useQueryClient();
  const { hasModule } = useAuth();
  const [type, setType] = useState<'user' | 'contact' | 'asset' | 'other'>('user');
  const [target, setTarget] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [force, setForce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = license.seats !== null && (license.assignedCount ?? 0) >= license.seats;
  const save = useMutation({
    mutationFn: () =>
      api.post(`/api/licenses/${license.id}/assignments`, {
        assigneeType: type,
        userId: type === 'user' ? target : undefined,
        contactId: type === 'contact' ? target : undefined,
        assetId: type === 'asset' ? target : undefined,
        label: type === 'other' ? label : undefined,
        note: note || undefined,
        force,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['license', license.id] });
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Lizenz zuweisen')}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={type === 'other' ? !label : !target} onClick={() => save.mutate()}>
            {t('Zuweisen')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <Field label={t('Zuweisen an')}>
          {(id) => (
            <Select
              id={id}
              value={type}
              onChange={(e) => {
                setType(e.target.value as typeof type);
                setTarget(null);
              }}
            >
              <option value="user">{t('Benutzer')}</option>
              {hasModule('contacts') && <option value="contact">{t('Ansprechpartner')}</option>}
              {hasModule('assets') && <option value="asset">{t('Gerät')}</option>}
              <option value="other">{t('Freitext (z. B. Abteilung, Standort)')}</option>
            </Select>
          )}
        </Field>
        {type === 'user' && <Field label={t('Benutzer')}>{(id) => <AsyncSelect id={id} url="/api/users/lookup" map={userOption as never} value={target} onChange={(v) => setTarget(v)} />}</Field>}
        {type === 'contact' && <Field label={t('Ansprechpartner')}>{(id) => <AsyncSelect id={id} url="/api/contacts/persons/lookup" map={personOption as never} value={target} onChange={(v) => setTarget(v)} />}</Field>}
        {type === 'asset' && <Field label={t('Gerät')}>{(id) => <AsyncSelect id={id} url="/api/assets/lookup" map={assetOption as never} value={target} onChange={(v) => setTarget(v)} />}</Field>}
        {type === 'other' && <Field label={t('Bezeichnung')}>{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} />}</Field>}
        <Field label={t('Notiz')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {full && <Checkbox label={t('Alle Plätze sind vergeben – trotzdem zuweisen (Überlizenzierung)')} checked={force} onChange={setForce} />}
      </div>
    </Modal>
  );
}

function RenewModal({ license, onClose }: { license: Detail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [months, setMonths] = useState(license.billingCycle === 'monthly' ? 1 : license.billingCycle === 'quarterly' ? 3 : 12);
  const [date, setDate] = useState('');
  const save = useMutation({
    mutationFn: () => api.post(`/api/licenses/${license.id}/renew`, date ? { expiresAt: date } : { months }),
    onSuccess: async () => {
      toast.success(t('Lizenz verlängert.'));
      await qc.invalidateQueries({ queryKey: ['license', license.id] });
      onClose();
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Lizenz verlängern')}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('Verlängern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t('Aktuelles Ablaufdatum')}: <strong>{fmtDate(license.expiresAt)}</strong>
        </p>
        <Field label={t('Verlängern um (Monate)')}>{(id) => <Input id={id} type="number" min={1} value={months} onChange={(e) => setMonths(Number(e.target.value))} disabled={!!date} />}</Field>
        <Field label={t('… oder neues Ablaufdatum')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

export default function LicenseDetailPage() {
  const { id } = useParams();
  const licenseId = Number(id);
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [tab, setTab] = useState<'overview' | 'assignments' | 'activations' | 'files' | 'history'>('overview');
  const [assign, setAssign] = useState(false);
  const [renew, setRenew] = useState(false);
  const { data: l, isLoading, error } = useQuery({ queryKey: ['license', licenseId], queryFn: () => api.get<Detail>(`/api/licenses/${licenseId}`) });
  const { data: fieldDefs = [] } = useCustomFields('license');
  if (isLoading) return <PageLoader />;
  if (!l) return <EmptyState title={errorMessage(error)} />;
  const manage = can('licenses.manage');
  const refresh = () => qc.invalidateQueries({ queryKey: ['license', licenseId] });
  const setStatus = async (status: string) => {
    try {
      await api.patch(`/api/licenses/${l.id}`, { status });
      toast.success(t('Status geändert.'));
      await refresh();
    } catch (e) {
      toast.error(e);
    }
  };
  const activeAssignments = l.assignments.filter((a) => !a.releasedAt);
  const activeActivations = l.activations.filter((a) => !a.deactivatedAt);
  return (
    <div>
      <PageHeader
        back={{ to: '/licenses', label: t('Lizenzen') }}
        icon={<KeyRound className="size-5" />}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {l.productName}
            {l.name && <span className="font-normal text-zinc-500">– {l.name}</span>}
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <LicenseStatusBadge status={l.effectiveStatus} />
            <span>{t(DIRECTIONS[l.direction] ?? l.direction)}</span>·<span>{t(LICENSE_TYPES[l.type] ?? l.type)}</span>
          </span>
        }
        actions={
          manage && (
            <>
              <Button icon={<CalendarPlus className="size-4" />} onClick={() => setRenew(true)}>
                {t('Verlängern')}
              </Button>
              <ButtonLink to={`/licenses/${l.id}/edit`} variant="primary" icon={<Pencil className="size-4" />}>
                {t('Bearbeiten')}
              </ButtonLink>
              <Menu
                trigger={({ onClick }) => (
                  <IconButton label={t('Weitere Aktionen')} onClick={onClick} className="size-9 border border-zinc-300 dark:border-zinc-700">
                    <MoreHorizontal className="size-4" />
                  </IconButton>
                )}
                items={[
                  { label: t('Pausieren'), icon: <Pause className="size-4" />, hidden: l.status !== 'active', onClick: () => void setStatus('suspended') },
                  { label: t('Reaktivieren'), icon: <Play className="size-4" />, hidden: l.status === 'active', onClick: () => void setStatus('active') },
                  { label: t('Als gekündigt markieren'), icon: <Ban className="size-4" />, hidden: l.status === 'cancelled', onClick: () => void setStatus('cancelled') },
                  { label: t('Widerrufen'), icon: <Ban className="size-4" />, hidden: l.direction !== 'outbound' || l.status === 'revoked', danger: true, onClick: () => void setStatus('revoked') },
                  { separator: true, label: '' },
                  {
                    label: t('Löschen'),
                    icon: <Trash2 className="size-4" />,
                    danger: true,
                    onClick: async () => {
                      if (!(await confirm({ title: t('Lizenz löschen?'), message: t('Zuweisungen, Aktivierungen und Anhänge werden ebenfalls gelöscht.'), danger: true, confirmLabel: t('Löschen') }))) return;
                      try {
                        await api.delete(`/api/licenses/${l.id}`);
                        toast.success(t('Gelöscht.'));
                        navigate('/licenses');
                      } catch (e) {
                        toast.error(e);
                      }
                    },
                  },
                ]}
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
          { id: 'assignments', label: t('Zuweisungen'), count: activeAssignments.length, hidden: l.direction === 'outbound' && !l.assignments.length },
          { id: 'activations', label: t('Aktivierungen'), count: activeActivations.length, hidden: l.direction !== 'outbound' },
          { id: 'files', label: t('Anhänge') },
          { id: 'history', label: t('Verlauf') },
        ]}
      />
      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card>
              <CardTitle>{t('Lizenzdaten')}</CardTitle>
              <DescriptionList
                items={[
                  { label: t('Lizenzschlüssel'), value: l.licenseKey ? <KeyDisplay value={l.licenseKey} masked={l.keyMasked} /> : null, wide: true },
                  { label: t('Produkt'), value: <Link className="text-accent-600 hover:underline" to={`/licenses/products/${l.productId}`}>{l.productName}</Link> },
                  { label: t('Hersteller'), value: l.manufacturer },
                  { label: t('Lizenztyp'), value: t(LICENSE_TYPES[l.type] ?? l.type) },
                  { label: l.direction === 'outbound' ? t('Max. Aktivierungen') : t('Plätze'), value: l.direction === 'outbound' ? (l.maxActivations ?? t('unbegrenzt')) : <SeatsMeter used={l.assignedCount ?? 0} total={l.seats} /> },
                  { label: l.direction === 'outbound' ? t('Kunde') : t('Lieferant'), value: l.organizationId ? <Link className="text-accent-600 hover:underline" to={`/contacts/organizations/${l.organizationId}`}>{l.organizationName}</Link> : null },
                  { label: t('Lizenznehmer'), value: [l.holderName, l.holderEmail].filter(Boolean).join(' · ') },
                  { label: t('Ansprechpartner'), value: l.contactId ? <Link className="text-accent-600 hover:underline" to={`/contacts/persons/${l.contactId}`}>{l.contactName}</Link> : null },
                  { label: t('Funktionen'), value: l.features.length ? <div className="flex flex-wrap gap-1">{l.features.map((f) => <Badge key={f} tone="accent">{f}</Badge>)}</div> : null, hidden: l.direction !== 'outbound' },
                  { label: t('Verantwortlich'), value: l.ownerName },
                  { label: t('Schlagwörter'), value: l.tags.length ? <div className="flex flex-wrap gap-1">{l.tags.map((x) => <Badge key={x}>{x}</Badge>)}</div> : null },
                  ...customFieldItems(fieldDefs, l.customFields),
                  { label: t('Notizen'), value: l.notes ? <span className="whitespace-pre-wrap">{l.notes}</span> : null, wide: true },
                ]}
              />
            </Card>
          </div>
          <div className="space-y-6">
            <Card>
              <CardTitle>{t('Laufzeit')}</CardTitle>
              <DescriptionList
                cols={1}
                items={[
                  { label: t('Ablaufdatum'), value: <ExpiryCell license={l} /> },
                  { label: t('Kündigungsfrist bis'), value: l.noticeDeadline ? `${fmtDate(l.noticeDeadline)} (${l.noticePeriodDays} ${t('Tage')})` : null, hidden: !l.noticeDeadline },
                  { label: t('Automatische Verlängerung'), value: l.autoRenew ? t('Ja') : t('Nein') },
                  { label: t('Beginn'), value: fmtDate(l.startDate) },
                  { label: t('Kaufdatum'), value: fmtDate(l.purchaseDate) },
                ]}
              />
            </Card>
            <Card>
              <CardTitle>{t('Kosten')}</CardTitle>
              <DescriptionList
                cols={1}
                items={[
                  { label: t(BILLING[l.billingCycle] ?? l.billingCycle), value: l.cost !== null ? fmtMoney(l.cost, l.currency) : null },
                  { label: t('Kosten pro Jahr'), value: l.annualCost ? fmtMoney(l.annualCost, l.currency) : null, hidden: l.billingCycle === 'once' },
                  { label: t('Bestellnummer'), value: l.orderNumber },
                  { label: t('Rechnungsnummer'), value: l.invoiceNumber },
                  { label: t('Kostenstelle'), value: l.costCenter },
                ]}
              />
            </Card>
            <p className="px-1 text-xs text-zinc-400">
              {t('Angelegt')} {fmtDateTime(l.createdAt)}
              {l.createdByName && ` ${t('von')} ${l.createdByName}`} · {t('geändert')} {fmtRelative(l.updatedAt)}
              {l.updatedByName && ` ${t('von')} ${l.updatedByName}`}
            </p>
          </div>
        </div>
      )}
      {tab === 'assignments' && (
        <Card padded={false}>
          <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
            <SeatsMeter used={l.assignedCount ?? 0} total={l.seats} />
            {manage && (
              <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setAssign(true)}>
                {t('Zuweisen')}
              </Button>
            )}
          </div>
          {l.assignments.length === 0 ? (
            <EmptyState title={t('Noch keine Zuweisungen')} description={t('Weisen Sie die Lizenz Benutzern, Geräten oder Kontakten zu, um die Auslastung zu verfolgen.')} />
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {l.assignments.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Badge tone={a.releasedAt ? 'gray' : 'green'}>{t({ user: 'Benutzer', contact: 'Kontakt', asset: 'Gerät', other: 'Sonstiges' }[a.assigneeType])}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className={a.releasedAt ? 'text-zinc-400 line-through' : 'font-medium'}>{a.displayName}</div>
                    <div className="text-xs text-zinc-500">
                      {[a.detail, a.note].filter(Boolean).join(' · ')} {t('seit')} {fmtDate(a.assignedAt)}
                      {a.releasedAt && ` · ${t('freigegeben')} ${fmtDate(a.releasedAt)}`}
                    </div>
                  </div>
                  {manage && !a.releasedAt && (
                    <IconButton
                      label={t('Zuweisung aufheben')}
                      onClick={() =>
                        void api
                          .delete(`/api/licenses/${l.id}/assignments/${a.id}`)
                          .then(refresh)
                          .catch((e) => toast.error(e))
                      }
                    >
                      <UserMinus className="size-4" />
                    </IconButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {tab === 'activations' && (
        <Card padded={false}>
          {l.activations.length === 0 ? (
            <EmptyState title={t('Noch keine Aktivierungen')} description={t('Aktivierungen entstehen, wenn Ihre Software die Lizenz über die API aktiviert.')} action={<ButtonLink to="/licenses/integration">{t('Zur API-Dokumentation')}</ButtonLink>} />
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-left text-xs text-zinc-500 uppercase dark:bg-zinc-900/60">
                <tr>
                  <th className="px-5 py-2">{t('Gerät')}</th>
                  <th className="px-3 py-2">IP</th>
                  <th className="px-3 py-2">{t('Version')}</th>
                  <th className="px-3 py-2">{t('Aktiviert')}</th>
                  <th className="px-3 py-2">{t('Zuletzt gesehen')}</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {l.activations.map((a) => (
                  <tr key={a.id} className={a.deactivatedAt ? 'text-zinc-400' : ''}>
                    <td className="px-5 py-2">
                      <div className="font-medium">{a.hostname ?? a.machineId}</div>
                      <div className="font-mono text-xs text-zinc-500">{a.machineId}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{a.ip}</td>
                    <td className="px-3 py-2">{a.appVersion}</td>
                    <td className="px-3 py-2">{fmtDateTime(a.activatedAt)}</td>
                    <td className="px-3 py-2">{a.deactivatedAt ? `${t('deaktiviert')} ${fmtDate(a.deactivatedAt)}` : fmtRelative(a.lastSeenAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {!a.deactivatedAt && (can('licenses.issue') || manage) && (
                        <IconButton
                          label={t('Aktivierung aufheben')}
                          onClick={() =>
                            void api
                              .delete(`/api/licenses/${l.id}/activations/${a.id}`)
                              .then(refresh)
                              .catch((e) => toast.error(e))
                          }
                        >
                          <MonitorOff className="size-4" />
                        </IconButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      {tab === 'files' && (
        <Card>
          <Attachments entityType="license" entityId={l.id} canEdit={manage} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <History entityType="license" entityId={l.id} />
        </Card>
      )}
      {assign && <AssignModal license={l} onClose={() => setAssign(false)} />}
      {renew && <RenewModal license={l} onClose={() => setRenew(false)} />}
    </div>
  );
}
