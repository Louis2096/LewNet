import { hasPermission } from '@lewnet/shared';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { timestamps } from '../../db/coreMigrations';
import { nowIso, todayIso, whereSearch } from '../../db/index';
import type { DashboardWidget, ServerModule } from '../types';
import { addDaysIso, daysBetween, mapLicense, STATUS_LABELS, type LicenseRow } from './model';
import { registerPublicLicenseApi } from './public';
import { licenseBaseQuery, registerLicenseRoutes } from './routes';

function formatDateDe(iso: string): string {
  return iso.split('-').reverse().join('.');
}

/** Sends reminders for upcoming expirations and notice deadlines. */
async function runReminders(ctx: AppContext): Promise<string> {
  const windows = [...new Set(ctx.settings.get<number[]>('licenses.reminderDays'))].sort((a, b) => b - a);
  if (!windows.length) return 'Keine Erinnerungsfristen konfiguriert';
  const maxWindow = windows[0]!;
  const today = todayIso();
  const rows = (await ctx.db('licenses')
    .join('license_products', 'license_products.id', 'licenses.product_id')
    .where('licenses.status', 'active')
    .whereNotNull('licenses.expires_at')
    .where('licenses.expires_at', '>=', addDaysIso(today, -1))
    .where('licenses.expires_at', '<=', addDaysIso(today, maxWindow + 3650))
    .select('licenses.*', 'license_products.name as product_name')) as Array<LicenseRow & { product_name: string }>;
  let managers: number[] | null = null;
  let sent = 0;
  for (const lic of rows) {
    const targets: Array<{ kind: 'expiry' | 'notice'; date: string }> = [{ kind: 'expiry', date: lic.expires_at! }];
    if (lic.notice_period_days && (lic.auto_renew === true || lic.auto_renew === 1)) {
      targets.push({ kind: 'notice', date: addDaysIso(lic.expires_at!, -Number(lic.notice_period_days)) });
    }
    for (const target of targets) {
      const left = daysBetween(today, target.date);
      if (left < 0) continue;
      const matching = windows.filter((w) => left <= w);
      if (!matching.length) continue;
      const window = Math.min(...matching);
      const done = await ctx.db('license_reminders').where({ license_id: lic.id, kind: target.kind, days: window, target_date: target.date }).first('id');
      if (done) continue;
      await ctx.db('license_reminders').insert({ license_id: lic.id, kind: target.kind, days: window, target_date: target.date, sent_at: nowIso() });
      let recipients: number[] = [];
      if (lic.owner_user_id) {
        const owner = await ctx.db('users').where({ id: lic.owner_user_id, status: 'active' }).first('id');
        if (owner) recipients = [Number(lic.owner_user_id)];
      }
      if (!recipients.length) recipients = managers ??= await ctx.notifications.usersWithPermission('licenses.manage');
      const label = `${lic.product_name}${lic.name ? ` (${lic.name})` : ''}`;
      const when = left === 0 ? 'heute' : left === 1 ? 'morgen' : `in ${left} Tagen`;
      const title =
        target.kind === 'expiry' ? `Lizenz läuft ${when} ab: ${label}` : `Kündigungsfrist endet ${when}: ${label}`;
      const body =
        target.kind === 'expiry'
          ? `Die Lizenz „${label}“ läuft am ${formatDateDe(target.date)} ab.${lic.auto_renew ? ' Sie verlängert sich automatisch.' : ' Bitte rechtzeitig verlängern.'}`
          : `Die Lizenz „${label}“ verlängert sich automatisch. Eine Kündigung ist nur bis zum ${formatDateDe(target.date)} möglich.`;
      sent += await ctx.notifications.create(recipients, { type: `licenses.${target.kind}`, title, body, link: `/licenses/${lic.id}`, email: true });
    }
  }
  return `${rows.length} Lizenzen geprüft, ${sent} Benachrichtigungen versendet`;
}

