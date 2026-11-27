import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { requireAuth, requirePermission } from '../../core/auth/session';
import { timestamps } from '../../db/coreMigrations';
import { insertId, nowIso, paginate, whereSearch } from '../../db/index';
import { notFound } from '../../lib/errors';
import type { TableColumn } from '../../lib/tabular';
import { parse, patchSchema, zOptEmail, zOptText, zPage, zTags } from '../../lib/validation';
import { auditChange, getOr404, jsonArray, jsonObject, sendTable, zExportQuery, type ImportResult } from '../common';
import type { ServerModule } from '../types';

export const ORG_KINDS = ['customer', 'supplier', 'partner', 'other'] as const;
const KIND_LABELS: Record<string, string> = { customer: 'Kunde', supplier: 'Lieferant', partner: 'Partner', other: 'Sonstige' };

type OrgRow = Record<string, unknown> & { id: number; name: string };
type PersonRow = Record<string, unknown> & { id: number; first_name: string | null; last_name: string };

function mapOrg(r: OrgRow) {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    customerNumber: r.customer_number,
    email: r.email,
    phone: r.phone,
    website: r.website,
    street: r.street,
    postalCode: r.postal_code,
    city: r.city,
    country: r.country,
    vatId: r.vat_id,
    notes: r.notes,
    tags: jsonArray(r.tags),
    customFields: jsonObject(r.custom_fields),
    contactCount: r.contact_count !== undefined ? Number(r.contact_count) : undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function personName(r: { first_name?: unknown; last_name?: unknown }): string {
  return [r.first_name, r.last_name].filter(Boolean).join(' ');
}

function mapPerson(r: PersonRow) {
  return {
    id: r.id,
    organizationId: r.organization_id,
    organizationName: r.organization_name ?? null,
    salutation: r.salutation,
    firstName: r.first_name,
    lastName: r.last_name,
    fullName: personName(r),
    position: r.position,
    department: r.department,
    email: r.email,
    phone: r.phone,
    mobile: r.mobile,
    notes: r.notes,
    customFields: jsonObject(r.custom_fields),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const orgBody = z.object({
  name: z.string().trim().min(1).max(200),
  kind: z.enum(ORG_KINDS).default('customer'),
  customerNumber: zOptText(50),
  email: zOptEmail,
  phone: zOptText(50),
  website: zOptText(255),
  street: zOptText(200),
  postalCode: zOptText(20),
  city: zOptText(100),
  country: zOptText(100),
  vatId: zOptText(50),
  notes: zOptText(10_000),
  tags: zTags,
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const personBody = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  salutation: zOptText(20),
  firstName: zOptText(100),
  lastName: z.string().trim().min(1).max(100),
  position: zOptText(100),
  department: zOptText(100),
  email: zOptEmail,
  phone: zOptText(50),
  mobile: zOptText(50),
  notes: zOptText(10_000),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

function orgRecord(b: Partial<z.infer<typeof orgBody>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    name: 'name',
    kind: 'kind',
    customerNumber: 'customer_number',
    email: 'email',
    phone: 'phone',
    website: 'website',
    street: 'street',
    postalCode: 'postal_code',
    city: 'city',
    country: 'country',
    vatId: 'vat_id',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(map)) if ((b as Record<string, unknown>)[k] !== undefined) out[col] = (b as Record<string, unknown>)[k];
  if (b.tags !== undefined) out.tags = JSON.stringify(b.tags ?? []);
  return out;
}

function personRecord(b: Partial<z.infer<typeof personBody>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    organizationId: 'organization_id',
    salutation: 'salutation',
    firstName: 'first_name',
    lastName: 'last_name',
    position: 'position',
    department: 'department',
    email: 'email',
    phone: 'phone',
    mobile: 'mobile',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(map)) if ((b as Record<string, unknown>)[k] !== undefined) out[col] = (b as Record<string, unknown>)[k];
  return out;
}

const orgColumns: TableColumn<ReturnType<typeof mapOrg>>[] = [
  { header: 'Name', value: (r) => r.name, width: 30 },
  { header: 'Art', value: (r) => KIND_LABELS[String(r.kind)] ?? String(r.kind) },
  { header: 'Kundennummer', value: (r) => r.customerNumber as string },
  { header: 'E-Mail', value: (r) => r.email as string, width: 28 },
  { header: 'Telefon', value: (r) => r.phone as string },
  { header: 'Website', value: (r) => r.website as string },
  { header: 'Straße', value: (r) => r.street as string },
  { header: 'PLZ', value: (r) => r.postalCode as string },
  { header: 'Ort', value: (r) => r.city as string },
  { header: 'Land', value: (r) => r.country as string },
  { header: 'USt-IdNr.', value: (r) => r.vatId as string },
  { header: 'Ansprechpartner', value: (r) => r.contactCount ?? 0 },
  { header: 'Schlagwörter', value: (r) => r.tags.join(', ') },
  { header: 'Notizen', value: (r) => r.notes as string, width: 40 },
];

async function register(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const view = { preHandler: requirePermission('contacts.view') };
  const manage = { preHandler: requirePermission('contacts.manage') };
  const db = ctx.db;

  const contactCount = db.raw('(SELECT COUNT(*) FROM contacts c WHERE c.organization_id = organizations.id) as contact_count');

  function orgListQuery(q: { q?: string; kind?: string; tag?: string }) {
    const qb = db('organizations').select('organizations.*', contactCount);
    whereSearch(qb, q.q, ['organizations.name', 'organizations.customer_number', 'organizations.email', 'organizations.city']);
    if (q.kind) qb.where('organizations.kind', q.kind);
    if (q.tag) qb.whereRaw('LOWER(organizations.tags) LIKE ?', [`%"${q.tag.toLowerCase().replace(/[%_"]/g, '')}"%`]);
    return qb;
  }
  const orgSort: Record<string, string> = { name: 'organizations.name', kind: 'organizations.kind', city: 'organizations.city', createdAt: 'organizations.created_at', updatedAt: 'organizations.updated_at' };
  const orgFilter = z.object({ kind: z.enum(ORG_KINDS).optional(), tag: z.string().max(50).optional() });

  // ------------------------------------------------------------ organizations

  app.get('/organizations', view, async (req) => {
    const q = parse(zPage.merge(orgFilter), req.query);
    const page = await paginate<OrgRow>(orgListQuery(q), { ...q, order: [{ column: orgSort[q.sort ?? 'name'] ?? 'organizations.name', dir: q.dir }] });
    return { ...page, items: page.items.map(mapOrg) };
  });

  app.get('/organizations/lookup', async (req) => {
    requireAuth(req);
    const { q, kind } = parse(z.object({ q: z.string().max(100).optional(), kind: z.enum(ORG_KINDS).optional() }), req.query);
    const qb = db('organizations').select('id', 'name', 'kind', 'city').orderBy('name').limit(30);
    whereSearch(qb, q, ['name', 'customer_number']);
    if (kind) qb.where('kind', kind);
    return qb;
  });

  app.get('/organizations/export', view, async (req, reply) => {
    const q = parse(zExportQuery.merge(zPage.pick({ q: true })).merge(orgFilter), req.query);
    const rows = ((await orgListQuery(q).orderBy('organizations.name')) as OrgRow[]).map(mapOrg);
    return sendTable(reply, q.format, 'Organisationen', orgColumns, rows);
  });

  app.get('/organizations/:id', view, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<OrgRow>(db, 'organizations', id, 'Organisation nicht gefunden.');
    const persons = (await db('contacts').where({ organization_id: id }).orderBy(['last_name', 'first_name'])) as PersonRow[];
    return { ...mapOrg(row), contacts: persons.map(mapPerson) };
  });

  app.post('/organizations', manage, async (req, reply) => {
    const body = parse(orgBody, req.body);
    const custom = await ctx.customFields.validate('organization', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'organizations', {
      ...orgRecord(body),
      tags: JSON.stringify(body.tags ?? []),
      custom_fields: JSON.stringify(custom),
      created_at: now,
      updated_at: now,
      created_by: req.auth!.user.id,
      updated_by: req.auth!.user.id,
    });
    await auditChange(ctx, req, 'organization.created', 'organization', id, body.name);
    reply.status(201);
    return mapOrg(await getOr404<OrgRow>(db, 'organizations', id));
  });

  app.patch('/organizations/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const before = await getOr404<OrgRow>(db, 'organizations', id, 'Organisation nicht gefunden.');
    const body = parse(patchSchema(orgBody), req.body);
    const update: Record<string, unknown> = { ...orgRecord(body), updated_at: nowIso(), updated_by: req.auth!.user.id };
    if (body.customFields !== undefined) update.custom_fields = JSON.stringify(await ctx.customFields.validate('organization', body.customFields, jsonObject(before.custom_fields)));
    await db('organizations').where({ id }).update(update);
    const after = await getOr404<OrgRow>(db, 'organizations', id);
    await auditChange(ctx, req, 'organization.updated', 'organization', id, String(after.name), before, after);
    return mapOrg(after);
  });

  app.delete('/organizations/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<OrgRow>(db, 'organizations', id, 'Organisation nicht gefunden.');
    await db('organizations').where({ id }).delete();
    await ctx.files.removeForEntity('organization', String(id));
    await auditChange(ctx, req, 'organization.deleted', 'organization', id, row.name);
    return { ok: true };
  });

  app.post('/organizations/import', manage, async (req) => {
    const { rows } = parse(z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(10_000) }), req.body);
    const result: ImportResult = { created: 0, updated: 0, errors: [] };
    const now = nowIso();
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i]!;
      const kindRaw = String(raw.kind ?? '').toLowerCase();
      const kind = ORG_KINDS.find((k) => k === kindRaw) ?? Object.entries(KIND_LABELS).find(([, l]) => l.toLowerCase() === kindRaw)?.[0] ?? 'customer';
      const r = orgBody.safeParse({ ...raw, kind, tags: typeof raw.tags === 'string' ? raw.tags.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : raw.tags });
      if (!r.success) {
        result.errors.push({ row: i + 1, message: r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
        continue;
      }
      const existing = (await db('organizations').whereRaw('LOWER(name) = ?', [r.data.name.toLowerCase()]).first()) as OrgRow | undefined;
      if (existing) {
        await db('organizations').where({ id: existing.id }).update({ ...orgRecord(r.data), updated_at: now, updated_by: req.auth!.user.id });
        result.updated++;
      } else {
        await insertId(db, 'organizations', { ...orgRecord(r.data), tags: JSON.stringify(r.data.tags ?? []), custom_fields: '{}', created_at: now, updated_at: now, created_by: req.auth!.user.id, updated_by: req.auth!.user.id });
        result.created++;
      }
    }
    await ctx.audit.fromRequest(req, { action: 'organization.imported', entityType: 'organization', summary: `${result.created} angelegt, ${result.updated} aktualisiert` });
    return result;
  });

  // ------------------------------------------------------------ persons

  const personSelect = () =>
    db('contacts').leftJoin('organizations', 'organizations.id', 'contacts.organization_id').select('contacts.*', 'organizations.name as organization_name');

  app.get('/persons', view, async (req) => {
    const q = parse(zPage.extend({ organizationId: z.coerce.number().int().optional() }), req.query);
    const qb = personSelect();
    whereSearch(qb, q.q, ['contacts.first_name', 'contacts.last_name', 'contacts.email', 'contacts.phone', 'organizations.name']);
    if (q.organizationId) qb.where('contacts.organization_id', q.organizationId);
    const sort: Record<string, string> = { lastName: 'contacts.last_name', firstName: 'contacts.first_name', organization: 'organizations.name', email: 'contacts.email', createdAt: 'contacts.created_at' };
    const page = await paginate<PersonRow>(qb, { ...q, order: [{ column: sort[q.sort ?? 'lastName'] ?? 'contacts.last_name', dir: q.dir }] });
    return { ...page, items: page.items.map(mapPerson) };
  });

  app.get('/persons/lookup', async (req) => {
    requireAuth(req);
    const { q, organizationId } = parse(z.object({ q: z.string().max(100).optional(), organizationId: z.coerce.number().int().optional() }), req.query);
    const qb = personSelect().orderBy('contacts.last_name').limit(30);
    whereSearch(qb, q, ['contacts.first_name', 'contacts.last_name', 'contacts.email']);
    if (organizationId) qb.where('contacts.organization_id', organizationId);
    return ((await qb) as PersonRow[]).map((r) => ({ id: r.id, name: personName(r), email: r.email, organizationName: r.organization_name ?? null }));
  });

  app.get('/persons/:id', view, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = (await personSelect().where('contacts.id', id).first()) as PersonRow | undefined;
    if (!row) throw notFound('Kontakt nicht gefunden.');
    return mapPerson(row);
  });

  app.post('/persons', manage, async (req, reply) => {
    const body = parse(personBody, req.body);
    if (body.organizationId) await getOr404(db, 'organizations', body.organizationId, 'Organisation nicht gefunden.');
    const custom = await ctx.customFields.validate('contact', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'contacts', {
      ...personRecord(body),
      custom_fields: JSON.stringify(custom),
      created_at: now,
      updated_at: now,
      created_by: req.auth!.user.id,
      updated_by: req.auth!.user.id,
    });
    await auditChange(ctx, req, 'contact.created', 'contact', id, personName({ first_name: body.firstName, last_name: body.lastName }));
    reply.status(201);
    return mapPerson((await personSelect().where('contacts.id', id).first()) as PersonRow);
  });

  app.patch('/persons/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const before = await getOr404<PersonRow>(db, 'contacts', id, 'Kontakt nicht gefunden.');
    const body = parse(patchSchema(personBody), req.body);
    if (body.organizationId) await getOr404(db, 'organizations', body.organizationId, 'Organisation nicht gefunden.');
    const update: Record<string, unknown> = { ...personRecord(body), updated_at: nowIso(), updated_by: req.auth!.user.id };
    if (body.customFields !== undefined) update.custom_fields = JSON.stringify(await ctx.customFields.validate('contact', body.customFields, jsonObject(before.custom_fields)));
    await db('contacts').where({ id }).update(update);
    const after = await getOr404<PersonRow>(db, 'contacts', id);
    await auditChange(ctx, req, 'contact.updated', 'contact', id, personName(after), before, after);
    return mapPerson((await personSelect().where('contacts.id', id).first()) as PersonRow);
  });

  app.delete('/persons/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<PersonRow>(db, 'contacts', id, 'Kontakt nicht gefunden.');
    await db('contacts').where({ id }).delete();
    await auditChange(ctx, req, 'contact.deleted', 'contact', id, personName(row));
    return { ok: true };
  });
}

