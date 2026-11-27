import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { AsyncSelect, orgOption } from '@/components/ui/Combobox';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, FormError, FormGrid, Input, Select, TagInput, Textarea } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { LICENSE_STATUS, LICENSE_TYPES, PRODUCT_KINDS } from '@/lib/labels';
import { copyText, cn } from '@/lib/utils';
import type { License, Product } from './types';

export function LicenseStatusBadge({ status }: { status: string }) {
  const s = LICENSE_STATUS[status] ?? { label: status, tone: 'gray' as const };
  return (
    <Badge tone={s.tone} dot>
      {t(s.label)}
    </Badge>
  );
}

export function ExpiryCell({ license }: { license: Pick<License, 'expiresAt' | 'daysUntilExpiry' | 'effectiveStatus'> }) {
  if (!license.expiresAt) return <span className="text-zinc-400">{t('unbefristet')}</span>;
  const d = license.daysUntilExpiry ?? 0;
  return (
    <div>
      <div className="tabular-nums">{fmtDate(license.expiresAt)}</div>
      <div className={cn('text-xs', d < 0 ? 'text-red-600' : license.effectiveStatus === 'expiring' ? 'text-amber-600' : 'text-zinc-500')}>
        {d < 0 ? t('seit {n} Tagen', { n: -d }) : d === 0 ? t('heute') : t('in {n} Tagen', { n: d })}
      </div>
    </div>
  );
}

export function SeatsMeter({ used, total }: { used: number; total: number | null }) {
  if (total === null) return <span className="text-xs text-zinc-500">{used ? t('{n} zugewiesen', { n: used }) : t('unbegrenzt')}</span>;
  const pct = total ? Math.min(1, used / total) : 0;
  const tone = pct >= 1 ? 'bg-red-500' : pct >= 0.85 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="w-24" title={t('{used} von {total} Plätzen vergeben', { used, total })}>
      <div className="mb-1 text-xs text-zinc-600 tabular-nums dark:text-zinc-400">
        {used} / {total}
      </div>
      <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800">
        <div className={cn('h-1.5 rounded-full', tone)} style={{ width: `${pct * 100}%` }} />
      </div>
    </div>
  );
}

export function KeyDisplay({ value, masked }: { value: string | null; masked?: boolean }) {
  const toast = useToast();
  if (!value) return <span className="text-zinc-400">–</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-sm break-all dark:bg-zinc-800">{value}</code>
      {!masked && (
        <IconButton label={t('Kopieren')} className="size-7" onClick={() => void copyText(value).then(() => toast.success(t('Lizenzschlüssel kopiert.')))}>
          <Copy className="size-3.5" />
        </IconButton>
      )}
    </span>
  );
}

