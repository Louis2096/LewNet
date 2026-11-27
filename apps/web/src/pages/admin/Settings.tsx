import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Play, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import type { CustomFieldDef } from '@/components/entity';
import { Button, IconButton } from '@/components/ui/Button';
import { Checkbox, Field, FormError, FormGrid, Input, Select, Switch, TagInput, Textarea } from '@/components/ui/Form';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, EmptyState, PageHeader, PageLoader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

type Values = Record<string, unknown>;

function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get<{ values: Values; mailConfigured: boolean; smtpFromEnv: boolean }>('/api/settings') });
}

/** Holds a local copy of selected settings and saves the changed ones. */
function SettingsForm({ keys, children, values }: { keys: string[]; values: Values; children: (v: Values, set: (k: string, x: unknown) => void) => ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { refresh } = useAuth();
  const [local, setLocal] = useState<Values>(() => Object.fromEntries(keys.map((k) => [k, values[k]])));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.put('/api/settings', Object.fromEntries(keys.filter((k) => JSON.stringify(local[k]) !== JSON.stringify(values[k])).map((k) => [k, local[k]]))),
    onSuccess: async () => {
      toast.success(t('Änderungen gespeichert.'));
      await qc.invalidateQueries({ queryKey: ['settings'] });
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <FormError message={error} />
      {children(local, (k, x) => setLocal((l) => ({ ...l, [k]: x })))}
      <div className="flex justify-end border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {t('Speichern')}
        </Button>
      </div>
    </form>
  );
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));

function GeneralTab({ values }: { values: Values }) {
  return (
    <Card className="max-w-3xl">
      <SettingsForm values={values} keys={['general.siteName', 'general.companyName', 'general.defaultLocale', 'general.accentColor', 'general.loginMessage']}>
        {(v, set) => (
          <>
            <FormGrid>
              <Field label={t('Name der Plattform')} required>
                {(id) => <Input id={id} value={String(v['general.siteName'] ?? '')} onChange={(e) => set('general.siteName', e.target.value)} />}
              </Field>
              <Field label={t('Firmenname')}>{(id) => <Input id={id} value={String(v['general.companyName'] ?? '')} onChange={(e) => set('general.companyName', e.target.value)} />}</Field>
              <Field label={t('Standardsprache')}>
                {(id) => (
                  <Select id={id} value={String(v['general.defaultLocale'])} onChange={(e) => set('general.defaultLocale', e.target.value)}>
                    <option value="de">Deutsch</option>
                    <option value="en">English (teilweise übersetzt)</option>
                  </Select>
                )}
              </Field>
              <Field label={t('Akzentfarbe')} hint={t('Farbe für Schaltflächen, Links und Markierungen')}>
                {(id) => (
                  <div className="flex items-center gap-2">
                    <input id={id} type="color" className="h-9 w-14 cursor-pointer rounded border border-zinc-300 bg-white dark:border-zinc-700" value={String(v['general.accentColor'])} onChange={(e) => set('general.accentColor', e.target.value)} />
                    <Input value={String(v['general.accentColor'])} onChange={(e) => set('general.accentColor', e.target.value)} className="font-mono" />
                  </div>
                )}
              </Field>
            </FormGrid>
            <Field label={t('Hinweis auf der Anmeldeseite')}>{(id) => <Textarea id={id} rows={2} value={String(v['general.loginMessage'] ?? '')} onChange={(e) => set('general.loginMessage', e.target.value)} />}</Field>
          </>
        )}
      </SettingsForm>
    </Card>
  );
}

