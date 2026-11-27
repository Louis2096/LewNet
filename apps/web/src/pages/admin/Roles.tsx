import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, FormError, Input, Textarea } from '@/components/ui/Form';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Badge, Card, PageHeader, PageLoader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Role {
  id: number;
  key: string;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
  userCount: number;
}

interface PermGroup {
  module: string;
  name: string;
  permissions: Array<{ key: string; label: string; description?: string }>;
}

function RoleEditor({ role, groups, onClose }: { role: Role | null; groups: PermGroup[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = role?.key === 'admin';
  const save = useMutation({
    mutationFn: () => (role ? api.patch(`/api/roles/${role.id}`, { name, description, ...(isAdmin ? {} : { permissions: perms }) }) : api.post('/api/roles', { name, description, permissions: perms })),
    onSuccess: async () => {
      toast.success(t('Gespeichert.'));
      await qc.invalidateQueries({ queryKey: ['roles'] });
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const toggle = (key: string, on: boolean) => setPerms(on ? [...new Set([...perms, key])] : perms.filter((p) => p !== key));
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={role ? t('Rolle bearbeiten') : t('Neue Rolle')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} disabled={!name}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <Field label={t('Name')} required>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('Beschreibung')}>{(id) => <Textarea id={id} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        {isAdmin ? (
          <div className="flex items-center gap-2 rounded-md bg-accent-50 p-3 text-sm text-accent-800 dark:bg-accent-900/30 dark:text-accent-200">
            <Lock className="size-4" /> {t('Administratoren haben immer alle Berechtigungen.')}
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => {
              const all = perms.includes(`${g.module}.*`);
              return (
                <div key={g.module} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-semibold">{g.name}</div>
                    <Checkbox label={t('Alle')} checked={all} onChange={(c) => toggle(`${g.module}.*`, c)} />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {g.permissions.map((p) => (
                      <Checkbox key={p.key} label={p.label} description={p.description ?? p.key} checked={all || perms.includes(p.key)} disabled={all} onChange={(c) => toggle(p.key, c)} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function RolesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: roles, isLoading } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/api/roles') });
  const { data: groups = [] } = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<PermGroup[]>('/api/system/permissions') });
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  useEffect(() => {
    if (editing && editing !== 'new' && roles) {
      const fresh = roles.find((r) => r.id === editing.id);
      if (!fresh) setEditing(null);
    }
  }, [roles, editing]);
  if (isLoading || !roles) return <PageLoader />;
  const allPerms = groups.flatMap((g) => g.permissions.map((p) => ({ ...p, module: g.module, group: g.name })));
  const grants = (r: Role, key: string, module: string) => r.permissions.includes('*') || r.permissions.includes(key) || r.permissions.includes(`${module}.*`);
  return (
    <div>
      <PageHeader
        title={t('Rollen & Berechtigungen')}
        subtitle={t('Legen Sie fest, wer was sehen und bearbeiten darf.')}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            {t('Neue Rolle')}
          </Button>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {roles.map((r) => (
          <Card key={r.id} className="flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-accent-600" />
                <h3 className="font-semibold">{r.name}</h3>
              </div>
              {r.isSystem && <Badge>{t('System')}</Badge>}
            </div>
            <p className="mt-1 flex-1 text-sm text-zinc-500">{r.description}</p>
            <div className="mt-3 flex items-center justify-between text-sm">
              <span className="text-zinc-500">{t('{n} Benutzer', { n: r.userCount })}</span>
              <div className="flex gap-1">
                <Button size="xs" onClick={() => setEditing(r)}>
                  {t('Bearbeiten')}
                </Button>
                {!r.isSystem && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={async () => {
                      if (!(await confirm({ title: t('Rolle löschen?'), message: t('{n} Benutzer verlieren diese Rolle.', { n: r.userCount }), danger: true, confirmLabel: t('Löschen') }))) return;
                      try {
                        await api.delete(`/api/roles/${r.id}`);
                        await qc.invalidateQueries({ queryKey: ['roles'] });
                      } catch (e) {
                        toast.error(e);
                      }
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      <Card padded={false} className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 bg-zinc-50 text-left text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60">
              <th className="px-4 py-2.5 font-medium">{t('Berechtigung')}</th>
              {roles.map((r) => (
                <th key={r.id} className="px-3 py-2.5 text-center font-medium whitespace-nowrap">
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {allPerms.map((p, i) => (
              <tr key={p.key} className={cn('border-b border-zinc-100 dark:border-zinc-800/60', (i === 0 || allPerms[i - 1]!.module !== p.module) && 'border-t-2 border-t-zinc-200 dark:border-t-zinc-700')}>
                <td className="px-4 py-2">
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">{p.label}</div>
                  <div className="text-xs text-zinc-400">
                    {p.group} · {p.key}
                  </div>
                </td>
                {roles.map((r) => (
                  <td key={r.id} className="px-3 py-2 text-center">
                    {grants(r, p.key, p.module) ? <span className="text-emerald-600" aria-label={t('erlaubt')}>✓</span> : <span className="text-zinc-300 dark:text-zinc-700" aria-label={t('nicht erlaubt')}>–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {editing && <RoleEditor role={editing === 'new' ? null : editing} groups={groups} onClose={() => setEditing(null)} />}
    </div>
  );
}
