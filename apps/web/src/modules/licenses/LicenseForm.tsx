import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Wand2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { CustomFieldsForm } from '@/components/entity';
import { AsyncSelect, orgOption, personOption, userOption } from '@/components/ui/Combobox';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, FormError, FormGrid, Input, Select, TagInput, Textarea } from '@/components/ui/Form';
import { Card, PageHeader, PageLoader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, ApiError, errorMessage } from '@/lib/api';
import { BILLING, DIRECTIONS, LICENSE_TYPES, STORED_LICENSE_STATUS } from '@/lib/labels';
import { ProductFormModal } from './components';
import type { LicenseDetail, Product } from './types';

type FormState = {
  productId: number | null;
  name: string;
  licenseKey: string;
  generateKey: boolean;
  type: string;
  direction: 'inbound' | 'outbound';
  status: string;
  seats: number | null;
  maxActivations: number | null;
  organizationId: number | null;
  contactId: number | null;
  holderName: string;
  holderEmail: string;
  ownerUserId: number | null;
  purchaseDate: string;
  startDate: string;
  expiresAt: string;
  autoRenew: boolean;
  noticePeriodDays: number | null;
  billingCycle: string;
  cost: number | null;
  currency: string;
  orderNumber: string;
  invoiceNumber: string;
  costCenter: string;
  features: string[];
  tags: string[];
  notes: string;
  customFields: Record<string, unknown>;
};

const empty: FormState = {
  productId: null,
  name: '',
  licenseKey: '',
  generateKey: false,
  type: 'subscription',
  direction: 'inbound',
  status: 'active',
  seats: null,
  maxActivations: null,
  organizationId: null,
  contactId: null,
  holderName: '',
  holderEmail: '',
  ownerUserId: null,
  purchaseDate: '',
  startDate: new Date().toISOString().slice(0, 10),
  expiresAt: '',
  autoRenew: false,
  noticePeriodDays: null,
  billingCycle: 'yearly',
  cost: null,
  currency: 'EUR',
  orderNumber: '',
  invoiceNumber: '',
  costCenter: '',
  features: [],
  tags: [],
  notes: '',
  customFields: {},
};

function Section({ title, children, description }: { title: string; children: ReactNode; description?: string }) {
  return (
    <Card>
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-zinc-500">{description}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </Card>
  );
}

const numOrNull = (v: string) => (v === '' ? null : Number(v));