function SecurityTab({ values }: { values: Values }) {
  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Array<{ key: string; name: string }>>('/api/roles') });
  const keys = ['auth.registration', 'auth.defaultRole', 'security.passwordMinLength', 'security.sessionHours', 'security.rememberDays', 'security.maxFailedLogins', 'security.lockMinutes'];
  return (
    <Card className="max-w-3xl">
      <SettingsForm values={values} keys={keys}>
        {(v, set) => (
          <FormGrid>
            <Field label={t('Registrierung')} hint={t('Offen: Jeder kann ein Konto anlegen. Sonst nur per Einladung.')}>
              {(id) => (
                <Select id={id} value={String(v['auth.registration'])} onChange={(e) => set('auth.registration', e.target.value)}>
                  <option value="disabled">{t('Nur per Einladung')}</option>
                  <option value="open">{t('Offen')}</option>
                </Select>
              )}
            </Field>
            <Field label={t('Rolle für neue Konten')}>
              {(id) => (
                <Select id={id} value={String(v['auth.defaultRole'])} onChange={(e) => set('auth.defaultRole', e.target.value)}>
                  {roles.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Minimale Passwortlänge')}>{(id) => <Input id={id} type="number" min={6} max={128} value={num(v['security.passwordMinLength'])} onChange={(e) => set('security.passwordMinLength', Number(e.target.value))} />}</Field>
            <Field label={t('Sitzungsdauer ohne Aktivität (Stunden)')}>{(id) => <Input id={id} type="number" min={1} value={num(v['security.sessionHours'])} onChange={(e) => set('security.sessionHours', Number(e.target.value))} />}</Field>
            <Field label={t('„Angemeldet bleiben“ (Tage)')}>{(id) => <Input id={id} type="number" min={1} value={num(v['security.rememberDays'])} onChange={(e) => set('security.rememberDays', Number(e.target.value))} />}</Field>
            <Field label={t('Sperre nach Fehlversuchen')}>{(id) => <Input id={id} type="number" min={3} value={num(v['security.maxFailedLogins'])} onChange={(e) => set('security.maxFailedLogins', Number(e.target.value))} />}</Field>
            <Field label={t('Sperrdauer (Minuten)')}>{(id) => <Input id={id} type="number" min={1} value={num(v['security.lockMinutes'])} onChange={(e) => set('security.lockMinutes', Number(e.target.value))} />}</Field>
          </FormGrid>
        )}
      </SettingsForm>
    </Card>
  );
}

function MailTab({ values, envSmtp, configured }: { values: Values; envSmtp: boolean; configured: boolean }) {
  const toast = useToast();
  const [to, setTo] = useState('');
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; message: string }>('/api/settings/mail/test', { to: to || undefined }),
    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
    onError: (e) => toast.error(e),
  });
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-[1fr_20rem]">
      <Card>
        {envSmtp && <div className="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{t('Der SMTP-Server ist über Umgebungsvariablen konfiguriert; diese Werte haben Vorrang.')}</div>}
        <SettingsForm values={values} keys={['mail.host', 'mail.port', 'mail.secure', 'mail.user', 'mail.password', 'mail.from']}>
          {(v, set) => (
            <FormGrid>
              <Field label={t('SMTP-Server')}>{(id) => <Input id={id} value={String(v['mail.host'] ?? '')} onChange={(e) => set('mail.host', e.target.value)} placeholder="smtp.example.com" />}</Field>
              <Field label={t('Port')}>{(id) => <Input id={id} type="number" value={num(v['mail.port'])} onChange={(e) => set('mail.port', Number(e.target.value))} />}</Field>
              <Field label={t('Benutzer')}>{(id) => <Input id={id} value={String(v['mail.user'] ?? '')} onChange={(e) => set('mail.user', e.target.value)} autoComplete="off" />}</Field>
              <Field label={t('Passwort')}>{(id) => <Input id={id} type="password" value={String(v['mail.password'] ?? '')} onChange={(e) => set('mail.password', e.target.value)} autoComplete="new-password" />}</Field>
              <Field label={t('Absender')} hint='z. B. "LewNet <noreply@firma.de>"'>
                {(id) => <Input id={id} value={String(v['mail.from'] ?? '')} onChange={(e) => set('mail.from', e.target.value)} />}
              </Field>
              <div className="flex items-end pb-2">
                <Checkbox label={t('TLS/SSL (meist Port 465)')} checked={v['mail.secure'] === true} onChange={(c) => set('mail.secure', c)} />
              </div>
            </FormGrid>
          )}
        </SettingsForm>
      </Card>
      <Card>
        <CardTitle actions={configured ? <Badge tone="green">{t('Konfiguriert')}</Badge> : <Badge tone="yellow">{t('Nicht konfiguriert')}</Badge>}>{t('Test')}</CardTitle>
        <p className="mb-3 text-sm text-zinc-500">{t('Ohne SMTP-Server werden E-Mails nur im Server-Log ausgegeben.')}</p>
        <Field label={t('Empfänger (optional)')}>{(id) => <Input id={id} type="email" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Button className="mt-3 w-full" icon={<Send className="size-4" />} loading={test.isPending} onClick={() => test.mutate()}>
          {t('Test-E-Mail senden')}
        </Button>
      </Card>
    </div>
  );
}

interface ModuleRow {
  id: string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  available: boolean;
  locked: boolean;
}

function ModulesTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { refresh } = useAuth();
  const { data = [] } = useQuery({ queryKey: ['modules'], queryFn: () => api.get<ModuleRow[]>('/api/settings/modules') });
  const toggle = async (id: string, on: boolean) => {
    const enabled = data.filter((m) => (m.id === id ? on : m.enabled)).map((m) => m.id);
    try {
      await api.put('/api/settings/modules', { enabled });
      await qc.invalidateQueries({ queryKey: ['modules'] });
      await refresh();
      toast.success(on ? t('Modul aktiviert.') : t('Modul deaktiviert.'));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="grid max-w-4xl gap-4 sm:grid-cols-2">
      {data.map((m) => (
        <Card key={m.id}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold">{m.name}</div>
              <div className="mt-0.5 text-sm text-zinc-500">{m.description}</div>
              <div className="mt-2 text-xs text-zinc-400">
                {m.id} · v{m.version}
              </div>
            </div>
            <Switch checked={m.enabled} disabled={m.locked || !m.available} onChange={(c) => void toggle(m.id, c)} />
          </div>
          {m.locked && <p className="mt-3 text-xs text-amber-700">{t('Über die Umgebungsvariable MODULES festgelegt.')}</p>}
        </Card>
      ))}
    </div>
  );
}

const FIELD_TYPES: Record<string, string> = { text: 'Text', textarea: 'Mehrzeiliger Text', number: 'Zahl', date: 'Datum', boolean: 'Ja/Nein', select: 'Auswahlliste', url: 'Link (URL)', email: 'E-Mail' };

