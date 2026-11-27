import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, FileSpreadsheet, FileUp, Globe2, Lock, MoreHorizontal, Plus, Star, Trash2, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { DataTable, SearchBox, useListParams, type Column } from '@/components/DataTable';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, FormError, Input } from '@/components/ui/Form';
import { Menu } from '@/components/ui/Menu';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Badge, EmptyState, PageHeader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage, type Page } from '@/lib/api';
import { fmtBytes, fmtRelative } from '@/lib/format';
import { cn, useDebounced } from '@/lib/utils';

export interface WorkbookMeta {
  id: number;
  title: string;
  description: string | null;
  ownerId: number | null;
  ownerName: string | null;
  visibility: 'private' | 'internal';
  internalAccess: 'view' | 'edit';
  version: number;
  sizeBytes: number;
  sheetCount: number;
  favorite: boolean;
  access: 'owner' | 'edit' | 'view' | null;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
}

interface Template {
  id: string;
  title: string;
  description: string;
}

function NewWorkbookModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/spreadsheets/templates') });
  const [template, setTemplate] = useState('blank');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<{ id: number }>('/api/spreadsheets', { title: title || templates.find((x) => x.id === template)?.title || t('Neue Tabelle'), template }),
    onSuccess: (r) => navigate(`/spreadsheets/${r.id}`),
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('Neue Arbeitsmappe')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>
            {t('Erstellen')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <Field label={t('Titel')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={templates.find((x) => x.id === template)?.title} autoFocus />}</Field>
        <div>
          <div className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('Vorlage')}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setTemplate(tpl.id)}
                className={cn(
                  'rounded-lg border p-3 text-left transition-colors',
                  template === tpl.id ? 'border-accent-500 bg-accent-50 ring-1 ring-accent-500 dark:bg-accent-900/20' : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-700',
                )}
              >
                <div className="flex items-center gap-2 text-sm font-medium">
                  <FileSpreadsheet className="size-4 text-emerald-600" />
                  {tpl.title}
                </div>
                <div className="mt-1 text-xs text-zinc-500">{tpl.description}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default function WorkbookList() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const { params, update, query, setSort } = useListParams({});
  const [q, setQ] = useState(params.q);
  const dq = useDebounced(q);
  useEffect(() => {
    if (dq !== params.q) update({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [creating, setCreating] = useState(sp.get('new') === '1');
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data, isFetching } = useQuery({ queryKey: ['workbooks', query], queryFn: () => api.get<Page<WorkbookMeta>>('/api/spreadsheets', query), placeholderData: (p) => p });
  const refresh = () => qc.invalidateQueries({ queryKey: ['workbooks'] });
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api.upload<{ id: number }>('/api/spreadsheets/import', form);
      navigate(`/spreadsheets/${r.id}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const columns: Column<WorkbookMeta>[] = [
    {
      key: 'title',
      header: t('Titel'),
      sortKey: 'title',
      cell: (w) => (
        <div className="flex items-center gap-3">
          <FileSpreadsheet className="size-5 shrink-0 text-emerald-600" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium">
              {w.title}
              {w.favorite && <Star className="size-3.5 fill-amber-400 text-amber-400" />}
            </div>
            <div className="text-xs text-zinc-500">{t('{n} Blätter', { n: w.sheetCount })} · {fmtBytes(w.sizeBytes)}</div>
          </div>
        </div>
      ),
    },
    { key: 'owner', header: t('Besitzer'), sortKey: 'owner', cell: (w) => w.ownerName ?? '–' },
    {
      key: 'access',
      header: t('Freigabe'),
      cell: (w) =>
        w.visibility === 'internal' ? (
          <Badge tone="blue">
            <Globe2 className="size-3" /> {w.internalAccess === 'edit' ? t('Alle bearbeiten') : t('Alle lesen')}
          </Badge>
        ) : w.access === 'owner' ? (
          <Badge>
            <Lock className="size-3" /> {t('Privat')}
          </Badge>
        ) : (
          <Badge tone="purple">
            <Users className="size-3" /> {w.access === 'edit' ? t('Bearbeiten') : t('Lesen')}
          </Badge>
        ),
    },
    { key: 'updated', header: t('Geändert'), sortKey: 'updatedAt', cell: (w) => <span className="text-zinc-500">{fmtRelative(w.updatedAt)}{w.updatedByName && ` · ${w.updatedByName}`}</span> },
    {
      key: 'actions',
      header: '',
      className: 'w-10',
      cell: (w) => (
        <Menu
          trigger={({ onClick }) => (
            <IconButton label={t('Aktionen')} onClick={onClick}>
              <MoreHorizontal className="size-4" />
            </IconButton>
          )}
          items={[
            {
              label: w.favorite ? t('Aus Favoriten entfernen') : t('Zu Favoriten'),
              icon: <Star className="size-4" />,
              onClick: () => void (w.favorite ? api.delete(`/api/spreadsheets/${w.id}/favorite`) : api.post(`/api/spreadsheets/${w.id}/favorite`)).then(refresh),
            },
            {
              label: t('Duplizieren'),
              icon: <Copy className="size-4" />,
              hidden: !can('spreadsheets.create'),
              onClick: () =>
                void api.post<{ id: number }>(`/api/spreadsheets/${w.id}/duplicate`).then(
                  (r) => navigate(`/spreadsheets/${r.id}`),
                  (e) => toast.error(e),
                ),
            },
            { separator: true, label: '', hidden: w.access !== 'owner' },
            {
              label: t('Löschen'),
              icon: <Trash2 className="size-4" />,
              danger: true,
              hidden: w.access !== 'owner',
              onClick: async () => {
                if (!(await confirm({ title: t('Arbeitsmappe löschen?'), message: w.title, danger: true, confirmLabel: t('Löschen') }))) return;
                await api.delete(`/api/spreadsheets/${w.id}`).catch((e) => toast.error(e));
                await refresh();
              },
            },
          ]}
        />
      ),
    },
  ];
  const filters = [
    { id: 'all', label: t('Alle') },
    { id: 'mine', label: t('Meine') },
    { id: 'shared', label: t('Mit mir geteilt') },
    { id: 'internal', label: t('Intern veröffentlicht') },
    { id: 'favorites', label: t('Favoriten') },
  ];
  return (
    <div>
      <PageHeader
        title={t('Arbeitsmappen')}
        subtitle={t('Tabellenkalkulation mit Formeln, gemeinsamer Bearbeitung und Excel-Austausch')}
        icon={<FileSpreadsheet className="size-5" />}
        actions={
          can('spreadsheets.create') && (
            <>
              <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => void importFile(e.target.files?.[0])} />
              <Button icon={<FileUp className="size-4" />} loading={importing} onClick={() => fileRef.current?.click()}>
                {t('Excel/CSV importieren')}
              </Button>
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                {t('Neue Arbeitsmappe')}
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-1">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => update({ filter: f.id === 'all' ? '' : f.id })}
            className={cn(
              'rounded-full px-3 py-1 text-sm font-medium',
              (params.filters.filter ?? 'all') === f.id ? 'bg-accent-600 text-white' : 'bg-white text-zinc-600 ring-1 ring-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      <DataTable
        columns={columns}
        rows={data?.items}
        loading={isFetching}
        total={data?.total}
        params={params}
        onPage={(p) => update({ page: p }, false)}
        onSort={setSort}
        rowLink={(w) => `/spreadsheets/${w.id}`}
        empty={
          <EmptyState
            icon={<FileSpreadsheet className="size-6" />}
            title={t('Noch keine Arbeitsmappen')}
            description={t('Erstellen Sie eine neue Tabelle aus einer Vorlage oder importieren Sie eine Excel-Datei.')}
            action={can('spreadsheets.create') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{t('Neue Arbeitsmappe')}</Button>}
          />
        }
        toolbar={<SearchBox value={params.q} onChange={setQ} />}
      />
      {creating && <NewWorkbookModal onClose={() => setCreating(false)} />}
    </div>
  );
}
