import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, FormError, Input } from '@/components/ui/Form';
import { PageLoader } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api, ApiError, errorMessage } from '@/lib/api';

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { system } = useAuth();
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-gradient-to-br from-accent-50 via-zinc-50 to-zinc-100 px-4 py-12 dark:from-zinc-950 dark:via-zinc-950 dark:to-accent-950/40">
      <div className="mb-8 flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-accent-600 text-lg font-bold text-white shadow-md">{(system?.siteName ?? 'L').slice(0, 1)}</span>
        <div>
          <div className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">{system?.siteName ?? 'LewNet'}</div>
          {system?.companyName && <div className="text-xs text-zinc-500">{system.companyName}</div>}
        </div>
      </div>
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-8 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-6 text-sm text-zinc-500">{footer}</div>}
    </div>
  );
}

function usePasswordPair() {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const { system } = useAuth();
  const min = system?.passwordMinLength ?? 10;
  const error = repeat && password !== repeat ? t('Die Passwörter stimmen nicht überein.') : undefined;
  const fields = (
    <>
      <Field label={t('Neues Passwort')} hint={t('Mindestens {n} Zeichen', { n: min })} required>
        {(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={min} required />}
      </Field>
      <Field label={t('Passwort wiederholen')} error={error} required>
        {(id) => <Input id={id} type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} invalid={!!error} required />}
      </Field>
    </>
  );
  return { password, valid: password.length >= min && password === repeat, fields };
}