function FieldEditor({ field, entityType, onClose }: { field: CustomFieldDef | null; entityType: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState(field?.label ?? '');
  const [key, setKey] = useState(field?.key ?? '');
  const [type, setType] = useState<CustomFieldDef['type']>(field?.type ?? 'text');
  const [options, setOptions] = useState<string[]>(field?.options ?? []);
  const [required, setRequired] = useState(field?.required ?? false);
  const [showInList, setShowInList] = useState(field?.showInList ?? false);
  const [helpText, setHelpText] = useState(field?.helpText ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!field)
      setKey(
        label
          .toLowerCase()
          .replace(/ä/g, 'ae')
          .replace(/ö/g, 'oe')
          .replace(/ü/g, 'ue')
          .replace(/ß/g, 'ss')
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .replace(/^(\d)/, 'f_$1')
          .slice(0, 60),
      );
  }, [label, field]);
  const save = useMutation({
    mutationFn: () =>
      field
        ? api.patch(`/api/custom-fields/${field.id}`, { label, options, required, showInList, helpText: helpText || null })
        : api.post('/api/custom-fields', { entityType, key, label, type, options, required, showInList, helpText: helpText || null }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['custom-fields'] });
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={field ? t('Zusatzfeld bearbeiten') : t('Neues Zusatzfeld')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={!label || !key} onClick={() => save.mutate()}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <FormGrid>
          <Field label={t('Bezeichnung')} required>
            {(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} />}
          </Field>
          <Field label={t('Schlüssel')} hint={t('Technischer Name für API und Import')}>
            {(id) => <Input id={id} value={key} disabled={!!field} onChange={(e) => setKey(e.target.value)} className="font-mono" />}
          </Field>
          <Field label={t('Feldtyp')}>
            {(id) => (
              <Select id={id} value={type} disabled={!!field} onChange={(e) => setType(e.target.value as CustomFieldDef['type'])}>
                {Object.entries(FIELD_TYPES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Hilfetext')}>{(id) => <Input id={id} value={helpText} onChange={(e) => setHelpText(e.target.value)} />}</Field>
        </FormGrid>
        {type === 'select' && <Field label={t('Optionen')}>{() => <TagInput value={options} onChange={setOptions} placeholder={t('Option eingeben und Enter drücken')} />}</Field>}
        <div className="flex flex-wrap gap-6">
          <Checkbox label={t('Pflichtfeld')} checked={required} onChange={setRequired} />
          <Checkbox label={t('In Listen anzeigen')} checked={showInList} onChange={setShowInList} />
        </div>
      </div>
    </Modal>
  );
}

function CustomFieldsTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: entities = [] } = useQuery({ queryKey: ['custom-field-entities'], queryFn: () => api.get<Array<{ type: string; label: string }>>('/api/custom-fields/entities') });
  const { data: fields = [] } = useQuery({ queryKey: ['custom-fields', 'all'], queryFn: () => api.get<CustomFieldDef[]>('/api/custom-fields') });
  const [editing, setEditing] = useState<{ field: CustomFieldDef | null; entityType: string } | null>(null);
  return (
    <div className="max-w-4xl space-y-5">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Ergänzen Sie Lizenzen, Geräte und Kontakte um eigene Felder – z. B. Vertragsnummer, Abteilung oder Ansprechpartner beim Hersteller.')}</p>
      {entities.map((e) => {
        const list = fields.filter((f) => f.entityType === e.type);
        return (
          <Card key={e.type}>
            <CardTitle actions={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing({ field: null, entityType: e.type })}>{t('Feld hinzufügen')}</Button>}>{e.label}</CardTitle>
            {list.length === 0 ? (
              <p className="text-sm text-zinc-400">{t('Keine Zusatzfelder.')}</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {list.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">
                        {f.label} {f.required && <span className="text-red-500">*</span>}
                      </div>
                      <div className="text-xs text-zinc-500">
                        {t(FIELD_TYPES[f.type] ?? f.type)} · <code>{f.key}</code>
                        {f.type === 'select' && ` · ${f.options.join(', ')}`}
                      </div>
                    </div>
                    {f.showInList && <Badge>{t('in Liste')}</Badge>}
                    <IconButton label={t('Bearbeiten')} onClick={() => setEditing({ field: f, entityType: e.type })}>
                      <Pencil className="size-4" />
                    </IconButton>
                    <IconButton
                      label={t('Löschen')}
                      onClick={async () => {
                        if (!(await confirm({ title: t('Zusatzfeld löschen?'), message: t('Bereits gespeicherte Werte werden nicht mehr angezeigt.'), danger: true, confirmLabel: t('Löschen') }))) return;
                        await api.delete(`/api/custom-fields/${f.id}`);
                        await qc.invalidateQueries({ queryKey: ['custom-fields'] });
                      }}
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );
      })}
      {editing && <FieldEditor field={editing.field} entityType={editing.entityType} onClose={() => setEditing(null)} />}
    </div>
  );
}

function LicensesTab({ values }: { values: Values }) {
  const [preview, setPreview] = useState<string[]>([]);
  const keys = ['licenses.reminderDays', 'licenses.expiringDays', 'licenses.keyTemplate', 'licenses.defaultCurrency', 'licenses.tokenValidityDays', 'licenses.publicApi'];
  return (
    <Card className="max-w-3xl">
      <SettingsForm values={values} keys={keys}>
        {(v, set) => (
          <>
            <FormGrid>
              <Field label={t('Erinnerungen (Tage vorher)')} hint={t('Benachrichtigung vor Ablauf bzw. Kündigungsfrist')}>
                {() => (
                  <TagInput
                    value={((v['licenses.reminderDays'] as number[]) ?? []).map(String)}
                    onChange={(tags) => set('licenses.reminderDays', tags.map(Number).filter((n) => Number.isFinite(n) && n >= 0))}
                  />
                )}
              </Field>
              <Field label={t('„Läuft bald ab“ ab (Tage)')}>{(id) => <Input id={id} type="number" value={num(v['licenses.expiringDays'])} onChange={(e) => set('licenses.expiringDays', Number(e.target.value))} />}</Field>
              <Field label={t('Standard-Währung')}>{(id) => <Input id={id} value={String(v['licenses.defaultCurrency'])} maxLength={3} onChange={(e) => set('licenses.defaultCurrency', e.target.value.toUpperCase())} />}</Field>
              <Field label={t('Offline-Gültigkeit signierter Tokens (Tage)')}>{(id) => <Input id={id} type="number" value={num(v['licenses.tokenValidityDays'])} onChange={(e) => set('licenses.tokenValidityDays', Number(e.target.value))} />}</Field>
            </FormGrid>
            <Field label={t('Vorlage für Lizenzschlüssel')} hint={t('X = Buchstabe/Ziffer, A = Buchstabe, 9 = Ziffer, alles andere wird übernommen')}>
              {(id) => (
                <div className="flex gap-2">
                  <Input id={id} className="font-mono" value={String(v['licenses.keyTemplate'])} onChange={(e) => set('licenses.keyTemplate', e.target.value)} />
                  <Button onClick={() => void api.post<{ keys: string[] }>('/api/licenses/keys/preview', { template: v['licenses.keyTemplate'], count: 3 }).then((r) => setPreview(r.keys))}>{t('Vorschau')}</Button>
                </div>
              )}
            </Field>
            {preview.length > 0 && (
              <div className="rounded-md bg-zinc-50 p-3 font-mono text-sm dark:bg-zinc-800">
                {preview.map((k) => (
                  <div key={k}>{k}</div>
                ))}
              </div>
            )}
            <Switch label={t('Öffentliche Lizenzprüfungs-API aktivieren (/api/public/licenses)')} checked={v['licenses.publicApi'] === true} onChange={(c) => set('licenses.publicApi', c)} />
          </>
        )}
      </SettingsForm>
    </Card>
  );
}

function AssetsTab({ values }: { values: Values }) {
  return (
    <Card className="max-w-3xl">
      <SettingsForm values={values} keys={['assets.warrantyReminderDays']}>
        {(v, set) => (
          <Field label={t('Erinnerung vor Garantieende (Tage)')}>{(id) => <Input id={id} type="number" value={num(v['assets.warrantyReminderDays'])} onChange={(e) => set('assets.warrantyReminderDays', Number(e.target.value))} />}</Field>
        )}
      </SettingsForm>
    </Card>
  );
}

interface Job {
  name: string;
  description?: string;
  intervalMinutes: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastMessage: string | null;
  running: boolean;
}

function JobsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data = [] } = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/api/system/jobs'), refetchInterval: 10_000 });
  const run = async (name: string) => {
    try {
      const r = await api.post<{ status: string; message: string | null }>(`/api/system/jobs/${encodeURIComponent(name)}/run`);
      if (r.status === 'ok') toast.success(r.message ?? t('Erledigt.'));
      else toast.error(r.message ?? r.status);
      await qc.invalidateQueries({ queryKey: ['jobs'] });
    } catch (e) {
      toast.error(e);
    }
  };
  if (!data.length) return <EmptyState title={t('Keine Aufgaben')} />;
  return (
    <Card padded={false} className="max-w-4xl">
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {data.map((j) => (
          <li key={j.name} className="flex items-center gap-4 px-5 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{j.description ?? j.name}</div>
              <div className="text-xs text-zinc-500">
                <code>{j.name}</code> · {t('alle {n} Minuten', { n: j.intervalMinutes })} · {j.lastRunAt ? `${t('zuletzt')} ${fmtDateTime(j.lastRunAt)}` : t('noch nicht ausgeführt')}
              </div>
              {j.lastMessage && <div className="mt-0.5 text-xs text-zinc-500">{j.lastMessage}</div>}
            </div>
            {j.lastStatus && <Badge tone={j.lastStatus === 'ok' ? 'green' : 'red'}>{j.lastStatus === 'ok' ? 'OK' : t('Fehler')}</Badge>}
            <Button size="sm" icon={<Play className="size-3.5" />} loading={j.running} onClick={() => void run(j.name)}>
              {t('Jetzt ausführen')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

type TabId = 'general' | 'security' | 'mail' | 'modules' | 'fields' | 'licenses' | 'assets' | 'jobs';

export default function SettingsPage() {
  const { data, isLoading } = useSettings();
  const { hasModule } = useAuth();
  const [tab, setTab] = useState<TabId>('general');
  if (isLoading || !data) return <PageLoader />;
  return (
    <div>
      <PageHeader title={t('Einstellungen')} subtitle={t('System, Sicherheit, Module und Erweiterungen konfigurieren')} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'general', label: t('Allgemein') },
          { id: 'security', label: t('Anmeldung & Sicherheit') },
          { id: 'mail', label: t('E-Mail') },
          { id: 'modules', label: t('Module') },
          { id: 'fields', label: t('Zusatzfelder') },
          { id: 'licenses', label: t('Lizenzen'), hidden: !hasModule('licenses') },
          { id: 'assets', label: t('Inventar'), hidden: !hasModule('assets') },
          { id: 'jobs', label: t('Aufgaben') },
        ]}
      />
      {tab === 'general' && <GeneralTab values={data.values} />}
      {tab === 'security' && <SecurityTab values={data.values} />}
      {tab === 'mail' && <MailTab values={data.values} envSmtp={data.smtpFromEnv} configured={data.mailConfigured} />}
      {tab === 'modules' && <ModulesTab />}
      {tab === 'fields' && <CustomFieldsTab />}
      {tab === 'licenses' && <LicensesTab values={data.values} />}
      {tab === 'assets' && <AssetsTab values={data.values} />}
      {tab === 'jobs' && <JobsTab />}
    </div>
  );
}
