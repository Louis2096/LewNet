# Module entwickeln

LewNet ist modular aufgebaut: Lizenzen, Kontakte, Inventar und Tabellen sind jeweils ein Modul.
Ein Modul bringt **Routen, Berechtigungen, Datenbank-Migrationen, Einstellungen, Hintergrundjobs,
Zusatzfelder, Suche und Dashboard-Kacheln** mit. Administratoren schalten Module unter
**Einstellungen → Module** ein und aus (oder fest per `MODULES=`); deaktivierte Module antworten
mit `404` und verschwinden aus Navigation, Suche und Dashboard.

Diese Anleitung zeigt ein Beispielmodul „Verträge“ (`contracts`).

## 1. Server-Modul

`apps/server/src/modules/contracts/index.ts`

```ts
import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { requirePermission } from '../../core/auth/session';
import { insertId, nowIso, paginate, todayIso, whereSearch } from '../../db/index';
import { notFound } from '../../lib/errors';
import { parse, patchSchema, zPage } from '../../lib/validation';
import type { ServerModule } from '../types';

const contractBody = z.object({
  title: z.string().trim().min(1).max(200),
  partner: z.string().trim().max(200).nullable().optional(),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const toRow = (b: Partial<z.infer<typeof contractBody>>) => ({
  ...(b.title !== undefined && { title: b.title }),
  ...(b.partner !== undefined && { partner: b.partner }),
  ...(b.endsAt !== undefined && { ends_at: b.endsAt }),
});

async function register(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const db = ctx.db;
  const view = { preHandler: requirePermission('contracts.view') };
  const manage = { preHandler: requirePermission('contracts.manage') };

  // GET /api/contracts?q=…&page=1
  app.get('/', view, async (req) => {
    const q = parse(zPage, req.query);
    const qb = whereSearch(db('contracts').select('*'), q.q, ['title', 'partner']);
    return paginate(qb, { page: q.page, pageSize: q.pageSize, order: [{ column: 'title', dir: q.dir }] });
  });

  app.get('/:id', view, async (req) => {
    const row = await db('contracts').where({ id: Number((req.params as { id: string }).id) }).first();
    if (!row) throw notFound('Vertrag nicht gefunden.');
    return row;
  });

  app.post('/', manage, async (req, reply) => {
    const body = parse(contractBody, req.body);
    const custom = await ctx.customFields.validate('contract', body.customFields);
    const now = nowIso();
    const id = await insertId(db, 'contracts', { ...toRow(body), custom_fields: JSON.stringify(custom), created_at: now, updated_at: now });
    await ctx.audit.fromRequest(req, { action: 'contract.created', entityType: 'contract', entityId: id, summary: body.title });
    reply.status(201);
    return db('contracts').where({ id }).first();
  });

  // patchSchema(): nur gesendete Felder ändern (keine Standardwerte einsetzen)
  app.patch('/:id', manage, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(patchSchema(contractBody), req.body);
    const n = await db('contracts').where({ id }).update({ ...toRow(body), updated_at: nowIso() });
    if (!n) throw notFound('Vertrag nicht gefunden.');
    await ctx.audit.fromRequest(req, { action: 'contract.updated', entityType: 'contract', entityId: id });
    return db('contracts').where({ id }).first();
  });
}

export const contractsModule: ServerModule = {
  id: 'contracts', // Routen unter /api/contracts
  name: 'Verträge',
  description: 'Verträge und Laufzeiten verwalten',
  version: '1.0.0',
  icon: 'file-signature',
  permissions: [
    { key: 'contracts.view', module: 'contracts', label: 'Verträge ansehen' },
    { key: 'contracts.manage', module: 'contracts', label: 'Verträge anlegen und bearbeiten' },
  ],
  // Rechte für die Systemrollen (Administratoren haben immer alle Rechte)
  defaultRolePermissions: { manager: ['contracts.view', 'contracts.manage'], user: ['contracts.view'], viewer: ['contracts.view'] },
  settings: [{ key: 'contracts.reminderDays', default: 60, schema: z.number().int().min(1).max(365) }],
  migrations: [
    {
      name: '20270101_0100_contracts_init', // eindeutig und sortierbar
      async up(knex) {
        await knex.schema.createTable('contracts', (t) => {
          t.increments('id').primary();
          t.string('title', 200).notNullable();
          t.string('partner', 200).nullable();
          t.string('ends_at', 10).nullable(); // Datum als YYYY-MM-DD
          t.text('custom_fields').nullable(); // JSON (TEXT-Spalten ohne Standardwert, wegen MySQL)
          t.string('created_at', 30).notNullable();
          t.string('updated_at', 30).notNullable();
        });
      },
    },
  ],
  // Zusatzfelder in der Oberfläche (Einstellungen → Zusatzfelder) und Anhänge
  entities: [{ type: 'contract', label: 'Vertrag', customFields: true }],
  jobs: [
    {
      name: 'contracts.reminders',
      description: 'Erinnerung an auslaufende Verträge',
      intervalMinutes: 60 * 24,
      async run(ctx) {
        const until = todayIso(ctx.settings.get<number>('contracts.reminderDays'));
        const rows = await ctx.db('contracts').whereBetween('ends_at', [todayIso(), until]);
        return `${rows.length} Verträge laufen bald aus`; // erscheint unter Einstellungen → Aufgaben
      },
    },
  ],
  register,
  async search(ctx, auth, q) {
    if (!hasPermission(auth.permissions, 'contracts.view')) return [];
    const rows = (await whereSearch(ctx.db('contracts').select('id', 'title', 'partner').limit(8), q, ['title', 'partner'])) as Array<{ id: number; title: string; partner: string | null }>;
    return rows.map((r) => ({ module: 'contracts', type: 'contract', id: r.id, title: r.title, subtitle: r.partner ?? undefined, url: `/contracts/${r.id}` }));
  },
  async dashboard(ctx, auth) {
    if (!hasPermission(auth.permissions, 'contracts.view')) return [];
    const row = (await ctx.db('contracts').count({ c: '*' }).first()) as { c: number | string };
    return [
      {
        id: 'contracts.stats',
        module: 'contracts',
        title: 'Verträge',
        type: 'stats', // 'stats' = Kennzahl-Kacheln, 'list' = Linkliste, 'bars' = Balkendiagramm
        order: 40,
        data: [{ label: 'Verträge', value: Number(row.c), link: '/contracts' }],
      },
    ];
  },
};
```