export const contactsModule: ServerModule = {
  id: 'contacts',
  name: 'Kontakte',
  description: 'Kunden, Lieferanten und Ansprechpartner verwalten',
  version: '1.0.0',
  icon: 'building-2',
  permissions: [
    { key: 'contacts.view', module: 'contacts', label: 'Kontakte ansehen' },
    { key: 'contacts.manage', module: 'contacts', label: 'Kontakte anlegen, bearbeiten und löschen' },
  ],
  defaultRolePermissions: { manager: ['contacts.view', 'contacts.manage'], user: ['contacts.view'], viewer: ['contacts.view'] },
  migrations: [
    {
      name: '20261127_0100_contacts_init',
      async up(knex) {
        await knex.schema.createTable('organizations', (t) => {
          t.increments('id').primary();
          t.string('name', 200).notNullable();
          t.string('kind', 20).notNullable().defaultTo('customer');
          t.string('customer_number', 50).nullable();
          t.string('email', 255).nullable();
          t.string('phone', 50).nullable();
          t.string('website', 255).nullable();
          t.string('street', 200).nullable();
          t.string('postal_code', 20).nullable();
          t.string('city', 100).nullable();
          t.string('country', 100).nullable();
          t.string('vat_id', 50).nullable();
          t.text('notes').nullable();
          t.text('tags').nullable();
          t.text('custom_fields').nullable();
          timestamps(t);
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.integer('updated_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['name']);
          t.index(['kind']);
        });
        await knex.schema.createTable('contacts', (t) => {
          t.increments('id').primary();
          t.integer('organization_id').unsigned().nullable().references('id').inTable('organizations').onDelete('SET NULL');
          t.string('salutation', 20).nullable();
          t.string('first_name', 100).nullable();
          t.string('last_name', 100).notNullable();
          t.string('position', 100).nullable();
          t.string('department', 100).nullable();
          t.string('email', 255).nullable();
          t.string('phone', 50).nullable();
          t.string('mobile', 50).nullable();
          t.text('notes').nullable();
          t.text('custom_fields').nullable();
          timestamps(t);
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.integer('updated_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['last_name']);
          t.index(['organization_id']);
        });
      },
      async down(knex) {
        await knex.schema.dropTableIfExists('contacts');
        await knex.schema.dropTableIfExists('organizations');
      },
    },
  ],
  init(ctx) {
    ctx.entities.register({
      type: 'organization',
      label: 'Organisation',
      module: 'contacts',
      view: 'contacts.view',
      edit: 'contacts.manage',
      customFields: true,
      exists: async (id) => !!(await ctx.db('organizations').where({ id: Number(id) }).first('id')),
    });
    ctx.entities.register({
      type: 'contact',
      label: 'Ansprechpartner',
      module: 'contacts',
      view: 'contacts.view',
      edit: 'contacts.manage',
      customFields: true,
      exists: async (id) => !!(await ctx.db('contacts').where({ id: Number(id) }).first('id')),
    });
  },
  register,
  async search(ctx, auth, q) {
    if (!hasPermission(auth.permissions, 'contacts.view')) return [];
    const orgs = (await whereSearch(ctx.db('organizations').select('id', 'name', 'city', 'kind').limit(8), q, ['name', 'customer_number', 'email', 'city'])) as Array<{
      id: number;
      name: string;
      city: string | null;
      kind: string;
    }>;
    const persons = (await whereSearch(
      ctx.db('contacts').leftJoin('organizations', 'organizations.id', 'contacts.organization_id').select('contacts.id', 'contacts.first_name', 'contacts.last_name', 'contacts.email', 'organizations.name as org').limit(8),
      q,
      ['contacts.first_name', 'contacts.last_name', 'contacts.email'],
    )) as Array<{ id: number; first_name: string | null; last_name: string; email: string | null; org: string | null }>;
    return [
      ...orgs.map((o) => ({ module: 'contacts', type: 'organization', id: o.id, title: o.name, subtitle: [KIND_LABELS[o.kind], o.city].filter(Boolean).join(' · '), url: `/contacts/organizations/${o.id}` })),
      ...persons.map((p) => ({ module: 'contacts', type: 'contact', id: p.id, title: personName(p), subtitle: [p.org, p.email].filter(Boolean).join(' · '), url: `/contacts/persons/${p.id}` })),
    ];
  },
  async dashboard(ctx, auth) {
    if (!hasPermission(auth.permissions, 'contacts.view')) return [];
    const [orgs, persons, customers, suppliers] = await Promise.all([
      ctx.db('organizations').count({ c: '*' }).first(),
      ctx.db('contacts').count({ c: '*' }).first(),
      ctx.db('organizations').where('kind', 'customer').count({ c: '*' }).first(),
      ctx.db('organizations').where('kind', 'supplier').count({ c: '*' }).first(),
    ]);
    const n = (r: unknown) => Number((r as { c: number | string } | undefined)?.c ?? 0);
    return [
      {
        id: 'contacts.stats',
        module: 'contacts',
        title: 'Kontakte',
        type: 'stats',
        order: 40,
        data: [
          { label: 'Organisationen', value: n(orgs), link: '/contacts/organizations' },
          { label: 'Kunden', value: n(customers), link: '/contacts/organizations?kind=customer' },
          { label: 'Lieferanten', value: n(suppliers), link: '/contacts/organizations?kind=supplier' },
          { label: 'Ansprechpartner', value: n(persons), link: '/contacts/persons' },
        ],
      },
    ];
  },
};
