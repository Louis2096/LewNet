/** Reusable building blocks for entity detail pages: custom fields, attachments, history, import. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Download, FileText, FileUp, Paperclip, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { t } from '@/i18n';
import { api, download, errorMessage } from '@/lib/api';
import { fmtBytes, fmtDate, fmtDateTime, fmtRelative } from '@/lib/format';
import { actionLabel, FIELD_LABELS } from '@/lib/labels';
import { Button, IconButton } from './ui/Button';
import { Checkbox, Field, Input, Select, Textarea } from './ui/Form';
import { useConfirm } from './ui/Modal';
import { Modal } from './ui/Modal';
import { Badge, EmptyState, Spinner } from './ui/Misc';
import { useToast } from './ui/Toast';

export interface CustomFieldDef {
  id: number;
  entityType: string;
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'boolean' | 'select' | 'url' | 'email';
  options: string[];
  required: boolean;
  showInList: boolean;
  helpText: string | null;
}

export function useCustomFields(entityType: string) {
  return useQuery({ queryKey: ['custom-fields', entityType], queryFn: () => api.get<CustomFieldDef[]>('/api/custom-fields', { entityType }), staleTime: 60_000 });
}

export function CustomFieldsForm({ entityType, value, onChange, errors }: { entityType: string; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; errors?: Record<string, string> }) {
  const { data: defs = [] } = useCustomFields(entityType);
  if (!defs.length) return null;
  const set = (key: string, v: unknown) => onChange({ ...value, [key]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {defs.map((d) => {
        const v = value[d.key];
        const err = errors?.[`customFields.${d.key}`];
        if (d.type === 'boolean') {
          return (
            <div key={d.key} className="flex items-end pb-2">
              <Checkbox label={d.label} checked={v === true} onChange={(c) => set(d.key, c)} description={d.helpText ?? undefined} />
            </div>
          );
        }
        return (
          <Field key={d.key} label={d.label} required={d.required} error={err} hint={d.helpText ?? undefined} className={d.type === 'textarea' ? 'sm:col-span-2' : undefined}>
            {(id) =>
              d.type === 'textarea' ? (
                <Textarea id={id} value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value)} />
              ) : d.type === 'select' ? (
                <Select id={id} value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value)}>
                  <option value="">–</option>
                  {d.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  id={id}
                  type={d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : d.type === 'email' ? 'email' : d.type === 'url' ? 'url' : 'text'}
                  step={d.type === 'number' ? 'any' : undefined}
                  value={String(v ?? '')}
                  onChange={(e) => set(d.key, d.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)}
                />
              )
            }
          </Field>
        );
      })}
    </div>
  );
}

export function customFieldItems(defs: CustomFieldDef[], values: Record<string, unknown>): Array<{ label: string; value: ReactNode }> {
  return defs.map((d) => {
    const v = values[d.key];
    let shown: ReactNode = v === undefined || v === null || v === '' ? null : String(v);
    if (d.type === 'boolean') shown = v === true ? t('Ja') : v === false ? t('Nein') : null;
    if (d.type === 'date' && typeof v === 'string') shown = fmtDate(v);
    if (d.type === 'url' && typeof v === 'string')
      shown = (
        <a href={v} target="_blank" rel="noreferrer noopener" className="text-accent-600 hover:underline">
          {v}
        </a>
      );
    return { label: d.label, value: shown };
  });
}

interface Attachment {
  id: number;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export function Attachments({ entityType, entityId, canEdit }: { entityType: string; entityId: number; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const key = ['attachments', entityType, entityId];
  const { data = [], isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<Attachment[]>('/api/attachments', { entityType, entityId }) });
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(files)) {
        const form = new FormData();
        form.append('entityType', entityType);
        form.append('entityId', String(entityId));
        form.append('file', f);
        await api.upload('/api/attachments', form);
      }
      toast.success(t('Datei hochgeladen.'));
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(e);
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = async (a: Attachment) => {
    if (!(await confirm({ title: t('Anhang löschen?'), message: a.filename, danger: true, confirmLabel: t('Löschen') }))) return;
    try {
      await api.delete(`/api/attachments/${a.id}`);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div
      onDragOver={(e) => canEdit && e.preventDefault()}
      onDrop={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        void upload(e.dataTransfer.files);
      }}
    >
      {canEdit && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border-2 border-dashed border-zinc-200 p-4 dark:border-zinc-700">
          <Upload className="size-5 text-zinc-400" />
          <div className="flex-1 text-sm text-zinc-500">{t('Dateien hierher ziehen oder auswählen (Rechnungen, Verträge, Zertifikate …)')}</div>
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
          <Button size="sm" loading={uploading} onClick={() => input.current?.click()} icon={<Paperclip className="size-4" />}>
            {t('Datei hochladen')}
          </Button>
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : data.length === 0 ? (
        <EmptyState title={t('Keine Anhänge')} icon={<Paperclip className="size-6" />} />
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {data.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-zinc-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{a.filename}</div>
                <div className="text-xs text-zinc-500">
                  {fmtBytes(a.size)} · {fmtDateTime(a.createdAt)}
                </div>
              </div>
              <IconButton label={t('Herunterladen')} onClick={() => void download(`/api/attachments/${a.id}/download`, a.filename).catch((e) => toast.error(e))}>
                <Download className="size-4" />
              </IconButton>
              {canEdit && (
                <IconButton label={t('Löschen')} onClick={() => void remove(a)}>
                  <Trash2 className="size-4" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface AuditRow {
  id: number;
  action: string;
  summary: string | null;
  user_name: string | null;
  created_at: string;
  changes: Record<string, [unknown, unknown]> | null;
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v === 'boolean' || v === 0 || v === 1) return typeof v === 'boolean' ? (v ? t('Ja') : t('Nein')) : String(v);
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.join(', ') || '–';
      if (parsed && typeof parsed === 'object') return Object.entries(parsed).map(([k, x]) => `${k}: ${String(x)}`).join(', ') || '–';
    } catch {
      /* plain string */
    }
    return v.length > 80 ? `${v.slice(0, 80)} …` : v;
  }
  if (Array.isArray(v)) return v.join(', ');
  return JSON.stringify(v);
}

