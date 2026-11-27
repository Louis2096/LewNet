import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Laptop, LogOut, Plus, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, FormError, FormGrid, Input, Select } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { Badge, Card, CardTitle, EmptyState, PageHeader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t, useI18n } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { copyText } from '@/lib/utils';

function GeneralTab() {
  const { user, refresh } = useAuth();
  const { setLocale } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(user!.name);
  const [email, setEmail] = useState(user!.email);
  const [currentPassword, setCurrentPassword] = useState('');
  const [locale, setLoc] = useState(user!.locale);
  const [theme, setTheme] = useState(user!.theme);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch('/api/profile', { name, email, locale, theme, currentPassword: currentPassword || undefined }),
    onSuccess: async () => {
      localStorage.setItem('lewnet.theme', theme);
      toast.success(t('Änderungen gespeichert.'));
      setCurrentPassword('');
      await refresh();
      setLocale(locale);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Card className="max-w-2xl">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          save.mutate();
        }}
      >
        <FormError message={error} />
        <FormGrid>
          <Field label={t('Name')} required>
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}
          </Field>
          <Field label={t('E-Mail')} required>
            {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
          </Field>
          {email !== user!.email && (
            <Field label={t('Aktuelles Passwort')} hint={t('Zur Bestätigung der neuen E-Mail-Adresse')} className="sm:col-span-2">
              {(id) => <Input id={id} type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />}
            </Field>
          )}
          <Field label={t('Sprache')}>
            {(id) => (
              <Select id={id} value={locale} onChange={(e) => setLoc(e.target.value as 'de' | 'en')}>
                <option value="de">Deutsch</option>
                <option value="en">English (teilweise übersetzt)</option>
              </Select>
            )}
          </Field>
          <Field label={t('Design')}>
            {(id) => (
              <Select id={id} value={theme} onChange={(e) => setTheme(e.target.value as 'system' | 'light' | 'dark')}>
                <option value="system">{t('Wie System')}</option>
                <option value="light">{t('Hell')}</option>
                <option value="dark">{t('Dunkel')}</option>
              </Select>
            )}
          </Field>
        </FormGrid>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={save.isPending}>
            {t('Speichern')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PasswordCard() {
  const toast = useToast();
  const { system } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.post('/api/profile/password', { currentPassword: current, newPassword: next }),
    onSuccess: () => {
      toast.success(t('Passwort geändert. Andere Sitzungen wurden abgemeldet.'));
      setCurrent('');
      setNext('');
      setRepeat('');
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const mismatch = repeat !== '' && repeat !== next;
  return (
    <Card>
      <CardTitle>{t('Passwort ändern')}</CardTitle>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          save.mutate();
        }}
      >
        <FormError message={error} />
        <Field label={t('Aktuelles Passwort')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />}</Field>
        <FormGrid>
          <Field label={t('Neues Passwort')} hint={t('Mindestens {n} Zeichen', { n: system?.passwordMinLength ?? 10 })}>
            {(id) => <Input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />}
          </Field>
          <Field label={t('Passwort wiederholen')} error={mismatch ? t('Die Passwörter stimmen nicht überein.') : undefined}>
            {(id) => <Input id={id} type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required invalid={mismatch} />}
          </Field>
        </FormGrid>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={mismatch || !next}>
            {t('Passwort ändern')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const toast = useToast();
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Bewahren Sie diese Wiederherstellungscodes sicher auf. Jeder Code kann einmal verwendet werden, falls Sie keinen Zugriff auf Ihre Authenticator-App haben.')}</p>
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-zinc-50 p-4 font-mono text-sm dark:bg-zinc-800">
        {codes.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      <Button size="sm" icon={<Copy className="size-4" />} onClick={() => void copyText(codes.join('\n')).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
        {t('Kopieren')}
      </Button>
    </div>
  );
}

function TwoFactorCard() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'disable' | 'regenerate' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useMutation({ mutationFn: () => api.post<{ secret: string; qrDataUrl: string }>('/api/profile/2fa/setup'), onSuccess: setSetup, onError: (e) => toast.error(e) });
  const enable = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/api/profile/2fa/enable', { code }),
    onSuccess: async (r) => {
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const confirmPassword = useMutation({
    mutationFn: () => api.post<{ recoveryCodes?: string[] }>(mode === 'disable' ? '/api/profile/2fa/disable' : '/api/profile/2fa/recovery-codes', { password }),
    onSuccess: async (r) => {
      if (r.recoveryCodes) setCodes(r.recoveryCodes);
      else toast.success(t('Zwei-Faktor-Authentifizierung deaktiviert.'));
      setMode(null);
      setPassword('');
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Card>
      <CardTitle actions={user?.totpEnabled ? <Badge tone="green">{t('Aktiv')}</Badge> : <Badge>{t('Nicht aktiv')}</Badge>}>{t('Zwei-Faktor-Authentifizierung')}</CardTitle>
      <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
        {t('Schützen Sie Ihr Konto zusätzlich mit einem Einmalcode aus einer Authenticator-App (z. B. Microsoft Authenticator, Google Authenticator, 1Password).')}
      </p>
      {user?.totpEnabled ? (
        <div className="flex flex-wrap gap-2">
          <Button icon={<KeyRound className="size-4" />} onClick={() => setMode('regenerate')}>
            {t('Neue Wiederherstellungscodes')}
          </Button>
          <Button variant="danger" icon={<ShieldOff className="size-4" />} onClick={() => setMode('disable')}>
            {t('Deaktivieren')}
          </Button>
        </div>
      ) : (
        <Button variant="primary" icon={<ShieldCheck className="size-4" />} loading={start.isPending} onClick={() => start.mutate()}>
          {t('Einrichten')}
        </Button>
      )}
      <Modal open={!!setup} onClose={() => setSetup(null)} title={t('Authenticator-App verbinden')} size="sm">
        {setup && (
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setError(null);
              enable.mutate();
            }}
          >
            <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Scannen Sie den QR-Code mit Ihrer App und geben Sie den angezeigten Code ein.')}</p>
            <img src={setup.qrDataUrl} alt="QR-Code" className="mx-auto size-48 rounded-lg bg-white p-2" />
            <div className="text-center">
              <div className="text-xs text-zinc-500">{t('Oder Schlüssel manuell eingeben:')}</div>
              <code className="text-sm break-all">{setup.secret}</code>
            </div>
            <FormError message={error} />
            <Field label={t('Bestätigungscode')}>
              {(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="text-center font-mono tracking-widest" required />}
            </Field>
            <Button type="submit" variant="primary" className="w-full" loading={enable.isPending}>
              {t('Aktivieren')}
            </Button>
          </form>
        )}
      </Modal>
      <Modal open={!!codes} onClose={() => setCodes(null)} title={t('Wiederherstellungscodes')} size="sm" footer={<Button variant="primary" onClick={() => setCodes(null)}>{t('Ich habe die Codes gesichert')}</Button>}>
        {codes && <RecoveryCodes codes={codes} />}
      </Modal>
      <Modal open={!!mode} onClose={() => setMode(null)} title={mode === 'disable' ? t('2FA deaktivieren') : t('Neue Wiederherstellungscodes')} size="sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            confirmPassword.mutate();
          }}
        >
          <FormError message={error} />
          <Field label={t('Passwort zur Bestätigung')}>{(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
          <Button type="submit" variant={mode === 'disable' ? 'danger' : 'primary'} className="w-full" loading={confirmPassword.isPending}>
            {t('Bestätigen')}
          </Button>
        </form>
      </Modal>
    </Card>
  );
}

interface Session {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

function describeAgent(ua: string | null): string {
  if (!ua) return t('Unbekanntes Gerät');
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' · ');
}

function SessionsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data = [] } = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<Session[]>('/api/profile/sessions') });
  const revoke = async (id?: string) => {
    try {
      await api.delete(id ? `/api/profile/sessions/${id}` : '/api/profile/sessions');
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      toast.success(t('Sitzung(en) abgemeldet.'));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <Card className="max-w-3xl">
      <CardTitle actions={<Button size="sm" icon={<LogOut className="size-4" />} onClick={() => void revoke()} disabled={data.length < 2}>{t('Alle anderen abmelden')}</Button>}>{t('Aktive Sitzungen')}</CardTitle>
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {data.map((s) => (
          <li key={s.id} className="flex items-center gap-3 py-3">
            <Laptop className="size-5 text-zinc-400" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                {describeAgent(s.userAgent)}
                {s.current && <Badge tone="green">{t('Diese Sitzung')}</Badge>}
              </div>
              <div className="text-xs text-zinc-500">
                {s.ip ?? '–'} · {t('zuletzt aktiv')} {fmtRelative(s.lastSeenAt)} · {t('angemeldet seit')} {fmtDateTime(s.createdAt)}
              </div>
            </div>
            {!s.current && (
              <IconButton label={t('Abmelden')} onClick={() => void revoke(s.id)}>
                <LogOut className="size-4" />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface Token {
  id: number;
  name: string;
  prefix: string;
  permissions: string[] | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

function TokensTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { permissions } = useAuth();
  const { data = [] } = useQuery({ queryKey: ['tokens'], queryFn: () => api.get<Token[]>('/api/profile/tokens') });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [scope, setScope] = useState<string>('');
  const [created, setCreated] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      api.post<{ token: string }>('/api/profile/tokens', {
        name,
        expiresInDays: days ? Number(days) : null,
        permissions: scope ? scope.split(',').map((s) => s.trim()).filter(Boolean) : null,
      }),
    onSuccess: async (r) => {
      setCreated(r.token);
      setOpen(false);
      setName('');
      await qc.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: (e) => toast.error(e),
  });
  const remove = async (id: number) => {
    await api.delete(`/api/profile/tokens/${id}`).catch((e) => toast.error(e));
    await qc.invalidateQueries({ queryKey: ['tokens'] });
  };
  return (
    <Card className="max-w-3xl">
      <CardTitle actions={<Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>{t('Neues Token')}</Button>}>{t('API-Tokens')}</CardTitle>
      <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
        {t('Mit API-Tokens greifen Skripte und andere Programme auf die REST-API zu (Header „Authorization: Bearer <Token>“). Ein Token hat höchstens Ihre eigenen Berechtigungen.')}
      </p>
      {data.length === 0 ? (
        <EmptyState title={t('Noch keine API-Tokens')} />
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {data.map((tok) => (
            <li key={tok.id} className="flex items-center gap-3 py-3">
              <KeyRound className="size-5 text-zinc-400" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">
                  {tok.name} <code className="ml-1 text-xs text-zinc-500">{tok.prefix}…</code>
                </div>
                <div className="text-xs text-zinc-500">
                  {tok.permissions ? tok.permissions.join(', ') : t('alle eigenen Berechtigungen')} · {tok.lastUsedAt ? `${t('zuletzt genutzt')} ${fmtRelative(tok.lastUsedAt)}` : t('noch nie genutzt')}
                  {tok.expiresAt && ` · ${t('läuft ab')} ${fmtDateTime(tok.expiresAt)}`}
                </div>
              </div>
              <IconButton label={t('Löschen')} onClick={() => void remove(tok.id)}>
                <Trash2 className="size-4" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Neues API-Token')}
        size="sm"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('Abbrechen')}</Button>
            <Button variant="primary" loading={create.isPending} disabled={!name} onClick={() => create.mutate()}>
              {t('Erstellen')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t('Bezeichnung')} required>
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Lizenz-Sync" />}
          </Field>
          <Field label={t('Gültigkeit')}>
            {(id) => (
              <Select id={id} value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="30">30 {t('Tage')}</option>
                <option value="90">90 {t('Tage')}</option>
                <option value="365">1 {t('Jahr')}</option>
                <option value="">{t('Unbegrenzt')}</option>
              </Select>
            )}
          </Field>
          <Field label={t('Berechtigungen einschränken (optional)')} hint={t('Kommagetrennt, z. B. licenses.view, licenses.manage. Leer = alle eigenen.')}>
            {(id) => <Input id={id} value={scope} onChange={(e) => setScope(e.target.value)} list="perm-list" />}
          </Field>
          <datalist id="perm-list">
            {permissions.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
      </Modal>
      <Modal open={!!created} onClose={() => setCreated(null)} title={t('Token erstellt')} size="sm" footer={<Button variant="primary" onClick={() => setCreated(null)}>{t('Fertig')}</Button>}>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">{t('Kopieren Sie das Token jetzt – es wird aus Sicherheitsgründen nicht erneut angezeigt.')}</p>
        <div className="flex items-center gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-800">
          <code className="min-w-0 flex-1 text-sm break-all">{created}</code>
          <IconButton label={t('Kopieren')} onClick={() => created && void copyText(created).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
            <Copy className="size-4" />
          </IconButton>
        </div>
      </Modal>
    </Card>
  );
}

export default function ProfilePage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'general' | 'security' | 'sessions' | 'tokens'>('general');
  return (
    <div>
      <PageHeader title={t('Profil')} subtitle={`${user?.email} · ${user?.roles.map((r) => r.name).join(', ')}`} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'general', label: t('Allgemein') },
          { id: 'security', label: t('Sicherheit') },
          { id: 'sessions', label: t('Sitzungen') },
          { id: 'tokens', label: t('API-Tokens') },
        ]}
      />
      {tab === 'general' && <GeneralTab />}
      {tab === 'security' && (
        <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
          <PasswordCard />
          <TwoFactorCard />
        </div>
      )}
      {tab === 'sessions' && <SessionsTab />}
      {tab === 'tokens' && <TokensTab />}
    </div>
  );
}
