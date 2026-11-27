import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { requireAuth, requirePermission } from '../../core/auth/session';
import { timestamps } from '../../db/coreMigrations';
import { insertId, nowIso, paginate, todayIso, whereSearch } from '../../db/index';
import { notFound } from '../../lib/errors';
import { importDate, importNumber, type TableColumn } from '../../lib/tabular';
import { parse, patchSchema, zOptDate, zOptText, zPage, zTags } from '../../lib/validation';
import { amountToCents, auditChange, centsToAmount, ensureExists, getOr404, jsonArray, jsonObject, sendTable, zExportQuery, type ImportResult } from '../common';
import type { ServerModule } from '../types';

export const ASSET_CATEGORIES = ['laptop', 'desktop', 'server', 'mobile', 'tablet', 'monitor', 'printer', 'network', 'peripheral', 'vehicle', 'furniture', 'other'] as const;
export const ASSET_STATUSES = ['in_use', 'in_stock', 'ordered', 'repair', 'retired', 'lost'] as const;

const CATEGORY_LABELS: Record<string, string> = {
  laptop: 'Notebook',
  desktop: 'Desktop-PC',
  server: 'Server',
  mobile: 'Smartphone',
  tablet: 'Tablet',
  monitor: 'Monitor',
  printer: 'Drucker',
  network: 'Netzwerk',
  peripheral: 'Zubehör',
  vehicle: 'Fahrzeug',
  furniture: 'Mobiliar',
  other: 'Sonstiges',
};
const STATUS_LABELS: Record<string, string> = {
  in_use: 'In Benutzung',
  in_stock: 'Auf Lager',
  ordered: 'Bestellt',
  repair: 'In Reparatur',
  retired: 'Ausgemustert',
  lost: 'Verloren',
};

type AssetRow = Record<string, unknown> & { id: number; name: string };