export function History({ entityType, entityId }: { entityType: string; entityId: number }) {
  const { data = [], isLoading } = useQuery({ queryKey: ['history', entityType, entityId], queryFn: () => api.get<AuditRow[]>(`/api/audit/entity/${entityType}/${entityId}`) });
  if (isLoading) return <Spinner />;
  if (!data.length) return <EmptyState title={t('Noch keine Änderungen protokolliert.')} />;
  return (
    <ol className="relative space-y-5 border-l border-zinc-200 pl-5 dark:border-zinc-800">
      {data.map((row) => (
        <li key={row.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-white bg-accent-500 dark:border-zinc-900" />
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-medium">{actionLabel(row.action)}</span>
            <span className="text-xs text-zinc-500">
              {row.user_name ?? t('System')} · {fmtRelative(row.created_at)}
            </span>
          </div>
          {row.summary && <div className="text-sm text-zinc-600 dark:text-zinc-400">{row.summary}</div>}
          {row.changes && (
            <ul className="mt-1.5 space-y-0.5 text-xs">
              {Object.entries(row.changes).map(([field, pair]) => (
                <li key={field} className="flex flex-wrap items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">{t(FIELD_LABELS[field] ?? field)}:</span>
                  <span className="line-through decoration-zinc-400">{show(Array.isArray(pair) ? pair[0] : null)}</span>
                  <ArrowRight className="size-3" />
                  <span>{show(Array.isArray(pair) ? pair[1] : pair)}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- import wizard

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  /** alternative header names that map automatically */
  aliases?: string[];
}

interface ImportResult {
  created: number;
  updated: number;
  errors: Array<{ row: number; message: string }>;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
}

/** Upload CSV/XLSX → map columns → import rows via `endpoint`. */
export function ImportWizard({
  open,
  onClose,
  title,
  fields,
  endpoint,
  extraBody,
  extraOptions,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  fields: ImportField[];
  endpoint: string;
  extraBody?: Record<string, unknown>;
  extraOptions?: ReactNode;
  onDone?: () => void;
}) {
  const toast = useToast();
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }> | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(true);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const rows = sheets?.[sheetIdx]?.rows ?? [];
  const headers = headerRow ? (rows[0] ?? []) : (rows[0] ?? []).map((_, i) => `${t('Spalte')} ${i + 1}`);
  const dataRows = headerRow ? rows.slice(1) : rows;

  const autoMap = (hdrs: string[]) => {
    const m: Record<string, number> = {};
    for (const f of fields) {
      const names = [f.label, f.key, ...(f.aliases ?? [])].map(normalize);
      const idx = hdrs.findIndex((h) => names.includes(normalize(h)));
      if (idx >= 0) m[f.key] = idx;
    }
    setMapping(m);
  };

  const parse = async (file: File | undefined) => {
    if (!file) return;
    setParsing(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await api.upload<{ sheets: Array<{ name: string; rows: string[][] }> }>('/api/import/parse', form);
      setSheets(res.sheets);
      setSheetIdx(0);
      setResult(null);
      autoMap(res.sheets[0]?.rows[0] ?? []);
    } catch (e) {
      toast.error(e);
    } finally {
      setParsing(false);
    }
  };

  const run = useMutation({
    mutationFn: () => {
      const mapped = dataRows
        .filter((r) => r.some((c) => c !== ''))
        .map((r) => Object.fromEntries(Object.entries(mapping).map(([key, idx]) => [key, r[idx] ?? ''])));
      return api.post<ImportResult>(endpoint, { rows: mapped, ...extraBody });
    },
    onSuccess: (r) => {
      setResult(r);
      onDone?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const reset = () => {
    setSheets(null);
    setResult(null);
    setMapping({});
  };
  const missing = fields.filter((f) => f.required && mapping[f.key] === undefined);

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title={title}
      size="lg"
      description={t('Importieren Sie bestehende Listen aus Excel (.xlsx) oder CSV.')}
      footer={
        result ? (
          <Button
            variant="primary"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            {t('Fertig')}
          </Button>
        ) : sheets ? (
          <>
            <Button onClick={reset}>{t('Andere Datei')}</Button>
            <Button variant="primary" loading={run.isPending} disabled={missing.length > 0 || dataRows.length === 0} onClick={() => run.mutate()}>
              {t('{n} Zeilen importieren', { n: dataRows.length })}
            </Button>
          </>
        ) : undefined
      }
    >
      {result ? (
        <div className="space-y-3 text-sm">
          <div className="flex gap-3">
            <Badge tone="green">{t('{n} angelegt', { n: result.created })}</Badge>
            <Badge tone="blue">{t('{n} aktualisiert', { n: result.updated })}</Badge>
            {result.errors.length > 0 && <Badge tone="red">{t('{n} Fehler', { n: result.errors.length })}</Badge>}
          </div>
          {result.errors.length > 0 && (
            <ul className="max-h-64 space-y-1 overflow-auto rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {result.errors.map((e) => (
                <li key={e.row}>
                  {t('Zeile')} {e.row + (headerRow ? 1 : 0)}: {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : !sheets ? (
        <div
          className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-zinc-200 px-6 py-12 text-center dark:border-zinc-700"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void parse(e.dataTransfer.files[0]);
          }}
        >
          <FileUp className="size-8 text-zinc-400" />
          <div className="text-sm text-zinc-600 dark:text-zinc-400">{t('Excel- oder CSV-Datei hierher ziehen')}</div>
          <input ref={input} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => void parse(e.target.files?.[0])} />
          <Button loading={parsing} onClick={() => input.current?.click()}>
            {t('Datei auswählen')}
          </Button>
          {extraOptions}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            {sheets.length > 1 && (
              <Select
                className="w-auto"
                value={sheetIdx}
                onChange={(e) => {
                  setSheetIdx(Number(e.target.value));
                  autoMap(sheets[Number(e.target.value)]?.rows[0] ?? []);
                }}
              >
                {sheets.map((s, i) => (
                  <option key={s.name} value={i}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            <Checkbox label={t('Erste Zeile enthält Spaltenüberschriften')} checked={headerRow} onChange={setHeaderRow} />
            <span className="text-sm text-zinc-500">{t('{n} Datenzeilen', { n: dataRows.length })}</span>
          </div>
          {extraOptions}
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <Field key={f.key} label={f.label} required={f.required}>
                {(id) => (
                  <Select
                    id={id}
                    value={mapping[f.key] ?? ''}
                    onChange={(e) => {
                      const m = { ...mapping };
                      if (e.target.value === '') delete m[f.key];
                      else m[f.key] = Number(e.target.value);
                      setMapping(m);
                    }}
                  >
                    <option value="">{t('– nicht importieren –')}</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `${t('Spalte')} ${i + 1}`}
                        {dataRows[0]?.[i] ? ` (z. B. ${dataRows[0][i]!.slice(0, 24)})` : ''}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ))}
          </div>
          {missing.length > 0 && <p className="text-sm text-amber-700">{t('Bitte ordnen Sie die Pflichtfelder zu: {f}', { f: missing.map((m) => m.label).join(', ') })}</p>}
        </div>
      )}
    </Modal>
  );
}