Dann in `apps/server/src/modules/index.ts` eintragen:

```ts
import { contractsModule } from './contracts/index';

export const allModules: ServerModule[] = [contactsModule, assetsModule, licensesModule, spreadsheetsModule, contractsModule];
```

Beim nächsten Start legt LewNet die Tabelle an und registriert Berechtigungen (sie erscheinen
unter **Rollen**), Einstellungen und Job. Neue Module sind zunächst deaktiviert – aktivieren Sie
sie unter **Einstellungen → Module** (oder fest per `MODULES=…`).

### Was ein Modul nutzen kann (`AppContext`)

| Feld | Zweck |
| --- | --- |
| `db` | Knex-Datenbankzugriff (SQLite, PostgreSQL, MySQL – Abfragen datenbankneutral schreiben) |
| `settings` | `get(key)`, `set(key, value)`; interne Werte mit `getInternal`/`setInternal` |
| `audit` | `fromRequest(req, { action, entityType, entityId, summary })` für das Protokoll |
| `notifications` | `create(userIds, { type, title, body, link, email })` – optional zusätzlich per E-Mail |
| `mail` | `send({ to, subject, text, html })` |
| `files` | Anhänge speichern und lesen |
| `customFields` | `validate(entityType, values)` für Zusatzfelder |
| `jobs`, `modules`, `config`, `log` | Jobs, Modulstatus, Konfiguration, Logger |

Nützliche Hilfen: `parse()`/`patchSchema()`/`zPage` (`lib/validation`), `paginate()`, `insertId()`,
`whereSearch()`, `nowIso()`, `todayIso()` (`db/index`), `notFound()`/`badRequest()`/`forbidden()`
(`lib/errors`), `sendTable()` und `zExportQuery` für CSV-/Excel-Export (`modules/common`),
`requirePermission()` (`core/auth/session`). Öffentliche Endpunkte ohne Anmeldung registriert
ein Modul über `registerPublic` unter `/api/public/<id>/…` (Rate-Limit mit `routeLimit()` setzen).

## 2. Weboberfläche

Seiten liegen unter `apps/web/src/modules/<id>/`. Daten kommen über den `api`-Helfer und
TanStack Query:

```tsx
// apps/web/src/modules/contracts/ContractsList.tsx
import { useQuery } from '@tanstack/react-query';
import { t } from '@/i18n';
import { api } from '@/lib/api';

interface Contract { id: number; title: string; partner: string | null; ends_at: string | null }

export default function ContractsList() {
  const { data } = useQuery({
    queryKey: ['contracts'],
    queryFn: () => api.get<{ items: Contract[]; total: number }>('/api/contracts'),
  });
  return (
    <div className="p-6">
      <h1 className="text-2xl font-semibold">{t('Verträge')}</h1>
      <ul className="mt-4 space-y-1">{data?.items.map((c) => <li key={c.id}>{c.title}</li>)}</ul>
    </div>
  );
}
```

Route in `apps/web/src/App.tsx` – `Guard` blendet die Seite aus, wenn das Modul deaktiviert ist
oder die Berechtigung fehlt:

```tsx
const ContractsList = lazy(() => import('./modules/contracts/ContractsList'));
// …
<Route path="contracts" element={<Guard module="contracts" perm="contracts.view"><ContractsList /></Guard>} />
```

Navigationseintrag in `apps/web/src/layout/AppLayout.tsx` (`NAV`):

```ts
{ to: '/contracts', label: 'Verträge', icon: FileSignature, perm: 'contracts.view', module: 'contracts' },
```

Suche und Dashboard-Kacheln erscheinen ohne weitere Arbeit, da die Oberfläche die Beiträge der
Module generisch darstellt. Texte schreiben Sie auf Deutsch in `t('…')`; englische
Übersetzungen ergänzen Sie in `apps/web/src/i18n/en.ts`.

## 3. Tests

Server-Tests liegen in `apps/server/test/` und starten die App mit einer In-Memory-Datenbank
(siehe `helpers.ts`); `npm test` führt alle Tests aus.