export function LoginPage() {
  const { user, system, refresh, loading } = useAuth();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = sp.get('next') || '/';

  if (loading || !system) return <PageLoader />;
  if (system.needsSetup) return <Navigate to="/setup" replace />;
  if (user) return <Navigate to={next.startsWith('/') ? next : '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!mfa) {
        const res = await api.post<{ mfaRequired: boolean }>('/api/auth/login', { email, password, remember });
        if (res.mfaRequired) {
          setMfa(true);
          return;
        }
      } else {
        await api.post('/api/auth/mfa', { code });
      }
      qc.clear();
      await refresh();
      navigate(next.startsWith('/') ? next : '/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.status === 401 && mfa) setMfa(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={mfa ? t('Zwei-Faktor-Anmeldung') : t('Anmelden')}
      subtitle={mfa ? t('Code aus Ihrer Authenticator-App oder ein Wiederherstellungscode') : system.loginMessage || t('Melden Sie sich mit Ihrem Konto an.')}
      footer={
        system.registration === 'open' && !mfa ? (
          <>
            {t('Noch kein Konto?')}{' '}
            <Link to="/register" className="font-medium text-accent-600 hover:underline">
              {t('Konto erstellen')}
            </Link>
          </>
        ) : undefined
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        {!mfa ? (
          <>
            <Field label={t('E-Mail')}>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
            <Field label={t('Passwort')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
            <div className="flex items-center justify-between">
              <Checkbox label={t('Angemeldet bleiben')} checked={remember} onChange={setRemember} />
              <Link to="/forgot-password" className="text-sm font-medium text-accent-600 hover:underline">
                {t('Passwort vergessen?')}
              </Link>
            </div>
          </>
        ) : (
          <Field label={t('Bestätigungscode')}>
            {(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus className="text-center font-mono text-lg tracking-widest" placeholder="123456" />}
          </Field>
        )}
        <Button type="submit" variant="primary" className="w-full" loading={busy} icon={mfa ? <ShieldCheck className="size-4" /> : <KeyRound className="size-4" />}>
          {mfa ? t('Bestätigen') : t('Anmelden')}
        </Button>
        {mfa && (
          <button type="button" className="w-full text-center text-sm text-zinc-500 hover:underline" onClick={() => setMfa(false)}>
            {t('Zurück')}
          </button>
        )}
      </form>
    </AuthShell>
  );
}

export function SetupPage() {
  const { system, refresh, user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [siteName, setSiteName] = useState('LewNet');
  const [companyName, setCompanyName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const pw = usePasswordPair();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!system) return <PageLoader />;
  if (!system.needsSetup) return <Navigate to={user ? '/' : '/login'} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw.valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/setup', { siteName, companyName, name, email, password: pw.password });
      qc.clear();
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={t('Willkommen bei LewNet')} subtitle={t('Ersteinrichtung') + ' – ' + t('Legen Sie das Administrator-Konto an.')}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Name der Plattform')}>{(id) => <Input id={id} value={siteName} onChange={(e) => setSiteName(e.target.value)} required />}</Field>
          <Field label={t('Firmenname')}>{(id) => <Input id={id} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />}</Field>
        </div>
        <Field label={t('Ihr Name')} required>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />}
        </Field>
        <Field label={t('E-Mail')} required>
          {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
        </Field>
        {pw.fields}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!pw.valid}>
          {t('Einrichtung abschließen')}
        </Button>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { system, refresh, user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const pw = usePasswordPair();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!system) return <PageLoader />;
  if (user) return <Navigate to="/" replace />;
  if (system.registration !== 'open')
    return (
      <AuthShell title={t('Registrierung deaktiviert')} subtitle={t('Bitte wenden Sie sich an Ihren Administrator, um eine Einladung zu erhalten.')}>
        <Link to="/login" className="text-sm font-medium text-accent-600 hover:underline">
          {t('Zur Anmeldung')}
        </Link>
      </AuthShell>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw.valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/register', { name, email, password: pw.password });
      qc.clear();
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={t('Konto erstellen')} footer={<Link to="/login" className="font-medium text-accent-600 hover:underline">{t('Zur Anmeldung')}</Link>}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <Field label={t('Name')} required>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />}
        </Field>
        <Field label={t('E-Mail')} required>
          {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
        </Field>
        {pw.fields}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!pw.valid}>
          {t('Registrieren')}
        </Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { system } = useAuth();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/forgot', { email });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={t('Passwort vergessen')} subtitle={t('Wir senden Ihnen einen Link zum Zurücksetzen.')} footer={<Link to="/login" className="font-medium text-accent-600 hover:underline">{t('Zur Anmeldung')}</Link>}>
      {sent ? (
        <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-300">
          <p>{t('Falls ein Konto mit dieser E-Mail-Adresse existiert, wurde eine E-Mail mit weiteren Schritten versendet.')}</p>
          {system && !system.mailConfigured && (
            <p className="rounded-md bg-amber-50 p-3 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
              {t('Hinweis: Es ist kein E-Mail-Server konfiguriert. Ein Administrator kann Ihr Passwort in der Benutzerverwaltung zurücksetzen.')}
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <FormError message={error} />
          <Field label={t('E-Mail')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            {t('Link anfordern')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const pw = usePasswordPair();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw.valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/reset', { token, password: pw.password });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={t('Neues Passwort festlegen')}>
      {done ? (
        <div className="space-y-4 text-sm">
          <p className="text-zinc-600 dark:text-zinc-300">{t('Ihr Passwort wurde geändert. Sie können sich jetzt anmelden.')}</p>
          <Link to="/login" className="font-medium text-accent-600 hover:underline">
            {t('Zur Anmeldung')}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <FormError message={token ? error : t('Der Link ist ungültig.')} />
          {pw.fields}
          <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!pw.valid || !token}>
            {t('Passwort speichern')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function InvitePage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api.get<{ email: string; name: string }>(`/api/auth/invite/${encodeURIComponent(token)}`), enabled: !!token, retry: false });
  const [name, setName] = useState<string | null>(null);
  const pw = usePasswordPair();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw.valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/invite/accept', { token, name: name ?? invite.data?.name ?? '', password: pw.password });
      qc.clear();
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  if (invite.isLoading) return <PageLoader />;
  if (!token || invite.isError)
    return (
      <AuthShell title={t('Einladung ungültig')} subtitle={invite.error ? errorMessage(invite.error) : t('Der Link ist ungültig.')}>
        <Link to="/login" className="text-sm font-medium text-accent-600 hover:underline">
          {t('Zur Anmeldung')}
        </Link>
      </AuthShell>
    );
  return (
    <AuthShell title={t('Einladung annehmen')} subtitle={invite.data?.email}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <Field label={t('Name')} required>
          {(id) => <Input id={id} value={name ?? invite.data?.name ?? ''} onChange={(e) => setName(e.target.value)} required />}
        </Field>
        {pw.fields}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!pw.valid}>
          {t('Konto aktivieren')}
        </Button>
      </form>
    </AuthShell>
  );
}