export default function LicenseFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user, hasModule, can } = useAuth();
  const [v, setV] = useState<FormState>({ ...empty, ownerUserId: user?.id ?? null });
  const [labels, setLabels] = useState<Record<string, string | null>>({ owner: user?.name ?? null });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [newProduct, setNewProduct] = useState(false);
  const existing = useQuery({ queryKey: ['license', Number(id)], queryFn: () => api.get<LicenseDetail>(`/api/licenses/${id}`), enabled: editing });
  const preProduct = sp.get('productId');
  useEffect(() => {
    const l = existing.data;
    if (!l) return;
    setV({
      productId: l.productId,
      name: l.name ?? '',
      licenseKey: l.keyMasked ? '' : (l.licenseKey ?? ''),
      generateKey: false,
      type: l.type,
      direction: l.direction,
      status: l.status,
      seats: l.seats,
      maxActivations: l.maxActivations,
      organizationId: l.organizationId,
      contactId: l.contactId,
      holderName: l.holderName ?? '',
      holderEmail: l.holderEmail ?? '',
      ownerUserId: l.ownerUserId,
      purchaseDate: l.purchaseDate ?? '',
      startDate: l.startDate ?? '',
      expiresAt: l.expiresAt ?? '',
      autoRenew: l.autoRenew,
      noticePeriodDays: l.noticePeriodDays,
      billingCycle: l.billingCycle,
      cost: l.cost,
      currency: l.currency,
      orderNumber: l.orderNumber ?? '',
      invoiceNumber: l.invoiceNumber ?? '',
      costCenter: l.costCenter ?? '',
      features: l.features,
      tags: l.tags,
      notes: l.notes ?? '',
      customFields: l.customFields,
    });
    setLabels({ product: l.productName, org: l.organizationName, contact: l.contactName, owner: l.ownerName });
  }, [existing.data]);
  useEffect(() => {
    if (preProduct && !editing)
      api.get<Product>(`/api/licenses/products/${preProduct}`).then((p) => {
        applyProduct(p);
        setLabels((l) => ({ ...l, product: p.name }));
      }, () => undefined);
  }, [preProduct, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof FormState>(k: K, x: FormState[K]) => setV((o) => ({ ...o, [k]: x }));

  function applyProduct(p: Product | null) {
    if (!p) {
      set('productId', null);
      return;
    }
    setV((o) => {
      const next = { ...o, productId: p.id };
      if (editing) return next;
      next.direction = p.kind === 'own' ? 'outbound' : 'inbound';
      if (p.defaultType) next.type = p.defaultType;
      if (p.kind === 'own') {
        next.maxActivations = p.defaultMaxActivations ?? o.maxActivations;
        next.features = p.defaultFeatures.length ? p.defaultFeatures : o.features;
        next.generateKey = true;
      }
      if (p.defaultDurationMonths && next.startDate) {
        const d = new Date(`${next.startDate}T00:00:00`);
        d.setMonth(d.getMonth() + p.defaultDurationMonths);
        next.expiresAt = d.toISOString().slice(0, 10);
      }
      return next;
    });
  }

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { ...v };
      for (const k of ['name', 'holderName', 'holderEmail', 'purchaseDate', 'startDate', 'expiresAt', 'orderNumber', 'invoiceNumber', 'costCenter', 'notes'] as const) if (body[k] === '') body[k] = null;
      if (editing && existing.data?.keyMasked) delete body.licenseKey;
      else if (body.licenseKey === '') body.licenseKey = null;
      return editing ? api.patch<LicenseDetail>(`/api/licenses/${id}`, body) : api.post<LicenseDetail>('/api/licenses', body);
    },
    onSuccess: async (l) => {
      toast.success(editing ? t('Änderungen gespeichert.') : t('Lizenz angelegt.'));
      await qc.invalidateQueries({ queryKey: ['licenses'] });
      await qc.invalidateQueries({ queryKey: ['license', l.id] });
      navigate(`/licenses/${l.id}`);
    },
    onError: (e) => {
      setFormError(errorMessage(e));
      setErrors(e instanceof ApiError ? (e.details ?? {}) : {});
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  });

  if (editing && existing.isLoading) return <PageLoader />;
  const outbound = v.direction === 'outbound';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setFormError(null);
        save.mutate();
      }}
    >
      <PageHeader
        back={{ to: editing ? `/licenses/${id}` : '/licenses', label: editing ? t('Zur Lizenz') : t('Lizenzen') }}
        title={editing ? t('Lizenz bearbeiten') : t('Neue Lizenz')}
        actions={
          <>
            <Button onClick={() => navigate(-1)}>{t('Abbrechen')}</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!v.productId}>
              {t('Speichern')}
            </Button>
          </>
        }
      />
      <div className="mx-auto max-w-4xl space-y-6">
        <FormError message={formError} />
        <Section title={t('Produkt & Art')}>
          <FormGrid>
            <Field label={t('Produkt')} required error={errors.productId}>
              {(fid) => (
                <div className="flex gap-2">
                  <div className="flex-1">
                    <AsyncSelect
                      id={fid}
                      url="/api/licenses/products/lookup"
                      map={((p: Product) => ({ value: p.id, label: p.name, hint: p.manufacturer ?? undefined, raw: p })) as never}
                      value={v.productId}
                      selectedLabel={labels.product}
                      onChange={(_x, o) => applyProduct((o as unknown as { raw?: Product } | null)?.raw ?? null)}
                    />
                  </div>
                  <Button icon={<Plus className="size-4" />} onClick={() => setNewProduct(true)} aria-label={t('Neues Produkt')} />
                </div>
              )}
            </Field>
            <Field label={t('Art')}>
              {(fid) => (
                <Select id={fid} value={v.direction} onChange={(e) => set('direction', e.target.value as FormState['direction'])}>
                  {Object.entries(DIRECTIONS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Lizenztyp')}>
              {(fid) => (
                <Select id={fid} value={v.type} onChange={(e) => set('type', e.target.value)}>
                  {Object.entries(LICENSE_TYPES).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Status')}>
              {(fid) => (
                <Select id={fid} value={v.status} onChange={(e) => set('status', e.target.value)}>
                  {Object.entries(STORED_LICENSE_STATUS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Bezeichnung')} hint={t('z. B. Abteilung, Vertrag oder Verwendungszweck')} className="sm:col-span-2">
              {(fid) => <Input id={fid} value={v.name} onChange={(e) => set('name', e.target.value)} />}
            </Field>
          </FormGrid>
        </Section>

        <Section title={t('Lizenzschlüssel & Umfang')}>
          {editing && existing.data?.keyMasked ? (
            <p className="text-sm text-zinc-500">{t('Der Lizenzschlüssel ist für Sie verborgen und bleibt unverändert.')}</p>
          ) : (
            <Field label={t('Lizenzschlüssel')} error={errors.licenseKey} hint={v.generateKey && !v.licenseKey ? t('Wird beim Speichern automatisch erzeugt.') : undefined}>
              {(fid) => (
                <div className="flex gap-2">
                  <Textarea id={fid} rows={2} className="font-mono" value={v.licenseKey} onChange={(e) => set('licenseKey', e.target.value)} placeholder={t('Schlüssel, Seriennummer oder Lizenzdatei-Inhalt')} />
                  {can('licenses.manage') && (
                    <Button
                      icon={<Wand2 className="size-4" />}
                      onClick={() => {
                        set('licenseKey', '');
                        set('generateKey', true);
                      }}
                      title={t('Automatisch erzeugen')}
                    />
                  )}
                </div>
              )}
            </Field>
          )}
          <FormGrid>
            {!outbound && (
              <Field label={t('Anzahl Plätze')} hint={t('Leer = unbegrenzt')} error={errors.seats}>
                {(fid) => <Input id={fid} type="number" min={0} value={v.seats ?? ''} onChange={(e) => set('seats', numOrNull(e.target.value))} />}
              </Field>
            )}
            {outbound && (
              <>
                <Field label={t('Max. Aktivierungen')} hint={t('Leer = unbegrenzt, ohne Gerätebindung')}>
                  {(fid) => <Input id={fid} type="number" min={0} value={v.maxActivations ?? ''} onChange={(e) => set('maxActivations', numOrNull(e.target.value))} />}
                </Field>
                <Field label={t('Funktionen (Features)')} hint={t('Werden im signierten Token an Ihre Software übermittelt')}>
                  {() => <TagInput value={v.features} onChange={(x) => set('features', x)} />}
                </Field>
              </>
            )}
          </FormGrid>
        </Section>

        <Section title={outbound ? t('Kunde / Lizenznehmer') : t('Lieferant & Verantwortung')}>
          <FormGrid>
            {hasModule('contacts') && (
              <>
                <Field label={outbound ? t('Kunde (Organisation)') : t('Lieferant (Organisation)')}>
                  {(fid) => <AsyncSelect id={fid} url="/api/contacts/organizations/lookup" map={orgOption as never} value={v.organizationId} selectedLabel={labels.org} onChange={(x) => set('organizationId', x)} />}
                </Field>
                <Field label={t('Ansprechpartner')}>
                  {(fid) => (
                    <AsyncSelect
                      id={fid}
                      url="/api/contacts/persons/lookup"
                      params={{ organizationId: v.organizationId ?? undefined }}
                      map={personOption as never}
                      value={v.contactId}
                      selectedLabel={labels.contact}
                      onChange={(x) => set('contactId', x)}
                    />
                  )}
                </Field>
              </>
            )}
            <Field label={t('Lizenznehmer (Name)')}>{(fid) => <Input id={fid} value={v.holderName} onChange={(e) => set('holderName', e.target.value)} />}</Field>
            <Field label={t('Lizenznehmer (E-Mail)')} error={errors.holderEmail}>
              {(fid) => <Input id={fid} type="email" value={v.holderEmail} onChange={(e) => set('holderEmail', e.target.value)} />}
            </Field>
            <Field label={t('Verantwortlich')} hint={t('Erhält Erinnerungen zu Ablauf und Kündigungsfrist')}>
              {(fid) => <AsyncSelect id={fid} url="/api/users/lookup" map={userOption as never} value={v.ownerUserId} selectedLabel={labels.owner} onChange={(x) => set('ownerUserId', x)} />}
            </Field>
          </FormGrid>
        </Section>

        <Section title={t('Laufzeit')} description={t('Ablaufdatum und Kündigungsfrist steuern die automatischen Erinnerungen.')}>
          <FormGrid cols={3}>
            <Field label={t('Kaufdatum')}>{(fid) => <Input id={fid} type="date" value={v.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} />}</Field>
            <Field label={t('Beginn')}>{(fid) => <Input id={fid} type="date" value={v.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field>
            <Field label={t('Ablaufdatum')} hint={t('Leer = unbefristet')} error={errors.expiresAt}>
              {(fid) => <Input id={fid} type="date" value={v.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />}
            </Field>
            <Field label={t('Kündigungsfrist (Tage)')}>{(fid) => <Input id={fid} type="number" min={0} value={v.noticePeriodDays ?? ''} onChange={(e) => set('noticePeriodDays', numOrNull(e.target.value))} />}</Field>
            <div className="flex items-end pb-2 sm:col-span-2">
              <Checkbox label={t('Verlängert sich automatisch')} checked={v.autoRenew} onChange={(c) => set('autoRenew', c)} />
            </div>
          </FormGrid>
        </Section>

        <Section title={t('Kosten')}>
          <FormGrid cols={3}>
            <Field label={t('Abrechnung')}>
              {(fid) => (
                <Select id={fid} value={v.billingCycle} onChange={(e) => set('billingCycle', e.target.value)}>
                  {Object.entries(BILLING).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('Betrag pro Zeitraum')} error={errors.cost}>
              {(fid) => <Input id={fid} type="number" step="0.01" min={0} value={v.cost ?? ''} onChange={(e) => set('cost', numOrNull(e.target.value))} />}
            </Field>
            <Field label={t('Währung')}>{(fid) => <Input id={fid} value={v.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />}</Field>
            <Field label={t('Bestellnummer')}>{(fid) => <Input id={fid} value={v.orderNumber} onChange={(e) => set('orderNumber', e.target.value)} />}</Field>
            <Field label={t('Rechnungsnummer')}>{(fid) => <Input id={fid} value={v.invoiceNumber} onChange={(e) => set('invoiceNumber', e.target.value)} />}</Field>
            <Field label={t('Kostenstelle')}>{(fid) => <Input id={fid} value={v.costCenter} onChange={(e) => set('costCenter', e.target.value)} />}</Field>
          </FormGrid>
        </Section>

        <Section title={t('Weitere Angaben')}>
          <Field label={t('Schlagwörter')}>{() => <TagInput value={v.tags} onChange={(x) => set('tags', x)} placeholder={t('z. B. Marketing, Pflicht, Cloud')} />}</Field>
          <CustomFieldsForm entityType="license" value={v.customFields} onChange={(x) => set('customFields', x)} errors={errors} />
          <Field label={t('Notizen')}>{(fid) => <Textarea id={fid} rows={4} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
        </Section>
        <div className="flex justify-end gap-2 pb-8">
          <Button onClick={() => navigate(-1)}>{t('Abbrechen')}</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!v.productId}>
            {t('Speichern')}
          </Button>
        </div>
      </div>
      {newProduct && (
        <ProductFormModal
          product={null}
          onClose={() => setNewProduct(false)}
          onSaved={(p) => {
            applyProduct(p);
            setLabels((l) => ({ ...l, product: p.name }));
          }}
        />
      )}
    </form>
  );
}
