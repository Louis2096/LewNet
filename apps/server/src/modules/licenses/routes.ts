import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { requireAuth, requirePermission } from '../../core/auth/session';
import { insertId, nowIso, paginate, todayIso, whereSearch } from '../../db/index';
import { publicKeyJwk } from '../../lib/crypto';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { importBool, importDate, importNumber, type TableColumn } from '../../lib/tabular';
import { parse, patchSchema, zOptDate, zOptEmail, zOptText, zPage, zTags } from '../../lib/validation';
import { amountToCents, auditChange, ensureExists, getOr404, jsonObject, sendTable, userNameMap, zExportQuery, type ImportResult } from '../common';
import {
  addMonthsIso,
  ASSIGNEE_TYPES,
  BILLING_CYCLES,
  BILLING_LABELS,
  DIRECTIONS,
  EFFECTIVE_STATUSES,
  keyEntropyBits,
  generateKey,
  LICENSE_STATUSES,
  LICENSE_TYPES,
  mapLicense,
  mapProduct,
  PRODUCT_KINDS,
  signingKeys,
  STATUS_LABELS,
  TYPE_LABELS,
  uniqueKey,
  whereEffectiveStatus,
  type License,
  type LicenseRow,
} from './model';

const licenseBody = z.object({
  productId: z.number().int().positive(),
  name: zOptText(200),
  licenseKey: zOptText(2000),
  generateKey: z.boolean().optional(),
  type: z.enum(LICENSE_TYPES).default('subscription'),
  direction: z.enum(DIRECTIONS).default('inbound'),
  status: z.enum(LICENSE_STATUSES).default('active'),
  seats: z.number().int().min(0).max(10_000_000).nullable().optional(),
  maxActivations: z.number().int().min(0).max(1_000_000).nullable().optional(),
  organizationId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  holderName: zOptText(200),
  holderEmail: zOptEmail,
  ownerUserId: z.number().int().positive().nullable().optional(),
  purchaseDate: zOptDate,
  startDate: zOptDate,
  expiresAt: zOptDate,
  autoRenew: z.boolean().default(false),
  noticePeriodDays: z.number().int().min(0).max(3650).nullable().optional(),
  billingCycle: z.enum(BILLING_CYCLES).default('once'),
  cost: z.number().min(0).max(1e12).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  orderNumber: zOptText(100),
  invoiceNumber: zOptText(100),
  costCenter: zOptText(100),
  features: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
  tags: zTags,
  notes: zOptText(20_000),
  customFields: z.record(z.string(), z.unknown()).optional(),
});
type LicenseBody = z.infer<typeof licenseBody>;