function mapAsset(r: AssetRow) {
  return {
    id: r.id,
    name: r.name,
    assetTag: r.asset_tag,
    category: r.category,
    status: r.status,
    manufacturer: r.manufacturer,
    model: r.model,
    serialNumber: r.serial_number,
    assignedUserId: r.assigned_user_id,
    assignedUserName: r.assigned_user_name ?? null,
    location: r.location,
    purchaseDate: r.purchase_date,
    purchasePrice: centsToAmount(r.purchase_price_cents),
    currency: r.currency,
    warrantyUntil: r.warranty_until,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name ?? null,
    ipAddress: r.ip_address,
    macAddress: r.mac_address,
    notes: r.notes,
    tags: jsonArray(r.tags),
    customFields: jsonObject(r.custom_fields),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const assetBody = z.object({
  name: z.string().trim().min(1).max(200),
  assetTag: zOptText(50),
  category: z.enum(ASSET_CATEGORIES).default('other'),
  status: z.enum(ASSET_STATUSES).default('in_stock'),
  manufacturer: zOptText(100),
  model: zOptText(100),
  serialNumber: zOptText(100),
  assignedUserId: z.number().int().positive().nullable().optional(),
  location: zOptText(150),
  purchaseDate: zOptDate,
  purchasePrice: z.number().min(0).max(1e12).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().default('EUR'),
  warrantyUntil: zOptDate,
  supplierId: z.number().int().positive().nullable().optional(),
  ipAddress: zOptText(64),
  macAddress: zOptText(64),
  notes: zOptText(10_000),
  tags: zTags,
  customFields: z.record(z.string(), z.unknown()).optional(),
});

function assetRecord(b: Partial<z.infer<typeof assetBody>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    name: 'name',
    assetTag: 'asset_tag',
    category: 'category',
    status: 'status',
    manufacturer: 'manufacturer',
    model: 'model',
    serialNumber: 'serial_number',
    assignedUserId: 'assigned_user_id',
    location: 'location',
    purchaseDate: 'purchase_date',
    currency: 'currency',
    warrantyUntil: 'warranty_until',
    supplierId: 'supplier_id',
    ipAddress: 'ip_address',
    macAddress: 'mac_address',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(map)) if ((b as Record<string, unknown>)[k] !== undefined) out[col] = (b as Record<string, unknown>)[k];
  if (b.purchasePrice !== undefined) out.purchase_price_cents = amountToCents(b.purchasePrice);
  if (b.tags !== undefined) out.tags = JSON.stringify(b.tags ?? []);
  return out;
}

const columns: TableColumn<ReturnType<typeof mapAsset>>[] = [
  { header: 'Inventarnummer', value: (r) => r.assetTag as string },
  { header: 'Bezeichnung', value: (r) => r.name, width: 30 },
  { header: 'Kategorie', value: (r) => CATEGORY_LABELS[String(r.category)] ?? String(r.category) },
  { header: 'Status', value: (r) => STATUS_LABELS[String(r.status)] ?? String(r.status) },
  { header: 'Hersteller', value: (r) => r.manufacturer as string },
  { header: 'Modell', value: (r) => r.model as string },
  { header: 'Seriennummer', value: (r) => r.serialNumber as string, width: 20 },
  { header: 'Zugewiesen an', value: (r) => r.assignedUserName as string, width: 22 },
  { header: 'Standort', value: (r) => r.location as string },
  { header: 'Kaufdatum', value: (r) => (r.purchaseDate ? new Date(`${r.purchaseDate}T00:00:00Z`) : null), numFmt: 'dd.mm.yyyy' },
  { header: 'Kaufpreis', value: (r) => r.purchasePrice, numFmt: '#,##0.00' },
  { header: 'Währung', value: (r) => r.currency as string },
  { header: 'Garantie bis', value: (r) => (r.warrantyUntil ? new Date(`${r.warrantyUntil}T00:00:00Z`) : null), numFmt: 'dd.mm.yyyy' },
  { header: 'Lieferant', value: (r) => r.supplierName as string },
  { header: 'IP-Adresse', value: (r) => r.ipAddress as string },
  { header: 'MAC-Adresse', value: (r) => r.macAddress as string },
  { header: 'Schlagwörter', value: (r) => r.tags.join(', ') },
  { header: 'Notizen', value: (r) => r.notes as string, width: 40 },
];

const filterSchema = z.object({
  status: z.enum(ASSET_STATUSES).optional(),
  category: z.enum(ASSET_CATEGORIES).optional(),
  assignedUserId: z.coerce.number().int().optional(),
  location: z.string().max(150).optional(),
  warranty: z.enum(['expired', 'expiring']).optional(),
});

async function register(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const db = ctx.db;
  const view = { preHandler: requirePermission('assets.view') };
  const manage = { preHandler: requirePermission('assets.manage') };

  const base = () =>
    db('assets')
      .leftJoin('users', 'users.id', 'assets.assigned_user_id')
      .leftJoin('organizations', 'organizations.id', 'assets.supplier_id')
      .select('assets.*', 'users.name as assigned_user_name', 'organizations.name as supplier_name');

  function listQuery(q: z.infer<typeof filterSchema> & { q?: string }) {
    const qb = base();
    whereSearch(qb, q.q, ['assets.name', 'assets.asset_tag', 'assets.serial_number', 'assets.model', 'assets.manufacturer', 'assets.location', 'users.name']);
    if (q.status) qb.where('assets.status', q.status);
    if (q.category) qb.where('assets.category', q.category);
    if (q.assignedUserId) qb.where('assets.assigned_user_id', q.assignedUserId);
    if (q.location) qb.where('assets.location', q.location);
    if (q.warranty === 'expired') qb.where('assets.warranty_until', '<', todayIso());
    if (q.warranty === 'expiring') qb.whereBetween('assets.warranty_until', [todayIso(), todayIso(ctx.settings.get<number>('assets.warrantyReminderDays'))]);
    return qb;
  }
  const sort: Record<string, string> = {
    name: 'assets.name',
    assetTag: 'assets.asset_tag',
    category: 'assets.category',
    status: 'assets.status',
    assignedUserName: 'users.name',
    location: 'assets.location',
    purchaseDate: 'assets.purchase_date',
    warrantyUntil: 'assets.warranty_until',
    updatedAt: 'assets.updated_at',
  };

  app.get('/', view, async (req) => {
    const q = parse(zPage.merge(filterSchema), req.query);
    const page = await paginate<AssetRow>(listQuery(q), { ...q, order: [{ column: sort[q.sort ?? 'name'] ?? 'assets.name', dir: q.dir }] });
    return { ...page, items: page.items.map(mapAsset) };
  });

  app.get('/meta', view, async () => {
    const locations = (await db('assets').whereNotNull('location').distinct('location').orderBy('location')) as Array<{ location: string }>;
    return { categories: ASSET_CATEGORIES, statuses: ASSET_STATUSES, locations: locations.map((l) => l.location) };
  });

  app.get('/lookup', async (req) => {
    requireAuth(req);
    const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
    const qb = db('assets').select('id', 'name', 'asset_tag', 'category').orderBy('name').limit(30);
    whereSearch(qb, q, ['name', 'asset_tag', 'serial_number']);
    return ((await qb) as AssetRow[]).map((r) => ({ id: r.id, name: r.name, assetTag: r.asset_tag, category: r.category }));
  });

  app.get('/export', view, async (req, reply) => {
    const q = parse(zExportQuery.merge(zPage.pick({ q: true })).merge(filterSchema), req.query);
    const rows = ((await listQuery(q).orderBy('assets.name')) as AssetRow[]).map(mapAsset);
    return sendTable(reply, q.format, 'Inventar', columns, rows);
  });

  app.get('/:id', view, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = (await base().where('assets.id', id).first()) as AssetRow | undefined;
    if (!row) throw notFound('Gerät nicht gefunden.');
    return mapAsset(row);
  });

  async function validateRefs(b: Partial<z.infer<typeof assetBody>>) {
    await ensureExists(db, 'users', b.assignedUserId, 'assignedUserId', 'Der Benutzer');
    if (b.supplierId) await ensureExists(db, 'organizations', b.supplierId, 'supplierId', 'Der Lieferant');
  }

  app.post('/', manage, async (req, reply) => {
    const body = parse(assetBody, req.body);
    await validateRefs(body);
    const custom = await ctx.customFields.validate('asset', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'assets', {
      ...assetRecord(body),
      tags: JSON.stringify(body.tags ?? []),
      custom_fields: JSON.stringify(custom),
      created_at: now,
      updated_at: now,
      created_by: req.auth!.user.id,
      updated_by: req.auth!.user.id,
    });
    await auditChange(ctx, req, 'asset.created', 'asset', id, body.name);
    reply.status(201);
    return mapAsset((await base().where('assets.id', id).first()) as AssetRow);
  });

  app.patch('/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const before = await getOr404<AssetRow>(db, 'assets', id, 'Gerät nicht gefunden.');
    const body = parse(patchSchema(assetBody), req.body);
    await validateRefs(body);
    const update: Record<string, unknown> = { ...assetRecord(body), updated_at: nowIso(), updated_by: req.auth!.user.id };
    if (body.customFields !== undefined) update.custom_fields = JSON.stringify(await ctx.customFields.validate('asset', body.customFields, jsonObject(before.custom_fields)));
    await db('assets').where({ id }).update(update);
    const after = await getOr404<AssetRow>(db, 'assets', id);
    await auditChange(ctx, req, 'asset.updated', 'asset', id, String(after.name), before, after);
    return mapAsset((await base().where('assets.id', id).first()) as AssetRow);
  });

  app.delete('/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = await getOr404<AssetRow>(db, 'assets', id, 'Gerät nicht gefunden.');
    await db('assets').where({ id }).delete();
    await ctx.files.removeForEntity('asset', String(id));
    await auditChange(ctx, req, 'asset.deleted', 'asset', id, row.name);
    return { ok: true };
  });

  app.post('/import', manage, async (req) => {
    const { rows } = parse(z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(10_000) }), req.body);
    const result: ImportResult = { created: 0, updated: 0, errors: [] };
    const now = nowIso();
    const userRows = (await db('users').select('id', 'name', 'email')) as Array<{ id: number; name: string; email: string }>;
    const findEnum = <T extends string>(list: readonly T[], labels: Record<string, string>, v: unknown, def: T): T => {
      const s = String(v ?? '').trim().toLowerCase();
      if (!s) return def;
      return list.find((x) => x === s) ?? (Object.entries(labels).find(([, l]) => l.toLowerCase() === s)?.[0] as T | undefined) ?? def;
    };
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i]!;
      const str = (k: string) => (raw[k] === undefined || raw[k] === null ? undefined : String(raw[k]));
      const assigned = str('assignedUser');
      const user = assigned ? userRows.find((u) => u.email.toLowerCase() === assigned.toLowerCase() || u.name.toLowerCase() === assigned.toLowerCase()) : undefined;
      const candidate = {
        name: str('name'),
        assetTag: str('assetTag'),
        category: findEnum(ASSET_CATEGORIES, CATEGORY_LABELS, raw.category, 'other'),
        status: findEnum(ASSET_STATUSES, STATUS_LABELS, raw.status, 'in_stock'),
        manufacturer: str('manufacturer'),
        model: str('model'),
        serialNumber: str('serialNumber'),
        assignedUserId: user?.id ?? null,
        location: str('location'),
        purchaseDate: importDate(str('purchaseDate')),
        purchasePrice: importNumber(str('purchasePrice')),
        currency: str('currency') || 'EUR',
        warrantyUntil: importDate(str('warrantyUntil')),
        ipAddress: str('ipAddress'),
        macAddress: str('macAddress'),
        notes: str('notes'),
        tags: str('tags')?.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
      };
      const r = assetBody.safeParse(candidate);
      if (!r.success) {
        result.errors.push({ row: i + 1, message: r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
        continue;
      }
      const existing = r.data.assetTag ? ((await db('assets').where({ asset_tag: r.data.assetTag }).first('id')) as { id: number } | undefined) : undefined;
      if (existing) {
        await db('assets').where({ id: existing.id }).update({ ...assetRecord(r.data), updated_at: now, updated_by: req.auth!.user.id });
        result.updated++;
      } else {
        await insertId(db, 'assets', { ...assetRecord(r.data), tags: JSON.stringify(r.data.tags ?? []), custom_fields: '{}', created_at: now, updated_at: now, created_by: req.auth!.user.id, updated_by: req.auth!.user.id });
        result.created++;
      }
    }
    await ctx.audit.fromRequest(req, { action: 'asset.imported', entityType: 'asset', summary: `${result.created} angelegt, ${result.updated} aktualisiert` });
    return result;
  });
}