export function ProductFormModal({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved?: (p: Product) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({
    name: product?.name ?? '',
    kind: product?.kind ?? 'external',
    productCode: product?.productCode ?? '',
    manufacturer: product?.manufacturer ?? '',
    vendorId: product?.vendorId ?? null,
    category: product?.category ?? '',
    version: product?.version ?? '',
    website: product?.website ?? '',
    description: product?.description ?? '',
    keyTemplate: product?.keyTemplate ?? '',
    defaultType: product?.defaultType ?? '',
    defaultDurationMonths: product?.defaultDurationMonths ?? null,
    defaultMaxActivations: product?.defaultMaxActivations ?? null,
    defaultFeatures: product?.defaultFeatures ?? [],
  });
  const [details, setDetails] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, defaultType: v.defaultType || null };
      return product ? api.patch<Product>(`/api/licenses/products/${product.id}`, body) : api.post<Product>('/api/licenses/products', body);
    },
    onSuccess: async (p) => {
      toast.success(t('Gespeichert.'));
      await qc.invalidateQueries({ queryKey: ['products'] });
      await qc.invalidateQueries({ queryKey: ['product'] });
      onSaved?.(p);
      onClose();
    },
    onError: (e) => {
      setError(errorMessage(e));
      setDetails((e as { details?: Record<string, string> }).details ?? {});
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={product ? t('Produkt bearbeiten') : t('Neues Produkt')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={!v.name} onClick={() => save.mutate()}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <FormGrid>
          <Field label={t('Produktname')} required error={details.name}>
            {(id) => <Input id={id} value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Microsoft 365 Business Standard" />}
          </Field>
          <Field label={t('Art')}>
            {(id) => (
              <Select id={id} value={v.kind} onChange={(e) => set('kind', e.target.value as Product['kind'])}>
                {Object.entries(PRODUCT_KINDS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Hersteller')}>{(id) => <Input id={id} value={v.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} />}</Field>
          <Field label={t('Lieferant (Kontakt)')}>
            {(id) => <AsyncSelect id={id} url="/api/contacts/organizations/lookup" map={orgOption as never} value={v.vendorId} selectedLabel={product?.vendorName} onChange={(x) => set('vendorId', x)} />}
          </Field>
          <Field label={t('Kategorie')} hint={t('z. B. Office, Grafik, Datenbank, Sicherheit')}>
            {(id) => <Input id={id} value={v.category} onChange={(e) => set('category', e.target.value)} />}
          </Field>
          <Field label={t('Version')}>{(id) => <Input id={id} value={v.version} onChange={(e) => set('version', e.target.value)} />}</Field>
          <Field label={t('Website')} className="sm:col-span-2">
            {(id) => <Input id={id} type="url" value={v.website} onChange={(e) => set('website', e.target.value)} placeholder="https://" />}
          </Field>
        </FormGrid>
        {v.kind === 'own' && (
          <div className="space-y-4 rounded-lg border border-accent-200 bg-accent-50/50 p-4 dark:border-accent-900 dark:bg-accent-900/10">
            <div className="text-sm font-semibold text-accent-800 dark:text-accent-200">{t('Lizenzvergabe für eigene Software')}</div>
            <FormGrid>
              <Field label={t('Produktcode')} error={details.productCode} hint={t('Wird von Ihrer Software bei der Lizenzprüfung übermittelt')}>
                {(id) => <Input id={id} className="font-mono" value={v.productCode} onChange={(e) => set('productCode', e.target.value)} placeholder="mein-produkt" />}
              </Field>
              <Field label={t('Schlüsselvorlage')} hint={t('X = Zeichen, 9 = Ziffer, A = Buchstabe')}>
                {(id) => <Input id={id} className="font-mono" value={v.keyTemplate} onChange={(e) => set('keyTemplate', e.target.value)} placeholder="ABC-XXXXX-XXXXX-XXXXX" />}
              </Field>
              <Field label={t('Standard-Lizenztyp')}>
                {(id) => (
                  <Select id={id} value={v.defaultType} onChange={(e) => set('defaultType', e.target.value)}>
                    <option value="">–</option>
                    {Object.entries(LICENSE_TYPES).map(([k, l]) => (
                      <option key={k} value={k}>
                        {t(l)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={t('Standard-Laufzeit (Monate)')}>
                {(id) => <Input id={id} type="number" min={1} value={v.defaultDurationMonths ?? ''} onChange={(e) => set('defaultDurationMonths', e.target.value ? Number(e.target.value) : null)} />}
              </Field>
              <Field label={t('Standard max. Aktivierungen')}>
                {(id) => <Input id={id} type="number" min={0} value={v.defaultMaxActivations ?? ''} onChange={(e) => set('defaultMaxActivations', e.target.value ? Number(e.target.value) : null)} />}
              </Field>
              <Field label={t('Standard-Funktionen (Features)')}>{() => <TagInput value={v.defaultFeatures} onChange={(x) => set('defaultFeatures', x)} placeholder="pro, export …" />}</Field>
            </FormGrid>
          </div>
        )}
        <Field label={t('Beschreibung')}>{(id) => <Textarea id={id} value={v.description} onChange={(e) => set('description', e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

/** Bulk generation of customer license keys for own products. */
export function GenerateModal({ product, onClose }: { product?: Product | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [productId, setProductId] = useState<number | null>(product?.id ?? null);
  const [productInfo, setProductInfo] = useState<Product | null>(product ?? null);
  const [count, setCount] = useState(10);
  const [holderName, setHolderName] = useState('');
  const [organizationId, setOrganizationId] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [maxActivations, setMaxActivations] = useState<number | null>(product?.defaultMaxActivations ?? 1);
  const [features, setFeatures] = useState<string[]>(product?.defaultFeatures ?? []);
  const [type, setType] = useState(product?.defaultType ?? 'subscription');
  const [result, setResult] = useState<License[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gen = useMutation({
    mutationFn: () =>
      api.post<{ items: License[] }>('/api/licenses/generate', {
        productId,
        count,
        holderName: holderName || null,
        organizationId,
        expiresAt: expiresAt || null,
        maxActivations,
        features,
        type,
      }),
    onSuccess: async (r) => {
      setResult(r.items);
      await qc.invalidateQueries({ queryKey: ['licenses'] });
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const keys = result?.map((l) => l.licenseKey ?? '') ?? [];
  const csv = () => {
    const blob = new Blob([`﻿Lizenzschlüssel;Produkt;Lizenznehmer;Ablaufdatum\r\n${result!.map((l) => [l.licenseKey, l.productName, l.holderName ?? '', l.expiresAt ?? ''].join(';')).join('\r\n')}\r\n`], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lizenzschluessel_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('Kundenlizenzen erzeugen')}
      description={t('Erzeugt eindeutige Lizenzschlüssel für Ihr eigenes Produkt.')}
      footer={
        result ? (
          <>
            <Button icon={<Copy className="size-4" />} onClick={() => void copyText(keys.join('\n')).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
              {t('Alle kopieren')}
            </Button>
            <Button icon={<Download className="size-4" />} onClick={csv}>
              CSV
            </Button>
            <Button variant="primary" onClick={onClose}>
              {t('Fertig')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button variant="primary" loading={gen.isPending} disabled={!productId || count < 1} onClick={() => gen.mutate()}>
              {t('{n} Schlüssel erzeugen', { n: count })}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="max-h-80 overflow-auto rounded-lg bg-zinc-50 p-3 font-mono text-sm dark:bg-zinc-800">
          {keys.map((k) => (
            <div key={k}>{k}</div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <FormError message={error} />
          <FormGrid>
            <Field label={t('Produkt')} required>
              {(id) => (
                <AsyncSelect
                  id={id}
                  url="/api/licenses/products/lookup"
                  params={{ kind: 'own' }}
                  map={((p: Product) => ({ value: p.id, label: p.name, raw: p })) as never}
                  value={productId}
                  selectedLabel={productInfo?.name}
                  onChange={(x, o) => {
                    setProductId(x);
                    const p = (o as unknown as { raw?: Product } | null)?.raw ?? null;
                    setProductInfo(p);
                    if (p) {
                      setMaxActivations(p.defaultMaxActivations ?? 1);
                      setFeatures(p.defaultFeatures);
                      if (p.defaultType) setType(p.defaultType);
                      if (p.defaultDurationMonths) {
                        const d = new Date();
                        d.setMonth(d.getMonth() + p.defaultDurationMonths);
                        setExpiresAt(d.toISOString().slice(0, 10));
                      }
                    }
                  }}
                />
              )}
            </Field>
            <Field label={t('Anzahl')}>{(id) => <Input id={id} type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Number(e.target.value))} />}</Field>
            <Field label={t('Lizenznehmer')}>{(id) => <Input id={id} value={holderName} onChange={(e) => setHolderName(e.target.value)} />}</Field>
            <Field label={t('Kunde (Organisation)')}>
              {(id) => <AsyncSelect id={id} url="/api/contacts/organizations/lookup" map={orgOption as never} value={organizationId} onChange={(x) => setOrganizationId(x)} />}
            </Field>
            <Field label={t('Lizenztyp')}>
              {(id) => (
                <Select id={id} value={type} onChange={(e) => setType(e.target.value)}>
                  {Object.entries(LICENSE_TYPES).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Gültig bis')}>{(id) => <Input id={id} type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />}</Field>
            <Field label={t('Max. Aktivierungen pro Schlüssel')} hint={t('Leer = unbegrenzt, ohne Gerätebindung')}>
              {(id) => <Input id={id} type="number" min={0} value={maxActivations ?? ''} onChange={(e) => setMaxActivations(e.target.value ? Number(e.target.value) : null)} />}
            </Field>
            <Field label={t('Funktionen (Features)')}>{() => <TagInput value={features} onChange={setFeatures} />}</Field>
          </FormGrid>
        </div>
      )}
    </Modal>
  );
}
