import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CustomFieldsForm } from '@/components/entity';
import { AsyncSelect, orgOption } from '@/components/ui/Combobox';
import { Button } from '@/components/ui/Button';
import { Field, FormError, FormGrid, Input, Select, TagInput, Textarea } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, ApiError, errorMessage } from '@/lib/api';
import { ORG_KINDS } from '@/lib/labels';

export interface Organization {
  id: number;
  name: string;
  kind: string;
  customerNumber: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  vatId: string | null;
  notes: string | null;
  tags: string[];
  customFields: Record<string, unknown>;
  contactCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Person {
  id: number;
  organizationId: number | null;
  organizationName: string | null;
  salutation: string | null;
  firstName: string | null;
  lastName: string;
  fullName: string;
  position: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  notes: string | null;
  customFields: Record<string, unknown>;
}

function useSave<T>(url: string, method: 'post' | 'patch', invalidate: string[], onDone: (r: T) => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: (body: unknown) => (method === 'post' ? api.post<T>(url, body) : api.patch<T>(url, body)),
    onSuccess: async (r) => {
      toast.success(t('Gespeichert.'));
      for (const k of invalidate) await qc.invalidateQueries({ queryKey: [k] });
      onDone(r);
    },
    onError: (e) => {
      setError(errorMessage(e));
      setDetails(e instanceof ApiError ? (e.details ?? {}) : {});
    },
  });
  return { ...m, error, details };
}

const nn = (s: string) => (s.trim() === '' ? null : s);