const productBody = z.object({
  name: z.string().trim().min(1).max(200),
  kind: z.enum(PRODUCT_KINDS).default('external'),
  productCode: z
    .union([z.string().trim().regex(/^[A-Za-z0-9._-]{1,100}$/, 'Nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich'), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' ? null : v)),
  manufacturer: zOptText(200),
  vendorId: z.number().int().positive().nullable().optional(),
  category: zOptText(100),
  version: zOptText(50),
  website: zOptText(255),
  description: zOptText(5000),
  keyTemplate: zOptText(200),
  defaultType: z.enum(LICENSE_TYPES).nullable().optional(),
  defaultDurationMonths: z.number().int().min(1).max(1200).nullable().optional(),
  defaultMaxActivations: z.number().int().min(0).max(1_000_000).nullable().optional(),
  defaultFeatures: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
  notes: zOptText(10_000),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

function licenseRecord(b: Partial<LicenseBody>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    productId: 'product_id',
    name: 'name',
    licenseKey: 'license_key',
    type: 'type',
    direction: 'direction',
    status: 'status',
    seats: 'seats',
    maxActivations: 'max_activations',
    organizationId: 'organization_id',
    contactId: 'contact_id',
    holderName: 'holder_name',
    holderEmail: 'holder_email',
    ownerUserId: 'owner_user_id',
    purchaseDate: 'purchase_date',
    startDate: 'start_date',
    expiresAt: 'expires_at',
    autoRenew: 'auto_renew',
    noticePeriodDays: 'notice_period_days',
    billingCycle: 'billing_cycle',
    currency: 'currency',
    orderNumber: 'order_number',
    invoiceNumber: 'invoice_number',
    costCenter: 'cost_center',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(map)) if ((b as Record<string, unknown>)[k] !== undefined) out[col] = (b as Record<string, unknown>)[k];
  if (b.cost !== undefined) out.cost_cents = amountToCents(b.cost);
  if (b.features !== undefined) out.features = JSON.stringify(b.features ?? []);
  if (b.tags !== undefined) out.tags = JSON.stringify(b.tags ?? []);
  return out;
}

function productRecord(b: Partial<z.infer<typeof productBody>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    name: 'name',
    kind: 'kind',
    productCode: 'product_code',
    manufacturer: 'manufacturer',
    vendorId: 'vendor_id',
    category: 'category',
    version: 'version',
    website: 'website',
    description: 'description',
    keyTemplate: 'key_template',
    defaultType: 'default_type',
    defaultDurationMonths: 'default_duration_months',
    defaultMaxActivations: 'default_max_activations',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(map)) if ((b as Record<string, unknown>)[k] !== undefined) out[col] = (b as Record<string, unknown>)[k];
  if (b.defaultFeatures !== undefined) out.default_features = JSON.stringify(b.defaultFeatures ?? []);
  return out;
}

export const licenseFilter = z.object({
  status: z.enum([...EFFECTIVE_STATUSES, 'valid']).optional(),
  productId: z.coerce.number().int().optional(),
  organizationId: z.coerce.number().int().optional(),
  ownerUserId: z.coerce.number().int().optional(),
  type: z.enum(LICENSE_TYPES).optional(),
  direction: z.enum(DIRECTIONS).optional(),
  category: z.string().max(100).optional(),
  tag: z.string().max(50).optional(),
  expiresFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expiresTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type LicenseFilter = z.infer<typeof licenseFilter> & { q?: string };

export function licenseBaseQuery(db: Knex): Knex.QueryBuilder {
  return db('licenses')
    .join('license_products', 'license_products.id', 'licenses.product_id')
    .leftJoin('organizations', 'organizations.id', 'licenses.organization_id')
    .leftJoin('contacts', 'contacts.id', 'licenses.contact_id')
    .leftJoin('users as owner', 'owner.id', 'licenses.owner_user_id')
    .select(
      'licenses.*',
      'license_products.name as product_name',
      'license_products.product_code as product_code',
      'license_products.category as product_category',
      'license_products.manufacturer as product_manufacturer',
      'organizations.name as organization_name',
      'owner.name as owner_name',
      db.raw("TRIM(CONCAT_WS(' ', contacts.first_name, contacts.last_name)) as contact_name"),
      db.raw('(SELECT COUNT(*) FROM license_assignments a WHERE a.license_id = licenses.id AND a.released_at IS NULL) as assigned_count'),
      db.raw('(SELECT COUNT(*) FROM license_activations v WHERE v.license_id = licenses.id AND v.deactivated_at IS NULL) as activation_count'),
    );
}

export function applyLicenseFilter(ctx: AppContext, qb: Knex.QueryBuilder, f: LicenseFilter, canSeeKeys: boolean): Knex.QueryBuilder {
  const cols = ['licenses.name', 'license_products.name', 'license_products.manufacturer', 'licenses.holder_name', 'organizations.name', 'licenses.order_number', 'licenses.invoice_number', 'licenses.cost_center'];
  if (canSeeKeys) cols.push('licenses.license_key');
  whereSearch(qb, f.q, cols);
  if (f.status) whereEffectiveStatus(qb, f.status, ctx.settings.get<number>('licenses.expiringDays'));
  if (f.productId) qb.where('licenses.product_id', f.productId);
  if (f.organizationId) qb.where('licenses.organization_id', f.organizationId);
  if (f.ownerUserId) qb.where('licenses.owner_user_id', f.ownerUserId);
  if (f.type) qb.where('licenses.type', f.type);
  if (f.direction) qb.where('licenses.direction', f.direction);
  if (f.category) qb.where('license_products.category', f.category);
  if (f.tag) qb.whereRaw('LOWER(licenses.tags) LIKE ?', [`%"${f.tag.toLowerCase().replace(/[%_"]/g, '')}"%`]);
  if (f.expiresFrom) qb.where('licenses.expires_at', '>=', f.expiresFrom);
  if (f.expiresTo) qb.where('licenses.expires_at', '<=', f.expiresTo);
  return qb;
}

const SORT: Record<string, string> = {
  product: 'license_products.name',
  name: 'licenses.name',
  type: 'licenses.type',
  status: 'licenses.status',
  expiresAt: 'licenses.expires_at',
  organization: 'organizations.name',
  owner: 'owner.name',
  cost: 'licenses.cost_cents',
  seats: 'licenses.seats',
  createdAt: 'licenses.created_at',
  updatedAt: 'licenses.updated_at',
};

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

export const licenseColumns = (showKeys: boolean): TableColumn<License>[] => [
  { header: 'Produkt', value: (r) => r.productName as string, width: 28 },
  { header: 'Hersteller', value: (r) => r.manufacturer as string, width: 20 },
  { header: 'Bezeichnung', value: (r) => r.name as string, width: 24 },
  ...(showKeys ? [{ header: 'Lizenzschlüssel', value: (r: License) => r.licenseKey as string, width: 32 }] : []),
  { header: 'Art', value: (r) => (r.direction === 'outbound' ? 'Kundenlizenz' : 'Eigene Lizenz') },
  { header: 'Lizenztyp', value: (r) => TYPE_LABELS[String(r.type)] ?? String(r.type) },
  { header: 'Status', value: (r) => STATUS_LABELS[r.effectiveStatus] ?? r.effectiveStatus },
  { header: 'Plätze', value: (r) => r.seats },
  { header: 'Zugewiesen', value: (r) => r.assignedCount ?? 0 },
  { header: 'Aktivierungen', value: (r) => r.activationCount ?? 0 },
  { header: 'Lizenznehmer / Lieferant', value: (r) => (r.holderName as string) ?? (r.organizationName as string), width: 26 },
  { header: 'Verantwortlich', value: (r) => r.ownerName as string, width: 20 },
  { header: 'Kaufdatum', value: (r) => fmtDate(r.purchaseDate as string), numFmt: 'dd.mm.yyyy' },
  { header: 'Beginn', value: (r) => fmtDate(r.startDate as string), numFmt: 'dd.mm.yyyy' },
  { header: 'Ablaufdatum', value: (r) => fmtDate(r.expiresAt as string), numFmt: 'dd.mm.yyyy' },
  { header: 'Kündigungsfrist bis', value: (r) => fmtDate(r.noticeDeadline), numFmt: 'dd.mm.yyyy' },
  { header: 'Automatische Verlängerung', value: (r) => (r.autoRenew ? 'ja' : 'nein') },
  { header: 'Abrechnung', value: (r) => BILLING_LABELS[String(r.billingCycle)] ?? String(r.billingCycle) },
  { header: 'Kosten', value: (r) => r.cost, numFmt: '#,##0.00' },
  { header: 'Kosten pro Jahr', value: (r) => r.annualCost, numFmt: '#,##0.00' },
  { header: 'Währung', value: (r) => r.currency as string },
  { header: 'Bestellnummer', value: (r) => r.orderNumber as string },
  { header: 'Rechnungsnummer', value: (r) => r.invoiceNumber as string },
  { header: 'Kostenstelle', value: (r) => r.costCenter as string },
  { header: 'Schlagwörter', value: (r) => r.tags.join(', ') },
  { header: 'Notizen', value: (r) => r.notes as string, width: 40 },
];

export function canSeeKeys(req: FastifyRequest): boolean {
  return !!req.auth && hasPermission(req.auth.permissions, 'licenses.view_keys');
}

export async function registerLicenseRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const db = ctx.db;
  const view = { preHandler: requirePermission('licenses.view') };
  const manage = { preHandler: requirePermission('licenses.manage') };
  const expiringDays = () => ctx.settings.get<number>('licenses.expiringDays');
  const mapOpts = (req: FastifyRequest) => ({ showKey: canSeeKeys(req), expiringDays: expiringDays() });

  async function loadLicense(id: number): Promise<LicenseRow> {
    const row = (await licenseBaseQuery(db).where('licenses.id', id).first()) as LicenseRow | undefined;
    if (!row) throw notFound('Lizenz nicht gefunden.');
    return row;
  }

  // ------------------------------------------------------------ products

  const productBase = () =>
    db('license_products')
      .leftJoin('organizations', 'organizations.id', 'license_products.vendor_id')
      .select('license_products.*', 'organizations.name as vendor_name', db.raw('(SELECT COUNT(*) FROM licenses l WHERE l.product_id = license_products.id) as license_count'));

  app.get('/products', view, async (req) => {
    const q = parse(zPage.extend({ kind: z.enum(PRODUCT_KINDS).optional(), category: z.string().max(100).optional() }), req.query);
    const qb = productBase();
    whereSearch(qb, q.q, ['license_products.name', 'license_products.manufacturer', 'license_products.product_code', 'license_products.category']);
    if (q.kind) qb.where('license_products.kind', q.kind);
    if (q.category) qb.where('license_products.category', q.category);
    const sort: Record<string, string> = { name: 'license_products.name', manufacturer: 'license_products.manufacturer', category: 'license_products.category', kind: 'license_products.kind' };
    const page = await paginate<Record<string, unknown>>(qb, { ...q, order: [{ column: sort[q.sort ?? 'name'] ?? 'license_products.name', dir: q.dir }] });
    return { ...page, items: page.items.map(mapProduct) };
  });

  app.get('/products/lookup', async (req) => {
    requireAuth(req);
    const { q, kind } = parse(z.object({ q: z.string().max(100).optional(), kind: z.enum(PRODUCT_KINDS).optional() }), req.query);
    const qb = db('license_products').select('id', 'name', 'kind', 'manufacturer', 'key_template', 'default_type', 'default_duration_months', 'default_max_activations', 'default_features').orderBy('name').limit(50);
    whereSearch(qb, q, ['name', 'manufacturer', 'product_code']);
    if (kind) qb.where('kind', kind);
    return ((await qb) as Array<Record<string, unknown>>).map(mapProduct);
  });

  app.get('/products/categories', view, async () => {
    const rows = (await db('license_products').whereNotNull('category').distinct('category').orderBy('category')) as Array<{ category: string }>;
    return rows.map((r) => r.category);
  });

  app.get('/products/:id', view, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = (await productBase().where('license_products.id', id).first()) as Record<string, unknown> | undefined;
    if (!row) throw notFound('Produkt nicht gefunden.');
    return mapProduct(row);
  });

  app.post('/products', manage, async (req, reply) => {
    const body = parse(productBody, req.body);
    if (body.vendorId) await ensureExists(db, 'organizations', body.vendorId, 'vendorId', 'Der Hersteller');
    if (body.kind === 'own' && body.productCode && (await db('license_products').where({ product_code: body.productCode }).first('id'))) {
      throw conflict('Der Produktcode wird bereits verwendet.', { productCode: 'Bereits vergeben' });
    }
    const custom = await ctx.customFields.validate('license_product', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'license_products', {
      ...productRecord(body),
      default_features: JSON.stringify(body.defaultFeatures ?? []),
      custom_fields: JSON.stringify(custom),
      created_at: now,
      updated_at: now,
      created_by: req.auth!.user.id,
    });
    await auditChange(ctx, req, 'license_product.created', 'license_product', id, body.name);
    reply.status(201);
    return mapProduct((await productBase().where('license_products.id', id).first()) as Record<string, unknown>);
  });

  app.patch('/products/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const before = await getOr404<Record<string, unknown>>(db, 'license_products', id, 'Produkt nicht gefunden.');
    const body = parse(patchSchema(productBody), req.body);
    if (body.vendorId) await ensureExists(db, 'organizations', body.vendorId, 'vendorId', 'Der Hersteller');
    if (body.productCode && (await db('license_products').where({ product_code: body.productCode }).whereNot({ id }).first('id'))) {
      throw conflict('Der Produktcode wird bereits verwendet.', { productCode: 'Bereits vergeben' });
    }
    const update: Record<string, unknown> = { ...productRecord(body), updated_at: nowIso() };
    if (body.customFields !== undefined) update.custom_fields = JSON.stringify(await ctx.customFields.validate('license_product', body.customFields, jsonObject(before.custom_fields)));
    await db('license_products').where({ id }).update(update);
    const after = await getOr404<Record<string, unknown>>(db, 'license_products', id);
    await auditChange(ctx, req, 'license_product.updated', 'license_product', id, String(after.name), before, after);
    return mapProduct((await productBase().where('license_products.id', id).first()) as Record<string, unknown>);
  });

  app.delete('/products/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<Record<string, unknown>>(db, 'license_products', id, 'Produkt nicht gefunden.');
    const used = (await db('licenses').where({ product_id: id }).count({ c: '*' }).first()) as { c: number | string };
    if (Number(used.c) > 0) throw conflict(`Das Produkt wird noch von ${used.c} Lizenz(en) verwendet.`);
    await db('license_products').where({ id }).delete();
    await auditChange(ctx, req, 'license_product.deleted', 'license_product', id, String(row.name));
    return { ok: true };
  });

  // ------------------------------------------------------------ keys

  app.post('/keys/preview', manage, async (req) => {
    const { template, count } = parse(z.object({ template: z.string().trim().min(4).max(200), count: z.number().int().min(1).max(10).default(3) }), req.body);
    return { keys: Array.from({ length: count }, () => generateKey(template)), entropyBits: keyEntropyBits(template) };
  });

  app.get('/signing-key', view, async () => {
    const keys = await signingKeys(ctx);
    return { algorithm: 'Ed25519', kid: keys.kid, publicKeyPem: keys.publicKeyPem, jwk: publicKeyJwk(keys.publicKeyPem) };
  });

  // ------------------------------------------------------------ licenses

  app.get('/', view, async (req) => {
    const q = parse(zPage.merge(licenseFilter), req.query);
    const qb = applyLicenseFilter(ctx, licenseBaseQuery(db), q, canSeeKeys(req));
    const sortCol = SORT[q.sort ?? 'expiresAt'] ?? 'licenses.expires_at';
    const page = await paginate<LicenseRow>(qb, {
      ...q,
      order: [
        { column: sortCol, dir: q.dir },
        { column: 'licenses.id', dir: 'desc' },
      ],
    });
    return { ...page, items: page.items.map((r) => mapLicense(r, mapOpts(req))) };
  });

  app.get('/export', view, async (req, reply) => {
    const q = parse(zExportQuery.merge(zPage.pick({ q: true })).merge(licenseFilter), req.query);
    const rows = (await applyLicenseFilter(ctx, licenseBaseQuery(db), q, canSeeKeys(req)).orderBy('license_products.name')) as LicenseRow[];
    await ctx.audit.fromRequest(req, { action: 'license.exported', entityType: 'license', summary: `${rows.length} Lizenzen (${q.format})` });
    return sendTable(reply, q.format, 'Lizenzen', licenseColumns(canSeeKeys(req)), rows.map((r) => mapLicense(r, mapOpts(req))));
  });

  app.get('/stats', view, async () => {
    const rows = (await licenseBaseQuery(db)) as LicenseRow[];
    const opts = { showKey: false, expiringDays: expiringDays() };
    const list = rows.map((r) => mapLicense(r, opts));
    const valid = list.filter((l) => l.effectiveStatus === 'active' || l.effectiveStatus === 'expiring');
    const byStatus: Record<string, number> = {};
    for (const l of list) byStatus[l.effectiveStatus] = (byStatus[l.effectiveStatus] ?? 0) + 1;
    const costByVendor = new Map<string, number>();
    const costByCategory = new Map<string, number>();
    let annual = 0;
    let seats = 0;
    let assigned = 0;
    for (const l of valid) {
      if (l.direction === 'inbound' && l.annualCost) {
        annual += l.annualCost;
        const vendor = String(l.manufacturer ?? l.organizationName ?? 'Ohne Hersteller');
        costByVendor.set(vendor, (costByVendor.get(vendor) ?? 0) + l.annualCost);
        const cat = String(l.productCategory ?? 'Ohne Kategorie');
        costByCategory.set(cat, (costByCategory.get(cat) ?? 0) + l.annualCost);
      }
      if (l.seats) {
        seats += l.seats;
        assigned += Math.min(l.seats, l.assignedCount ?? 0);
      }
    }
    // expirations per month for the next 12 months
    const months: Array<{ month: string; count: number }> = [];
    const start = todayIso().slice(0, 7);
    for (let i = 0; i < 12; i++) {
      const m = addMonthsIso(`${start}-01`, i).slice(0, 7);
      months.push({ month: m, count: valid.filter((l) => l.expiresAt?.startsWith(m)).length });
    }
    const top = (m: Map<string, number>) =>
      [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }));
    return {
      total: list.length,
      byStatus,
      annualCost: Math.round(annual * 100) / 100,
      currency: ctx.settings.get<string>('licenses.defaultCurrency'),
      seats,
      assignedSeats: assigned,
      costByVendor: top(costByVendor),
      costByCategory: top(costByCategory),
      expirationsByMonth: months,
    };
  });

  app.get('/:id', view, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await loadLicense(id);
    const assignments = (await db('license_assignments')
      .leftJoin('users', 'users.id', 'license_assignments.user_id')
      .leftJoin('contacts', 'contacts.id', 'license_assignments.contact_id')
      .leftJoin('assets', 'assets.id', 'license_assignments.asset_id')
      .where('license_assignments.license_id', id)
      .orderBy([{ column: 'license_assignments.released_at', order: 'desc' }, { column: 'license_assignments.assigned_at', order: 'desc' }])
      .select(
        'license_assignments.*',
        'users.name as user_name',
        'users.email as user_email',
        db.raw("TRIM(CONCAT_WS(' ', contacts.first_name, contacts.last_name)) as contact_name"),
        'assets.name as asset_name',
        'assets.asset_tag as asset_tag',
      )) as Array<Record<string, unknown>>;
    const activations = (await db('license_activations').where({ license_id: id }).orderBy('activated_at', 'desc').limit(500)) as Array<Record<string, unknown>>;
    const creators = await userNameMap(db, [row.created_by as number | null, row.updated_by as number | null]);
    return {
      ...mapLicense(row, mapOpts(req)),
      createdByName: creators.get(row.created_by as number) ?? null,
      updatedByName: creators.get(row.updated_by as number) ?? null,
      assignments: assignments.map((a) => ({
        id: a.id,
        assigneeType: a.assignee_type,
        userId: a.user_id,
        contactId: a.contact_id,
        assetId: a.asset_id,
        label: a.label,
        displayName:
          a.assignee_type === 'user'
            ? a.user_name
            : a.assignee_type === 'contact'
              ? a.contact_name
              : a.assignee_type === 'asset'
                ? [a.asset_name, a.asset_tag].filter(Boolean).join(' · ')
                : a.label,
        detail: a.assignee_type === 'user' ? a.user_email : null,
        note: a.note,
        assignedAt: a.assigned_at,
        releasedAt: a.released_at,
      })),
      activations: activations.map((a) => ({
        id: a.id,
        machineId: a.machine_id,
        hostname: a.hostname,
        ip: a.ip,
        appVersion: a.app_version,
        activatedAt: a.activated_at,
        lastSeenAt: a.last_seen_at,
        deactivatedAt: a.deactivated_at,
      })),
    };
  });

  async function validateRefs(b: Partial<LicenseBody>) {
    if (b.productId) await ensureExists(db, 'license_products', b.productId, 'productId', 'Das Produkt');
    if (b.organizationId) await ensureExists(db, 'organizations', b.organizationId, 'organizationId', 'Die Organisation');
    if (b.contactId) await ensureExists(db, 'contacts', b.contactId, 'contactId', 'Der Ansprechpartner');
    if (b.ownerUserId) await ensureExists(db, 'users', b.ownerUserId, 'ownerUserId', 'Der Benutzer');
    if (b.startDate && b.expiresAt && b.expiresAt < b.startDate) throw badRequest('Das Ablaufdatum liegt vor dem Beginn.', { expiresAt: 'Vor dem Beginn' });
  }

  async function templateFor(productId: number): Promise<string> {
    const p = (await db('license_products').where({ id: productId }).first('key_template')) as { key_template: string | null } | undefined;
    return p?.key_template || ctx.settings.get<string>('licenses.keyTemplate');
  }

  app.post('/', manage, async (req, reply) => {
    const body = parse(licenseBody, req.body);
    await validateRefs(body);
    if (!body.licenseKey && body.generateKey) body.licenseKey = await uniqueKey(db, await templateFor(body.productId));
    const custom = await ctx.customFields.validate('license', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'licenses', {
      ...licenseRecord(body),
      currency: body.currency ?? ctx.settings.get<string>('licenses.defaultCurrency'),
      features: JSON.stringify(body.features ?? []),
      tags: JSON.stringify(body.tags ?? []),
      custom_fields: JSON.stringify(custom),
      created_at: now,
      updated_at: now,
      created_by: req.auth!.user.id,
      updated_by: req.auth!.user.id,
    });
    const row = await loadLicense(id);
    await auditChange(ctx, req, 'license.created', 'license', id, `${row.product_name}${body.name ? ` – ${body.name}` : ''}`);
    reply.status(201);
    return mapLicense(row, mapOpts(req));
  });

  app.post('/generate', { preHandler: requirePermission('licenses.issue') }, async (req, reply) => {
    const body = parse(
      licenseBody
        .omit({ licenseKey: true, generateKey: true })
        .extend({ count: z.number().int().min(1).max(1000), template: zOptText(200), direction: z.literal('outbound').default('outbound') }),
      req.body,
    );
    await validateRefs(body);
    const template = body.template || (await templateFor(body.productId));
    if (keyEntropyBits(template) < 40) throw badRequest('Die Schlüsselvorlage ist zu kurz (mindestens 40 Bit Zufall, z. B. 8× „X“).', { template: 'Zu wenig Zufallszeichen' });
    const now = nowIso();
    const reserved = new Set<string>();
    const ids: number[] = [];
    const { count, template: _t, ...rest } = body;
    await db.transaction(async (trx) => {
      for (let i = 0; i < count; i++) {
        const key = await uniqueKey(trx, template, reserved);
        reserved.add(key);
        ids.push(
          await insertId(trx, 'licenses', {
            ...licenseRecord({ ...rest, licenseKey: key }),
            currency: body.currency ?? ctx.settings.get<string>('licenses.defaultCurrency'),
            features: JSON.stringify(body.features ?? []),
            tags: JSON.stringify(body.tags ?? []),
            custom_fields: '{}',
            created_at: now,
            updated_at: now,
            created_by: req.auth!.user.id,
            updated_by: req.auth!.user.id,
          }),
        );
      }
    });
    await ctx.audit.fromRequest(req, { action: 'license.generated', entityType: 'license', summary: `${count} Lizenzschlüssel erzeugt` });
    const rows = (await licenseBaseQuery(db).whereIn('licenses.id', ids)) as LicenseRow[];
    reply.status(201);
    return { count: ids.length, items: rows.map((r) => mapLicense(r, { showKey: true, expiringDays: expiringDays() })) };
  });

  app.patch('/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const before = await getOr404<LicenseRow>(db, 'licenses', id, 'Lizenz nicht gefunden.');
    const body = parse(patchSchema(licenseBody), req.body);
    if (!canSeeKeys(req)) delete body.licenseKey;
    await validateRefs({ ...body, startDate: body.startDate ?? (before.start_date as string), expiresAt: body.expiresAt ?? before.expires_at ?? undefined });
    if (body.generateKey && !body.licenseKey) body.licenseKey = await uniqueKey(db, await templateFor(body.productId ?? before.product_id));
    const update: Record<string, unknown> = { ...licenseRecord(body), updated_at: nowIso(), updated_by: req.auth!.user.id };
    if (body.customFields !== undefined) update.custom_fields = JSON.stringify(await ctx.customFields.validate('license', body.customFields, jsonObject(before.custom_fields)));
    await db('licenses').where({ id }).update(update);
    const after = await getOr404<LicenseRow>(db, 'licenses', id);
    const row = await loadLicense(id);
    await auditChange(ctx, req, 'license.updated', 'license', id, String(row.product_name), before, after);
    return mapLicense(row, mapOpts(req));
  });

  app.post('/:id/renew', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<LicenseRow>(db, 'licenses', id, 'Lizenz nicht gefunden.');
    const body = parse(z.object({ expiresAt: zOptDate, months: z.number().int().min(1).max(1200).optional() }), req.body ?? {});
    const cycleMonths: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };
    const base = row.expires_at && row.expires_at > todayIso() ? row.expires_at : todayIso();
    const months = body.months ?? cycleMonths[String(row.billing_cycle)] ?? 12;
    const next = body.expiresAt ?? addMonthsIso(base, months);
    await db('licenses').where({ id }).update({ expires_at: next, status: row.status === 'cancelled' ? 'active' : row.status, updated_at: nowIso(), updated_by: req.auth!.user.id });
    await ctx.audit.fromRequest(req, { action: 'license.renewed', entityType: 'license', entityId: id, changes: { expires_at: [row.expires_at, next] } });
    return mapLicense(await loadLicense(id), mapOpts(req));
  });

  app.delete('/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await loadLicense(id);
    await db('licenses').where({ id }).delete();
    await ctx.files.removeForEntity('license', String(id));
    await auditChange(ctx, req, 'license.deleted', 'license', id, String(row.product_name));
    return { ok: true };
  });

  // ------------------------------------------------------------ assignments & activations

  app.post('/:id/assignments', manage, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const lic = await loadLicense(id);
    const body = parse(
      z.object({
        assigneeType: z.enum(ASSIGNEE_TYPES),
        userId: z.number().int().positive().optional(),
        contactId: z.number().int().positive().optional(),
        assetId: z.number().int().positive().optional(),
        label: zOptText(200),
        note: zOptText(1000),
        force: z.boolean().optional(),
      }),
      req.body,
    );
    const target = { user: body.userId, contact: body.contactId, asset: body.assetId, other: body.label }[body.assigneeType];
    if (!target) throw badRequest('Bitte wählen Sie aus, wem die Lizenz zugewiesen wird.', { [body.assigneeType === 'other' ? 'label' : `${body.assigneeType}Id`]: 'Erforderlich' });
    if (body.userId) await ensureExists(db, 'users', body.userId, 'userId', 'Der Benutzer');
    if (body.contactId) await ensureExists(db, 'contacts', body.contactId, 'contactId', 'Der Kontakt');
    if (body.assetId) await ensureExists(db, 'assets', body.assetId, 'assetId', 'Das Gerät');
    const col = { user: 'user_id', contact: 'contact_id', asset: 'asset_id', other: 'label' }[body.assigneeType];
    const dup = await db('license_assignments').where({ license_id: id, assignee_type: body.assigneeType, [col]: target }).whereNull('released_at').first('id');
    if (dup) throw conflict('Diese Zuweisung besteht bereits.');
    const seats = lic.seats === null || lic.seats === undefined ? null : Number(lic.seats);
    if (seats !== null && Number(lic.assigned_count) >= seats && !body.force) {
      throw conflict(`Alle ${seats} Plätze sind bereits vergeben.`, { seats: 'Keine freien Plätze' });
    }
    const aid = await insertId(db, 'license_assignments', {
      license_id: id,
      assignee_type: body.assigneeType,
      user_id: body.userId ?? null,
      contact_id: body.contactId ?? null,
      asset_id: body.assetId ?? null,
      label: body.label ?? null,
      note: body.note ?? null,
      assigned_at: nowIso(),
      created_by: req.auth!.user.id,
    });
    await ctx.audit.fromRequest(req, { action: 'license.assigned', entityType: 'license', entityId: id, summary: `Zuweisung #${aid} (${body.assigneeType})` });
    reply.status(201);
    return { id: aid };
  });

  app.delete('/:id/assignments/:aid', manage, async (req) => {
    const { id, aid } = req.params as { id: string; aid: string };
    const n = await db('license_assignments').where({ id: Number(aid), license_id: Number(id) }).whereNull('released_at').update({ released_at: nowIso() });
    if (!n) throw notFound('Zuweisung nicht gefunden.');
    await ctx.audit.fromRequest(req, { action: 'license.unassigned', entityType: 'license', entityId: Number(id), summary: `Zuweisung #${aid} aufgehoben` });
    return { ok: true };
  });

  app.delete('/:id/activations/:aid', { preHandler: requirePermission('licenses.issue', 'licenses.manage') }, async (req) => {
    const { id, aid } = req.params as { id: string; aid: string };
    const n = await db('license_activations').where({ id: Number(aid), license_id: Number(id) }).whereNull('deactivated_at').update({ deactivated_at: nowIso() });
    if (!n) throw notFound('Aktivierung nicht gefunden.');
    await ctx.audit.fromRequest(req, { action: 'license.deactivated', entityType: 'license', entityId: Number(id), summary: `Aktivierung #${aid} aufgehoben` });
    return { ok: true };
  });

  // ------------------------------------------------------------ import

  app.post('/import', manage, async (req) => {
    const body = parse(
      z.object({
        rows: z.array(z.record(z.string(), z.unknown())).min(1).max(10_000),
        createProducts: z.boolean().default(true),
        createOrganizations: z.boolean().default(true),
        direction: z.enum(DIRECTIONS).default('inbound'),
      }),
      req.body,
    );
    const result: ImportResult = { created: 0, updated: 0, errors: [] };
    const now = nowIso();
    const products = new Map(((await db('license_products').select('id', 'name')) as Array<{ id: number; name: string }>).map((p) => [p.name.toLowerCase(), p.id]));
    const orgs = new Map(((await db('organizations').select('id', 'name')) as Array<{ id: number; name: string }>).map((o) => [o.name.toLowerCase(), o.id]));
    const users = (await db('users').select('id', 'name', 'email')) as Array<{ id: number; name: string; email: string }>;
    const enumOf = <T extends string>(list: readonly T[], labels: Record<string, string>, v: unknown): T | undefined => {
      const s = String(v ?? '').trim().toLowerCase();
      if (!s) return undefined;
      return list.find((x) => x === s) ?? (Object.entries(labels).find(([, l]) => l.toLowerCase().startsWith(s) || s.startsWith(l.toLowerCase()))?.[0] as T | undefined);
    };
    for (let i = 0; i < body.rows.length; i++) {
      const raw = body.rows[i]!;
      const str = (k: string) => (raw[k] === undefined || raw[k] === null || String(raw[k]).trim() === '' ? undefined : String(raw[k]).trim());
      try {
        const productName = str('product');
        if (!productName) throw new Error('Produkt fehlt');
        const manufacturer = str('manufacturer');
        let productId = products.get(productName.toLowerCase());
        if (!productId) {
          if (!body.createProducts) throw new Error(`Produkt „${productName}“ nicht gefunden`);
          productId = await insertId(db, 'license_products', {
            name: productName,
            kind: body.direction === 'outbound' ? 'own' : 'external',
            manufacturer: manufacturer ?? null,
            category: str('category') ?? null,
            default_features: '[]',
            custom_fields: '{}',
            created_at: now,
            updated_at: now,
            created_by: req.auth!.user.id,
          });
          products.set(productName.toLowerCase(), productId);
        }
        let organizationId: number | null = null;
        const orgName = str('organization');
        if (orgName) {
          organizationId = orgs.get(orgName.toLowerCase()) ?? null;
          if (!organizationId && body.createOrganizations) {
            organizationId = await insertId(db, 'organizations', {
              name: orgName,
              kind: body.direction === 'outbound' ? 'customer' : 'supplier',
              tags: '[]',
              custom_fields: '{}',
              created_at: now,
              updated_at: now,
              created_by: req.auth!.user.id,
            });
            orgs.set(orgName.toLowerCase(), organizationId);
          }
        }
        const owner = str('owner');
        const ownerUser = owner ? users.find((u) => u.email.toLowerCase() === owner.toLowerCase() || u.name.toLowerCase() === owner.toLowerCase()) : undefined;
        const seats = importNumber(str('seats'));
        const notice = importNumber(str('noticePeriodDays'));
        const candidate = {
          productId,
          name: str('name'),
          licenseKey: str('licenseKey'),
          type: enumOf(LICENSE_TYPES, TYPE_LABELS, raw.type) ?? 'subscription',
          direction: enumOf(DIRECTIONS, { inbound: 'eigen', outbound: 'kunde' }, raw.direction) ?? body.direction,
          status: enumOf(LICENSE_STATUSES, STATUS_LABELS, raw.status) ?? 'active',
          seats: seats === null ? null : Math.round(seats),
          maxActivations: importNumber(str('maxActivations')),
          organizationId,
          holderName: str('holderName'),
          holderEmail: str('holderEmail'),
          ownerUserId: ownerUser?.id ?? null,
          purchaseDate: importDate(str('purchaseDate')),
          startDate: importDate(str('startDate')),
          expiresAt: importDate(str('expiresAt')),
          autoRenew: importBool(str('autoRenew')) ?? false,
          noticePeriodDays: notice === null ? null : Math.round(notice),
          billingCycle: enumOf(BILLING_CYCLES, BILLING_LABELS, raw.billingCycle) ?? 'once',
          cost: importNumber(str('cost')),
          currency: str('currency')?.toUpperCase().slice(0, 3),
          orderNumber: str('orderNumber'),
          invoiceNumber: str('invoiceNumber'),
          costCenter: str('costCenter'),
          tags: str('tags')?.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
          notes: str('notes'),
        };
        const r = licenseBody.safeParse(candidate);
        if (!r.success) throw new Error(r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '));
        const existing = r.data.licenseKey ? ((await db('licenses').where({ license_key: r.data.licenseKey, product_id: productId }).first('id')) as { id: number } | undefined) : undefined;
        if (existing) {
          await db('licenses').where({ id: existing.id }).update({ ...licenseRecord(r.data), updated_at: now, updated_by: req.auth!.user.id });
          result.updated++;
        } else {
          await insertId(db, 'licenses', {
            ...licenseRecord(r.data),
            currency: r.data.currency ?? ctx.settings.get<string>('licenses.defaultCurrency'),
            features: '[]',
            tags: JSON.stringify(r.data.tags ?? []),
            custom_fields: '{}',
            created_at: now,
            updated_at: now,
            created_by: req.auth!.user.id,
            updated_by: req.auth!.user.id,
          });
          result.created++;
        }
      } catch (e) {
        result.errors.push({ row: i + 1, message: e instanceof Error ? e.message : String(e) });
      }
    }
    await ctx.audit.fromRequest(req, { action: 'license.imported', entityType: 'license', summary: `${result.created} angelegt, ${result.updated} aktualisiert, ${result.errors.length} Fehler` });
    return result;
  });
}