export const licensesModule: ServerModule = {
  id: 'licenses',
  name: 'Lizenzen',
  description: 'Software-Lizenzen verwalten, Lizenzschlüssel vergeben und Laufzeiten überwachen',
  version: '1.0.0',
  icon: 'key-round',
  permissions: [
    { key: 'licenses.view', module: 'licenses', label: 'Lizenzen ansehen' },
    { key: 'licenses.view_keys', module: 'licenses', label: 'Lizenzschlüssel im Klartext sehen' },
    { key: 'licenses.manage', module: 'licenses', label: 'Lizenzen und Produkte anlegen, bearbeiten und löschen' },
    { key: 'licenses.issue', module: 'licenses', label: 'Kundenlizenzen erzeugen und Aktivierungen verwalten' },
  ],
  defaultRolePermissions: {
    manager: ['licenses.view', 'licenses.view_keys', 'licenses.manage', 'licenses.issue'],
    user: ['licenses.view'],
    viewer: ['licenses.view'],
  },
  settings: [
    { key: 'licenses.reminderDays', default: [90, 30, 7], schema: z.array(z.number().int().min(0).max(3650)).max(10) },
    { key: 'licenses.expiringDays', default: 30, schema: z.number().int().min(1).max(365) },
    { key: 'licenses.keyTemplate', default: 'XXXXX-XXXXX-XXXXX-XXXXX', schema: z.string().trim().min(4).max(200) },
    { key: 'licenses.defaultCurrency', default: 'EUR', schema: z.string().trim().length(3).toUpperCase() },
    { key: 'licenses.tokenValidityDays', default: 7, schema: z.number().int().min(1).max(365) },
    { key: 'licenses.publicApi', default: true, schema: z.boolean() },
  ],
  migrations: [
    {
      name: '20261127_0300_licenses_init',
      async up(knex) {
        await knex.schema.createTable('license_products', (t) => {
          t.increments('id').primary();
          t.string('name', 200).notNullable();
          t.string('kind', 20).notNullable().defaultTo('external');
          t.string('product_code', 100).nullable();
          t.string('manufacturer', 200).nullable();
          t.integer('vendor_id').unsigned().nullable().references('id').inTable('organizations').onDelete('SET NULL');
          t.string('category', 100).nullable();
          t.string('version', 50).nullable();
          t.string('website', 255).nullable();
          t.text('description').nullable();
          t.string('key_template', 200).nullable();
          t.string('default_type', 30).nullable();
          t.integer('default_duration_months').nullable();
          t.integer('default_max_activations').nullable();
          t.text('default_features').nullable();
          t.text('notes').nullable();
          t.text('custom_fields').nullable();
          timestamps(t);
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['name']);
          t.index(['product_code']);
        });
        await knex.schema.createTable('licenses', (t) => {
          t.increments('id').primary();
          t.integer('product_id').unsigned().notNullable().references('id').inTable('license_products').onDelete('RESTRICT');
          t.string('name', 200).nullable();
          t.text('license_key').nullable();
          t.string('type', 30).notNullable().defaultTo('subscription');
          t.string('direction', 20).notNullable().defaultTo('inbound');
          t.string('status', 20).notNullable().defaultTo('active');
          t.integer('seats').nullable();
          t.integer('max_activations').nullable();
          t.integer('organization_id').unsigned().nullable().references('id').inTable('organizations').onDelete('SET NULL');
          t.integer('contact_id').unsigned().nullable().references('id').inTable('contacts').onDelete('SET NULL');
          t.string('holder_name', 200).nullable();
          t.string('holder_email', 255).nullable();
          t.integer('owner_user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.string('purchase_date', 10).nullable();
          t.string('start_date', 10).nullable();
          t.string('expires_at', 10).nullable();
          t.boolean('auto_renew').notNullable().defaultTo(false);
          t.integer('notice_period_days').nullable();
          t.string('billing_cycle', 20).notNullable().defaultTo('once');
          t.bigInteger('cost_cents').nullable();
          t.string('currency', 3).notNullable().defaultTo('EUR');
          t.string('order_number', 100).nullable();
          t.string('invoice_number', 100).nullable();
          t.string('cost_center', 100).nullable();
          t.text('features').nullable();
          t.text('tags').nullable();
          t.text('notes').nullable();
          t.text('custom_fields').nullable();
          timestamps(t);
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.integer('updated_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['product_id']);
          t.index(['expires_at']);
          t.index(['status']);
          t.index(['organization_id']);
        });
        await knex.schema.createTable('license_assignments', (t) => {
          t.increments('id').primary();
          t.integer('license_id').unsigned().notNullable().references('id').inTable('licenses').onDelete('CASCADE');
          t.string('assignee_type', 20).notNullable();
          t.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.integer('contact_id').unsigned().nullable().references('id').inTable('contacts').onDelete('SET NULL');
          t.integer('asset_id').unsigned().nullable().references('id').inTable('assets').onDelete('SET NULL');
          t.string('label', 200).nullable();
          t.string('note', 1000).nullable();
          t.string('assigned_at', 32).notNullable();
          t.string('released_at', 32).nullable();
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['license_id']);
          t.index(['user_id']);
          t.index(['asset_id']);
        });
        await knex.schema.createTable('license_activations', (t) => {
          t.increments('id').primary();
          t.integer('license_id').unsigned().notNullable().references('id').inTable('licenses').onDelete('CASCADE');
          t.string('machine_id', 200).notNullable();
          t.string('hostname', 200).nullable();
          t.string('ip', 64).nullable();
          t.string('app_version', 50).nullable();
          t.text('meta').nullable();
          t.string('activated_at', 32).notNullable();
          t.string('last_seen_at', 32).notNullable();
          t.string('deactivated_at', 32).nullable();
          t.unique(['license_id', 'machine_id']);
        });
        await knex.schema.createTable('license_reminders', (t) => {
          t.increments('id').primary();
          t.integer('license_id').unsigned().notNullable().references('id').inTable('licenses').onDelete('CASCADE');
          t.string('kind', 20).notNullable();
          t.integer('days').notNullable();
          t.string('target_date', 10).notNullable();
          t.string('sent_at', 32).notNullable();
          t.unique(['license_id', 'kind', 'days', 'target_date']);
        });
      },
      async down(knex) {
        for (const t of ['license_reminders', 'license_activations', 'license_assignments', 'licenses', 'license_products']) await knex.schema.dropTableIfExists(t);
      },
    },
  ],
  jobs: [{ name: 'licenses.reminders', description: 'Erinnerungen an Ablaufdaten und Kündigungsfristen', intervalMinutes: 60, run: runReminders }],
  init(ctx) {
    ctx.entities.register({
      type: 'license',
      label: 'Lizenz',
      module: 'licenses',
      view: 'licenses.view',
      edit: 'licenses.manage',
      customFields: true,
      exists: async (id) => !!(await ctx.db('licenses').where({ id: Number(id) }).first('id')),
    });
    ctx.entities.register({
      type: 'license_product',
      label: 'Lizenzprodukt',
      module: 'licenses',
      view: 'licenses.view',
      edit: 'licenses.manage',
      customFields: true,
      exists: async (id) => !!(await ctx.db('license_products').where({ id: Number(id) }).first('id')),
    });
  },
  register: registerLicenseRoutes,
  registerPublic: registerPublicLicenseApi,
  async search(ctx, auth, q) {
    if (!hasPermission(auth.permissions, 'licenses.view')) return [];
    const cols = ['licenses.name', 'license_products.name', 'licenses.holder_name', 'licenses.order_number', 'organizations.name'];
    if (hasPermission(auth.permissions, 'licenses.view_keys')) cols.push('licenses.license_key');
    const rows = (await whereSearch(licenseBaseQuery(ctx.db).limit(10), q, cols)) as LicenseRow[];
    const products = (await whereSearch(ctx.db('license_products').select('id', 'name', 'manufacturer').limit(5), q, ['name', 'manufacturer', 'product_code'])) as Array<{
      id: number;
      name: string;
      manufacturer: string | null;
    }>;
    const expiringDays = ctx.settings.get<number>('licenses.expiringDays');
    return [
      ...rows.map((r) => {
        const l = mapLicense(r, { showKey: false, expiringDays });
        return {
          module: 'licenses',
          type: 'license',
          id: l.id,
          title: `${l.productName}${l.name ? ` – ${l.name}` : ''}`,
          subtitle: [STATUS_LABELS[l.effectiveStatus], l.holderName ?? l.organizationName, l.expiresAt ? `bis ${formatDateDe(String(l.expiresAt))}` : null].filter(Boolean).join(' · '),
          url: `/licenses/${l.id}`,
        };
      }),
      ...products.map((p) => ({ module: 'licenses', type: 'license_product', id: p.id, title: p.name, subtitle: ['Produkt', p.manufacturer].filter(Boolean).join(' · '), url: `/licenses/products/${p.id}` })),
    ];
  },
  async dashboard(ctx, auth) {
    if (!hasPermission(auth.permissions, 'licenses.view')) return [];
    const expiringDays = ctx.settings.get<number>('licenses.expiringDays');
    const rows = (await licenseBaseQuery(ctx.db)) as LicenseRow[];
    const list = rows.map((r) => mapLicense(r, { showKey: false, expiringDays }));
    const active = list.filter((l) => l.effectiveStatus === 'active' || l.effectiveStatus === 'expiring');
    const expiring = list.filter((l) => l.effectiveStatus === 'expiring');
    const expired = list.filter((l) => l.effectiveStatus === 'expired');
    const annual = active.filter((l) => l.direction === 'inbound').reduce((s, l) => s + (l.annualCost ?? 0), 0);
    const seats = active.reduce((s, l) => s + (l.seats ?? 0), 0);
    const used = active.reduce((s, l) => s + (l.seats ? Math.min(l.seats, l.assignedCount ?? 0) : 0), 0);
    const currency = ctx.settings.get<string>('licenses.defaultCurrency');
    const upcoming = list
      .filter((l) => (l.effectiveStatus === 'active' || l.effectiveStatus === 'expiring') && l.daysUntilExpiry !== null && l.daysUntilExpiry <= 120)
      .sort((a, b) => (a.daysUntilExpiry ?? 0) - (b.daysUntilExpiry ?? 0))
      .slice(0, 8);
    const byVendor = new Map<string, number>();
    for (const l of active) {
      if (l.direction !== 'inbound' || !l.annualCost) continue;
      const key = String(l.manufacturer ?? l.organizationName ?? 'Ohne Hersteller');
      byVendor.set(key, (byVendor.get(key) ?? 0) + l.annualCost);
    }
    const widgets: DashboardWidget[] = [
      {
        id: 'licenses.stats',
        module: 'licenses',
        title: 'Lizenzen',
        type: 'stats',
        order: 10,
        data: [
          { label: 'Gültige Lizenzen', value: active.length, link: '/licenses?status=valid' },
          { label: `Laufen ab (${expiringDays} Tage)`, value: expiring.length, link: '/licenses?status=expiring', tone: expiring.length ? 'warning' : undefined },
          { label: 'Abgelaufen', value: expired.length, link: '/licenses?status=expired', tone: expired.length ? 'danger' : undefined },
          { label: 'Kosten pro Jahr', value: Math.round(annual * 100) / 100, format: 'currency', currency },
          ...(seats ? [{ label: 'Platz-Auslastung', value: seats ? used / seats : 0, format: 'percent', hint: `${used} von ${seats} Plätzen` }] : []),
        ],
      },
      {
        id: 'licenses.upcoming',
        module: 'licenses',
        title: 'Nächste Abläufe',
        type: 'list',
        order: 20,
        data: upcoming.map((l) => ({
          title: `${l.productName}${l.name ? ` – ${l.name}` : ''}`,
          subtitle: l.holderName ?? l.organizationName ?? undefined,
          date: l.expiresAt,
          daysLeft: l.daysUntilExpiry,
          status: l.effectiveStatus,
          link: `/licenses/${l.id}`,
        })),
      },
    ];
    if (byVendor.size) {
      widgets.push({
        id: 'licenses.costs',
        module: 'licenses',
        title: 'Jährliche Kosten nach Hersteller',
        type: 'bars',
        order: 25,
        data: {
          currency,
          items: [...byVendor.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 })),
        },
      });
    }
    return widgets;
  },
};