export function OrganizationForm({ org, onClose, onSaved }: { org: Organization | null; onClose: () => void; onSaved?: (o: Organization) => void }) {
  const [v, setV] = useState({
    name: org?.name ?? '',
    kind: org?.kind ?? 'customer',
    customerNumber: org?.customerNumber ?? '',
    email: org?.email ?? '',
    phone: org?.phone ?? '',
    website: org?.website ?? '',
    street: org?.street ?? '',
    postalCode: org?.postalCode ?? '',
    city: org?.city ?? '',
    country: org?.country ?? 'Deutschland',
    vatId: org?.vatId ?? '',
    notes: org?.notes ?? '',
    tags: org?.tags ?? [],
    customFields: org?.customFields ?? {},
  });
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const save = useSave<Organization>(org ? `/api/contacts/organizations/${org.id}` : '/api/contacts/organizations', org ? 'patch' : 'post', ['organizations', 'organization'], (r) => {
    onSaved?.(r);
    onClose();
  });
  const submit = () =>
    save.mutate({
      ...v,
      customerNumber: nn(v.customerNumber),
      email: nn(v.email),
      phone: nn(v.phone),
      website: nn(v.website),
      street: nn(v.street),
      postalCode: nn(v.postalCode),
      city: nn(v.city),
      country: nn(v.country),
      vatId: nn(v.vatId),
      notes: nn(v.notes),
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={org ? t('Organisation bearbeiten') : t('Neue Organisation')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={!v.name} onClick={submit}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={save.error} />
        <FormGrid>
          <Field label={t('Name')} required error={save.details.name}>
            {(id) => <Input id={id} value={v.name} onChange={(e) => set('name', e.target.value)} />}
          </Field>
          <Field label={t('Art')}>
            {(id) => (
              <Select id={id} value={v.kind} onChange={(e) => set('kind', e.target.value)}>
                {Object.entries(ORG_KINDS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Kundennummer')}>{(id) => <Input id={id} value={v.customerNumber} onChange={(e) => set('customerNumber', e.target.value)} />}</Field>
          <Field label={t('USt-IdNr.')}>{(id) => <Input id={id} value={v.vatId} onChange={(e) => set('vatId', e.target.value)} />}</Field>
          <Field label={t('E-Mail')} error={save.details.email}>
            {(id) => <Input id={id} type="email" value={v.email} onChange={(e) => set('email', e.target.value)} />}
          </Field>
          <Field label={t('Telefon')}>{(id) => <Input id={id} value={v.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
          <Field label={t('Website')} className="sm:col-span-2">
            {(id) => <Input id={id} value={v.website} onChange={(e) => set('website', e.target.value)} placeholder="https://" />}
          </Field>
          <Field label={t('Straße')} className="sm:col-span-2">
            {(id) => <Input id={id} value={v.street} onChange={(e) => set('street', e.target.value)} />}
          </Field>
          <div className="grid grid-cols-[7rem_1fr] gap-3 sm:col-span-2">
            <Field label={t('PLZ')}>{(id) => <Input id={id} value={v.postalCode} onChange={(e) => set('postalCode', e.target.value)} />}</Field>
            <Field label={t('Ort')}>{(id) => <Input id={id} value={v.city} onChange={(e) => set('city', e.target.value)} />}</Field>
          </div>
          <Field label={t('Land')}>{(id) => <Input id={id} value={v.country} onChange={(e) => set('country', e.target.value)} />}</Field>
          <Field label={t('Schlagwörter')}>{() => <TagInput value={v.tags} onChange={(x) => set('tags', x)} />}</Field>
        </FormGrid>
        <CustomFieldsForm entityType="organization" value={v.customFields} onChange={(x) => set('customFields', x)} errors={save.details} />
        <Field label={t('Notizen')}>{(id) => <Textarea id={id} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

export function PersonForm({ person, organization, onClose }: { person: Person | null; organization?: { id: number; name: string } | null; onClose: () => void }) {
  const [v, setV] = useState({
    organizationId: person?.organizationId ?? organization?.id ?? null,
    salutation: person?.salutation ?? '',
    firstName: person?.firstName ?? '',
    lastName: person?.lastName ?? '',
    position: person?.position ?? '',
    department: person?.department ?? '',
    email: person?.email ?? '',
    phone: person?.phone ?? '',
    mobile: person?.mobile ?? '',
    notes: person?.notes ?? '',
    customFields: person?.customFields ?? {},
  });
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const save = useSave<Person>(person ? `/api/contacts/persons/${person.id}` : '/api/contacts/persons', person ? 'patch' : 'post', ['persons', 'person', 'organization', 'organizations'], () => onClose());
  const submit = () =>
    save.mutate({
      ...v,
      salutation: nn(v.salutation),
      firstName: nn(v.firstName),
      position: nn(v.position),
      department: nn(v.department),
      email: nn(v.email),
      phone: nn(v.phone),
      mobile: nn(v.mobile),
      notes: nn(v.notes),
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={person ? t('Ansprechpartner bearbeiten') : t('Neuer Ansprechpartner')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} disabled={!v.lastName} onClick={submit}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={save.error} />
        <FormGrid>
          <Field label={t('Organisation')} className="sm:col-span-2">
            {(id) => <AsyncSelect id={id} url="/api/contacts/organizations/lookup" map={orgOption as never} value={v.organizationId} selectedLabel={person?.organizationName ?? organization?.name} onChange={(x) => set('organizationId', x)} />}
          </Field>
          <Field label={t('Anrede')}>
            {(id) => (
              <Select id={id} value={v.salutation} onChange={(e) => set('salutation', e.target.value)}>
                <option value="">–</option>
                <option value="Frau">{t('Frau')}</option>
                <option value="Herr">{t('Herr')}</option>
                <option value="Divers">{t('Divers')}</option>
              </Select>
            )}
          </Field>
          <div />
          <Field label={t('Vorname')}>{(id) => <Input id={id} value={v.firstName} onChange={(e) => set('firstName', e.target.value)} />}</Field>
          <Field label={t('Nachname')} required error={save.details.lastName}>
            {(id) => <Input id={id} value={v.lastName} onChange={(e) => set('lastName', e.target.value)} />}
          </Field>
          <Field label={t('Position')}>{(id) => <Input id={id} value={v.position} onChange={(e) => set('position', e.target.value)} />}</Field>
          <Field label={t('Abteilung')}>{(id) => <Input id={id} value={v.department} onChange={(e) => set('department', e.target.value)} />}</Field>
          <Field label={t('E-Mail')} error={save.details.email}>
            {(id) => <Input id={id} type="email" value={v.email} onChange={(e) => set('email', e.target.value)} />}
          </Field>
          <Field label={t('Telefon')}>{(id) => <Input id={id} value={v.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
          <Field label={t('Mobil')}>{(id) => <Input id={id} value={v.mobile} onChange={(e) => set('mobile', e.target.value)} />}</Field>
        </FormGrid>
        <CustomFieldsForm entityType="contact" value={v.customFields} onChange={(x) => set('customFields', x)} errors={save.details} />
        <Field label={t('Notizen')}>{(id) => <Textarea id={id} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}
