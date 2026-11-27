import { useState, type FormEvent } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Field, FormError, Input } from '@/components/ui/Form';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { AuthShell } from './AuthPages';

/** Shown instead of the app when the administrator requires a password change. */
export function ChangePasswordPage() {
  const { refresh, logout, system } = useAuth();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const min = system?.passwordMinLength ?? 10;
  const mismatch = repeat !== '' && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/profile/password', { currentPassword: current, newPassword: password });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={t('Passwort ändern')} subtitle={t('Bitte legen Sie ein neues, persönliches Passwort fest.')}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <Field label={t('Aktuelles Passwort')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoFocus />}</Field>
        <Field label={t('Neues Passwort')} hint={t('Mindestens {n} Zeichen', { n: min })}>
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={min} />}
        </Field>
        <Field label={t('Passwort wiederholen')} error={mismatch ? t('Die Passwörter stimmen nicht überein.') : undefined}>
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required invalid={mismatch} />}
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={mismatch || password.length < min}>
          {t('Passwort speichern')}
        </Button>
        <button type="button" className="w-full text-center text-sm text-zinc-500 hover:underline" onClick={() => void logout()}>
          {t('Abmelden')}
        </button>
      </form>
    </AuthShell>
  );
}