export const assetsModule: ServerModule = {
  id: 'assets',
  name: 'Inventar',
  description: 'Hardware, Geräte und sonstige Betriebsmittel verwalten',
  version: '1.0.0',
  icon: 'monitor-smartphone',
  permissions: [
    { key: 'assets.view', module: 'assets', label: 'Inventar ansehen' },
    { key: 'assets.manage', module: 'assets', label: 'Inventar anlegen, bearbeiten und löschen' },
  ],
  defaultRolePermissions: { manager: ['assets.view', 'assets.manage'], user: ['assets.view'], viewer: ['assets.view'] },
  settings: [{ key: 'assets.warrantyReminderDays', default: 30, schema: z.number().int().min(1).max(365) }],
  migrations: [
    {
      name: '20261127_0200_assets_init',
      async up(knex) {
        await knex.schema.createTable('assets', (t) => {
          t.increments('id').primary();
          t.string('name', 200).notNullable();
          t.string('asset_tag', 50).nullable().unique();
          t.string('category', 30).notNullable().defaultTo('other');
          t.string('status', 20).notNullable().defaultTo('in_stock');
          t.string('manufacturer', 100).nullable();
          t.string('model', 100).nullable();
          t.string('serial_number', 100).nullable();
          t.integer('assigned_user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.string('location', 150).nullable();
          t.string('purchase_date', 10).nullable();
          t.bigInteger('purchase_price_cents').nullable();
          t.string('currency', 3).notNullable().defaultTo('EUR');
          t.string('warranty_until', 10).nullable();
          t.integer('supplier_id').unsigned().nullable().references('id').inTable('organizations').onDelete('SET NULL');
          t.string('ip_address', 64).nullable();
          t.string('mac_address', 64).nullable();
          t.text('notes').nullable();
          t.text('tags').nullable();
          t.text('custom_fields').nullable();
          timestamps(t);
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.integer('updated_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['status']);
          t.index(['assigned_user_id']);
          t.index(['warranty_until']);
        });
      },
      async down(knex) {
        await knex.schema.dropTableIfExists('assets');
      },
    },
  ],
  jobs: [
    {
      name: 'assets.warranty',
      description: 'Erinnerung an auslaufende Garantien',
      intervalMinutes: 12 * 60,
      async run(ctx) {
        const days = ctx.settings.get<number>('assets.warrantyReminderDays');
        const rows = (await ctx.db('assets')
          .whereBetween('warranty_until', [todayIso(), todayIso(days)])
          .whereNotIn('status', ['retired', 'lost'])
          .select('id', 'name', 'asset_tag', 'warranty_until')) as Array<{ id: number; name: string; asset_tag: string | null; warranty_until: string }>;
        if (!rows.length) return 'Keine auslaufenden Garantien';
        const users = await ctx.notifications.usersWithPermission('assets.manage');
        let sent = 0;
        for (const r of rows) {
          sent += await ctx.notifications.create(users, {
            type: 'assets.warranty',
            title: `Garantie läuft aus: ${r.name}`,
            body: `Die Garantie für ${r.name}${r.asset_tag ? ` (${r.asset_tag})` : ''} endet am ${r.warranty_until.split('-').reverse().join('.')}.`,
            link: `/assets/${r.id}`,
            dedupeKey: `asset-warranty-${r.id}-${r.warranty_until}`,
            email: true,
          });
        }
        return `${rows.length} Geräte, ${sent} Benachrichtigungen`;
      },
    },
  ],
  init(ctx) {
    ctx.entities.register({
      type: 'asset',
      label: 'Gerät',
      module: 'assets',
      view: 'assets.view',
      edit: 'assets.manage',
      customFields: true,
      exists: async (id) => !!(await ctx.db('assets').where({ id: Number(id) }).first('id')),
    });
  },
  register,
  async search(ctx, auth, q) {
    if (!hasPermission(auth.permissions, 'assets.view')) return [];
    const rows = (await whereSearch(ctx.db('assets').select('id', 'name', 'asset_tag', 'serial_number', 'category').limit(8), q, ['name', 'asset_tag', 'serial_number', 'model'])) as Array<{
      id: number;
      name: string;
      asset_tag: string | null;
      serial_number: string | null;
      category: string;
    }>;
    return rows.map((r) => ({
      module: 'assets',
      type: 'asset',
      id: r.id,
      title: r.name,
      subtitle: [CATEGORY_LABELS[r.category], r.asset_tag, r.serial_number].filter(Boolean).join(' · '),
      url: `/assets/${r.id}`,
    }));
  },
  async dashboard(ctx, auth) {
    if (!hasPermission(auth.permissions, 'assets.view')) return [];
    const days = ctx.settings.get<number>('assets.warrantyReminderDays');
    const n = async (q: ReturnType<AppContext['db']>) => Number(((await q.count({ c: '*' }).first()) as { c: number | string }).c);
    const [total, inUse, inStock, warranty] = await Promise.all([
      n(ctx.db('assets').whereNotIn('status', ['retired', 'lost'])),
      n(ctx.db('assets').where('status', 'in_use')),
      n(ctx.db('assets').where('status', 'in_stock')),
      n(ctx.db('assets').whereBetween('warranty_until', [todayIso(), todayIso(days)])),
    ]);
    return [
      {
        id: 'assets.stats',
        module: 'assets',
        title: 'Inventar',
        type: 'stats',
        order: 30,
        data: [
          { label: 'Geräte aktiv', value: total, link: '/assets' },
          { label: 'In Benutzung', value: inUse, link: '/assets?status=in_use' },
          { label: 'Auf Lager', value: inStock, link: '/assets?status=in_stock' },
          { label: `Garantie endet (${days} T.)`, value: warranty, link: '/assets?warranty=expiring', tone: warranty ? 'warning' : undefined },
        ],
      },
    ];
  },
};
