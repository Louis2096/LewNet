import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Lock, Mail, MoreHorizontal, Pencil, ShieldOff, Trash2, Unlock, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { Button, IconButton } from '@/components/ui/Button';
import { Checkbox, Field, FormError, FormGrid, Input, Select } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Avatar, Badge, PageHeader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage, type Page } from '@/lib/api';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { copyText, useDebounced } from '@/lib/utils';

export interface AdminUser {
  id: number;
  email: string;
  name: string;
  status: 'active' | 'disabled' | 'invited';
  locale: string;
  totpEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  lockedUntil: string | null;
  roles: Array<{ id: number; key: string; name: string }>;
}

interface Role {
  id: number;
  key: string;
  name: string;
}

const STATUS: Record<string, { label: string; tone: 'green' | 'gray' | 'blue' }> = {
  active: { label: 'Aktiv', tone: 'green' },
  disabled: { label: 'Deaktiviert', tone: 'gray' },
  invited: { label: 'Eingeladen', tone: 'blue' },
};

function UserForm({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { system } = useAuth();
  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/api/roles') });
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [roleIds, setRoleIds] = useState<number[]>(user?.roles.map((r) => r.id) ?? []);
  const [status, setStatus] = useState(user?.status ?? 'active');
  const [mode, setMode] = useState<'invite' | 'password'>(system?.mailConfigured ? 'invite' : 'password');
  const [password, setPassword] = useState('');
  const [mustChange, setMustChange] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!user && roles.length && roleIds.length === 0) {
      const def = roles.find((r) => r.key === 'user');
      if (def) setRoleIds([def.id]);
    }
  }, [roles, user, roleIds.length]);
  const save = useMutation({
    mutationFn: async () => {
      if (user) return api.patch(`/api/users/${user.id}`, { name, email, roleIds, status: status === 'invited' ? undefined : status });
      return api.post<{ inviteUrl?: string; mailDelivered: boolean }>('/api/users', { name, email, roleIds, invite: mode === 'invite', password: mode === 'password' ? password : null, mustChangePassword: mustChange });
    },
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['users'] });
      const r = res as { inviteUrl?: string; mailDelivered?: boolean } | undefined;
      if (r?.inviteUrl && !r.mailDelivered) {
        setInviteUrl(r.inviteUrl);
        return;
      }
      toast.success(user ? t('Änderungen gespeichert.') : mode === 'invite' ? t('Einladung versendet.') : t('Benutzer angelegt.'));
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  if (inviteUrl)
    return (
      <Modal open onClose={onClose} title={t('Einladungslink')} footer={<Button variant="primary" onClick={onClose}>{t('Fertig')}</Button>}>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">{t('Es ist kein E-Mail-Server konfiguriert. Senden Sie diesen Link selbst an den neuen Benutzer (7 Tage gültig):')}</p>
        <div className="flex items-center gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-800">
          <code className="min-w-0 flex-1 text-xs break-all">{inviteUrl}</code>
          <IconButton label={t('Kopieren')} onClick={() => void copyText(inviteUrl).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
            <Copy className="size-4" />
          </IconButton>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onClose={onClose}
      title={user ? t('Benutzer bearbeiten') : t('Benutzer anlegen')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} disabled={!name || !email || (!user && mode === 'password' && !password)}>
            {user ? t('Speichern') : mode === 'invite' ? t('Einladen') : t('Anlegen')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <FormGrid>
          <Field label={t('Name')} required>
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label={t('E-Mail')} required>
            {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
        </FormGrid>
        <div>
          <div className="mb-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('Rollen')}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {roles.map((r) => (
              <Checkbox key={r.id} label={r.name} checked={roleIds.includes(r.id)} onChange={(c) => setRoleIds(c ? [...roleIds, r.id] : roleIds.filter((x) => x !== r.id))} />
            ))}
          </div>
        </div>
        {user ? (
          user.status !== 'invited' && (
            <Field label={t('Status')}>
              {(id) => (
                <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as AdminUser['status'])}>
                  <option value="active">{t('Aktiv')}</option>
                  <option value="disabled">{t('Deaktiviert')}</option>
                </Select>
              )}
            </Field>
          )
        ) : (
          <div className="space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === 'invite'} onChange={() => setMode('invite')} className="accent-[var(--accent)]" />
                {t('Einladung per Link/E-Mail')}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === 'password'} onChange={() => setMode('password')} className="accent-[var(--accent)]" />
                {t('Passwort direkt vergeben')}
              </label>
            </div>
            {mode === 'password' && (
              <>
                <Field label={t('Startpasswort')} hint={t('Mindestens {n} Zeichen', { n: system?.passwordMinLength ?? 10 })}>
                  {(id) => <Input id={id} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}
                </Field>
                <Checkbox label={t('Passwortänderung bei der ersten Anmeldung erzwingen')} checked={mustChange} onChange={setMustChange} />
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function UsersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { id } = useParams();
  const [sp] = useSearchParams();
  const { user: me } = useAuth();
  const { params, update, query, setSort } = useListParams({ sort: 'name' });
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(sp.get('new') ? 'new' : null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/api/roles') });
  const { data, isFetching } = useQuery({ queryKey: ['users', query], queryFn: () => api.get<Page<AdminUser>>('/api/users', query), placeholderData: (p) => p });
  useEffect(() => {
    if (id) api.get<AdminUser>(`/api/users/${id}`).then(setEditing, (e) => toast.error(e));
  }, [id, toast]);
  const close = () => {
    setEditing(null);
    if (id) navigate('/admin/users', { replace: true });
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const act = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn();
      toast.success(success);
      await refresh();
    } catch (e) {
      toast.error(e);
    }
  };

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: t('Name'),
      sortKey: 'name',
      cell: (u) => (
        <div className="flex items-center gap-3">
          <Avatar name={u.name} size={30} />
          <div className="min-w-0">
            <div className="font-medium">{u.name}</div>
            <div className="text-xs text-zinc-500">{u.email}</div>
          </div>
        </div>
      ),
    },
    { key: 'roles', header: t('Rollen'), cell: (u) => <div className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r.id} tone={r.key === 'admin' ? 'accent' : 'gray'}>{r.name}</Badge>)}</div> },
    {
      key: 'status',
      header: t('Status'),
      sortKey: 'status',
      cell: (u) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={STATUS[u.status]?.tone ?? 'gray'} dot>
            {t(STATUS[u.status]?.label ?? u.status)}
          </Badge>
          {u.lockedUntil && <Badge tone="red">{t('Gesperrt')}</Badge>}
          {u.totpEnabled && <Badge tone="purple">2FA</Badge>}
        </div>
      ),
    },
    { key: 'lastLogin', header: t('Letzte Anmeldung'), sortKey: 'lastLoginAt', cell: (u) => <span className="text-zinc-500" title={fmtDateTime(u.lastLoginAt)}>{u.lastLoginAt ? fmtRelative(u.lastLoginAt) : t('nie')}</span> },
    {
      key: 'actions',
      header: '',
      className: 'w-10 text-right',
      cell: (u) => (
        <Menu
          trigger={({ onClick }) => (
            <IconButton label={t('Aktionen')} onClick={onClick}>
              <MoreHorizontal className="size-4" />
            </IconButton>
          )}
          items={[
            { label: t('Bearbeiten'), icon: <Pencil className="size-4" />, onClick: () => setEditing(u) },
            {
              label: t('Einladung erneut senden'),
              icon: <Mail className="size-4" />,
              hidden: u.status !== 'invited',
              onClick: () =>
                void api.post<{ inviteUrl: string; mailDelivered: boolean }>(`/api/users/${u.id}/invite`).then(
                  (r) => (r.mailDelivered ? toast.success(t('Einladung versendet.')) : void copyText(r.inviteUrl).then(() => toast.info(t('Einladungslink in die Zwischenablage kopiert.')))),
                  (e) => toast.error(e),
                ),
            },
            {
              label: t('Passwort zurücksetzen'),
              icon: <KeyRound className="size-4" />,
              onClick: async () => {
                if (!(await confirm({ title: t('Passwort zurücksetzen?'), message: t('Es wird ein temporäres Passwort erzeugt. {name} muss es bei der nächsten Anmeldung ändern.', { name: u.name }), confirmLabel: t('Zurücksetzen') }))) return;
                try {
                  const r = await api.post<{ password: string }>(`/api/users/${u.id}/reset-password`, { mustChange: true });
                  setTempPassword(r.password);
                } catch (e) {
                  toast.error(e);
                }
              },
            },
            { label: t('2FA zurücksetzen'), icon: <ShieldOff className="size-4" />, hidden: !u.totpEnabled, onClick: () => void act(() => api.post(`/api/users/${u.id}/reset-2fa`), t('2FA zurückgesetzt.')) },
            { label: t('Entsperren'), icon: <Unlock className="size-4" />, hidden: !u.lockedUntil, onClick: () => void act(() => api.post(`/api/users/${u.id}/unlock`), t('Konto entsperrt.')) },
            {
              label: u.status === 'disabled' ? t('Aktivieren') : t('Deaktivieren'),
              icon: <Lock className="size-4" />,
              hidden: u.id === me?.id || u.status === 'invited',
              onClick: () => void act(() => api.patch(`/api/users/${u.id}`, { status: u.status === 'disabled' ? 'active' : 'disabled' }), t('Änderungen gespeichert.')),
            },
            { separator: true, label: '' },
            {
              label: t('Löschen'),
              icon: <Trash2 className="size-4" />,
              danger: true,
              hidden: u.id === me?.id,
              onClick: async () => {
                if (!(await confirm({ title: t('Benutzer löschen?'), message: t('{name} wird endgültig gelöscht. Erstellte Datensätze bleiben erhalten.', { name: u.name }), danger: true, confirmLabel: t('Löschen') }))) return;
                await act(() => api.delete(`/api/users/${u.id}`), t('Gelöscht.'));
              },
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Benutzer')}
        subtitle={t('Konten, Rollen und Zugänge verwalten')}
        actions={
          <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setEditing('new')}>
            {t('Benutzer anlegen')}
          </Button>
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
        toolbar={
          <>
            <SearchBox value={params.q} onChange={setQ} placeholder={t('Name oder E-Mail …')} />
            <Select className="w-auto" value={params.filters.status ?? ''} onChange={(e) => update({ status: e.target.value })}>
              <option value="">{t('Alle Status')}</option>
              <option value="active">{t('Aktiv')}</option>
              <option value="invited">{t('Eingeladen')}</option>
              <option value="disabled">{t('Deaktiviert')}</option>
            </Select>
            <Select className="w-auto" value={params.filters.roleId ?? ''} onChange={(e) => update({ roleId: e.target.value })}>
              <option value="">{t('Alle Rollen')}</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </>
        }
      />
      {editing && <UserForm user={editing === 'new' ? null : editing} onClose={close} />}
      <Modal open={!!tempPassword} onClose={() => setTempPassword(null)} title={t('Temporäres Passwort')} size="sm" footer={<Button variant="primary" onClick={() => setTempPassword(null)}>{t('Fertig')}</Button>}>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">{t('Teilen Sie dieses Passwort sicher mit dem Benutzer. Es wird nur jetzt angezeigt.')}</p>
        <div className="flex items-center gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-800">
          <code className="flex-1 font-mono text-sm">{tempPassword}</code>
          <IconButton label={t('Kopieren')} onClick={() => tempPassword && void copyText(tempPassword).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
            <Copy className="size-4" />
          </IconButton>
        </div>
      </Modal>
    </div>
  );
}
