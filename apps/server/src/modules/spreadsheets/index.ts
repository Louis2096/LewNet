import { hasPermission, Spreadsheet as S } from '@lewnet/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { requireAuth, requirePermission } from '../../core/auth/session';
import type { AuthInfo } from '../../core/auth/types';
import { timestamps } from '../../db/coreMigrations';
import { insertId, nowIso, paginate, toBool, whereSearch } from '../../db/index';
import { randomToken } from '../../lib/crypto';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { parse, zPage } from '../../lib/validation';
import { userNameMap } from '../common';
import type { ServerModule } from '../types';
import { RoomManager, type ClientInfo } from './rooms';
import { buildTemplate, TEMPLATES } from './templates';
import { csvToWorkbook, ImportError, sheetToCsv, workbookToXlsx, xlsxToWorkbook } from './xlsx';

type Access = 'owner' | 'edit' | 'view';
type WorkbookRow = {
  id: number;
  title: string;
  description: string | null;
  owner_id: number | null;
  visibility: 'private' | 'internal';
  internal_access: 'view' | 'edit';
  version: number;
  size_bytes: number;
  sheet_count: number;
  template: string | null;
  created_at: string;
  updated_at: string;
  updated_by: number | null;
};

const RANK: Record<Access, number> = { view: 1, edit: 2, owner: 3 };
const META_COLUMNS = ['id', 'title', 'description', 'owner_id', 'visibility', 'internal_access', 'version', 'size_bytes', 'sheet_count', 'template', 'created_at', 'updated_at', 'updated_by'];

const managers = new WeakMap<AppContext, RoomManager>();

export function roomManager(ctx: AppContext): RoomManager {
  let m = managers.get(ctx);
  if (!m) {
    m = new RoomManager(ctx);
    managers.set(ctx, m);
  }
  return m;
}

async function accessOf(db: Knex, auth: AuthInfo, wb: WorkbookRow): Promise<Access | null> {
  if (wb.owner_id === auth.user.id || hasPermission(auth.permissions, 'spreadsheets.manage_all')) return 'owner';
  if (!hasPermission(auth.permissions, 'spreadsheets.view') && !hasPermission(auth.permissions, 'spreadsheets.create')) return null;
  let best: Access | null = null;
  const share = (await db('workbook_shares').where({ workbook_id: wb.id, user_id: auth.user.id }).first('permission')) as { permission: Access } | undefined;
  if (share) best = share.permission;
  if (wb.visibility === 'internal') {
    const internal = wb.internal_access;
    if (!best || RANK[internal] > RANK[best]) best = internal;
  }
  return best;
}

/** Creates a workbook row and returns its id. */
export async function createWorkbookRecord(
  ctx: AppContext,
  input: { ownerId: number; title: string; description?: string | null; data: S.WorkbookData; template?: string | null },
): Promise<number> {
  const json = JSON.stringify(input.data);
  const now = nowIso();
  return insertId(ctx.db, 'workbooks', {
    title: input.title.slice(0, 200),
    description: input.description ?? null,
    owner_id: input.ownerId,
    visibility: 'private',
    internal_access: 'view',
    version: 0,
    data: json,
    size_bytes: Buffer.byteLength(json),
    sheet_count: input.data.sheets.length,
    template: input.template ?? null,
    created_at: now,
    updated_at: now,
    updated_by: input.ownerId,
  });
}

function mapMeta(r: WorkbookRow & { owner_name?: string | null; updated_by_name?: string | null; is_favorite?: unknown; share_permission?: string | null }, access: Access | null) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    ownerId: r.owner_id,
    ownerName: r.owner_name ?? null,
    visibility: r.visibility,
    internalAccess: r.internal_access,
    version: Number(r.version),
    sizeBytes: Number(r.size_bytes),
    sheetCount: Number(r.sheet_count),
    template: r.template,
    favorite: toBool(r.is_favorite),
    access,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    updatedByName: r.updated_by_name ?? null,
  };
}

async function register(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const db = ctx.db;
  const manager = roomManager(ctx);
  ctx.shutdownHooks.push(() => manager.closeAll());
  const viewPerm = { preHandler: requirePermission('spreadsheets.view', 'spreadsheets.create') };
  const createPerm = { preHandler: requirePermission('spreadsheets.create') };

  async function load(req: FastifyRequest, min: Access): Promise<{ wb: WorkbookRow; access: Access; auth: AuthInfo }> {
    const auth = requireAuth(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw notFound('Arbeitsmappe nicht gefunden.');
    const wb = (await db('workbooks').where({ id }).first(META_COLUMNS)) as WorkbookRow | undefined;
    if (!wb) throw notFound('Arbeitsmappe nicht gefunden.');
    const access = await accessOf(db, auth, wb);
    if (!access) throw notFound('Arbeitsmappe nicht gefunden.');
    if (RANK[access] < RANK[min]) throw forbidden(min === 'owner' ? 'Nur der Besitzer kann diese Aktion ausführen.' : 'Sie haben nur Lesezugriff auf diese Arbeitsmappe.');
    return { wb, access, auth };
  }

  async function currentData(wb: WorkbookRow): Promise<{ data: S.WorkbookData; version: number }> {
    const room = manager.peek(wb.id);
    if (room && !room.closed) return { data: room.doc, version: room.version };
    const row = (await db('workbooks').where({ id: wb.id }).first('data', 'version')) as { data: string; version: number };
    return { data: JSON.parse(row.data) as S.WorkbookData, version: Number(row.version) };
  }

  // ------------------------------------------------------------ list & create

  app.get('/', viewPerm, async (req) => {
    const auth = requireAuth(req);
    const q = parse(zPage.extend({ filter: z.enum(['all', 'mine', 'shared', 'internal', 'favorites']).default('all') }), req.query);
    const uid = auth.user.id;
    const all = hasPermission(auth.permissions, 'spreadsheets.manage_all');
    const qb = db('workbooks')
      .leftJoin('users as owner', 'owner.id', 'workbooks.owner_id')
      .leftJoin('users as editor', 'editor.id', 'workbooks.updated_by')
      .leftJoin('workbook_shares as share', function () {
        this.on('share.workbook_id', '=', 'workbooks.id').andOn('share.user_id', '=', db.raw('?', [uid]));
      })
      .leftJoin('workbook_favorites as fav', function () {
        this.on('fav.workbook_id', '=', 'workbooks.id').andOn('fav.user_id', '=', db.raw('?', [uid]));
      })
      .select(
        ...META_COLUMNS.map((c) => `workbooks.${c}`),
        'owner.name as owner_name',
        'editor.name as updated_by_name',
        'share.permission as share_permission',
        db.raw('CASE WHEN fav.user_id IS NULL THEN 0 ELSE 1 END as is_favorite'),
      );
    if (!all || q.filter !== 'all') {
      qb.where((w) => {
        if (q.filter === 'mine') w.where('workbooks.owner_id', uid);
        else if (q.filter === 'shared') w.whereNotNull('share.user_id');
        else if (q.filter === 'internal') w.where('workbooks.visibility', 'internal').whereNot('workbooks.owner_id', uid);
        else if (q.filter === 'favorites') w.whereNotNull('fav.user_id');
        if (!all) w.andWhere((x) => x.where('workbooks.owner_id', uid).orWhereNotNull('share.user_id').orWhere('workbooks.visibility', 'internal'));
      });
    }
    whereSearch(qb, q.q, ['workbooks.title', 'workbooks.description', 'owner.name']);
    const sort: Record<string, string> = { title: 'workbooks.title', updatedAt: 'workbooks.updated_at', createdAt: 'workbooks.created_at', owner: 'owner.name', size: 'workbooks.size_bytes' };
    const page = await paginate<WorkbookRow & { share_permission: Access | null }>(qb, { ...q, order: [{ column: sort[q.sort ?? 'updatedAt'] ?? 'workbooks.updated_at', dir: q.sort ? q.dir : 'desc' }] });
    return {
      ...page,
      items: page.items.map((r) => {
        let access: Access | null = r.owner_id === uid || all ? 'owner' : r.share_permission;
        if (r.visibility === 'internal' && (!access || RANK[r.internal_access] > RANK[access])) access = r.internal_access;
        return mapMeta(r, access);
      }),
    };
  });

  app.get('/templates', viewPerm, async (req) => {
    const auth = requireAuth(req);
    return TEMPLATES.filter((t) => (!t.module || ctx.modules.isEnabled(t.module)) && (!t.permission || hasPermission(auth.permissions, t.permission)));
  });

  app.post('/', createPerm, async (req, reply) => {
    const auth = requireAuth(req);
    const body = parse(
      z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(2000).nullable().optional(), template: z.string().max(50).default('blank'), locale: z.enum(['de', 'en']).optional() }),
      req.body,
    );
    let data: S.WorkbookData;
    try {
      data = await buildTemplate(ctx, auth, body.template);
    } catch (e) {
      throw badRequest(e instanceof Error ? e.message : 'Vorlage nicht verfügbar');
    }
    if (body.locale) data.locale = body.locale;
    const id = await createWorkbookRecord(ctx, { ownerId: auth.user.id, title: body.title, description: body.description, data, template: body.template });
    await ctx.audit.fromRequest(req, { action: 'workbook.created', entityType: 'workbook', entityId: id, summary: body.title });
    reply.status(201);
    return { id };
  });

  app.post('/import', createPerm, async (req, reply) => {
    const auth = requireAuth(req);
    const file = await req.file({ limits: { fileSize: ctx.config.maxUploadBytes } });
    if (!file) throw badRequest('Keine Datei übermittelt.');
    const buf = await file.toBuffer();
    const lower = file.filename.toLowerCase();
    const base = file.filename.replace(/\.[^.]+$/, '') || 'Import';
    let data: S.WorkbookData;
    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) data = await xlsxToWorkbook(buf);
      else if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) data = csvToWorkbook(buf, base.slice(0, 31));
      else throw new ImportError('Nicht unterstütztes Format. Erlaubt sind .xlsx und .csv.');
    } catch (e) {
      if (e instanceof ImportError) throw badRequest(e.message);
      throw e;
    }
    const id = await createWorkbookRecord(ctx, { ownerId: auth.user.id, title: base, data, template: 'import' });
    await ctx.audit.fromRequest(req, { action: 'workbook.imported', entityType: 'workbook', entityId: id, summary: file.filename });
    reply.status(201);
    return { id, sheets: data.sheets.length };
  });

  // ------------------------------------------------------------ single workbook

  app.get('/:id', viewPerm, async (req) => {
    const { wb, access, auth } = await load(req, 'view');
    const { data, version } = await currentData(wb);
    const names = await userNameMap(db, [wb.owner_id, wb.updated_by]);
    const fav = await db('workbook_favorites').where({ workbook_id: wb.id, user_id: auth.user.id }).first('user_id');
    return {
      ...mapMeta({ ...wb, version, owner_name: names.get(wb.owner_id ?? -1) ?? null, updated_by_name: names.get(wb.updated_by ?? -1) ?? null, is_favorite: !!fav }, access),
      data,
    };
  });

  app.patch('/:id', viewPerm, async (req) => {
    const { wb } = await load(req, 'owner');
    const body = parse(
      z.object({
        title: z.string().trim().min(1).max(200).optional(),
        description: z.string().trim().max(2000).nullable().optional(),
        visibility: z.enum(['private', 'internal']).optional(),
        internalAccess: z.enum(['view', 'edit']).optional(),
        ownerId: z.number().int().positive().optional(),
      }),
      req.body,
    );
    const update: Record<string, unknown> = {};
    if (body.title !== undefined) update.title = body.title;
    if (body.description !== undefined) update.description = body.description;
    if (body.visibility !== undefined) update.visibility = body.visibility;
    if (body.internalAccess !== undefined) update.internal_access = body.internalAccess;
    if (body.ownerId !== undefined) {
      const u = await db('users').where({ id: body.ownerId, status: 'active' }).first('id');
      if (!u) throw badRequest('Der neue Besitzer existiert nicht.', { ownerId: 'Nicht gefunden' });
      update.owner_id = body.ownerId;
    }
    if (Object.keys(update).length) await db('workbooks').where({ id: wb.id }).update(update);
    await ctx.audit.fromRequest(req, { action: 'workbook.updated', entityType: 'workbook', entityId: wb.id, summary: body.title ?? wb.title, changes: Object.fromEntries(Object.entries(update).map(([k, v]) => [k, [(wb as Record<string, unknown>)[k] ?? null, v]])) });
    return { ok: true };
  });

  app.delete('/:id', viewPerm, async (req) => {
    const { wb } = await load(req, 'owner');
    await manager.close(wb.id, 'Die Arbeitsmappe wurde gelöscht.');
    await db('workbooks').where({ id: wb.id }).delete();
    await ctx.audit.fromRequest(req, { action: 'workbook.deleted', entityType: 'workbook', entityId: wb.id, summary: wb.title });
    return { ok: true };
  });

  app.post('/:id/duplicate', createPerm, async (req, reply) => {
    const { wb, auth } = await load(req, 'view');
    const { title } = parse(z.object({ title: z.string().trim().min(1).max(200).optional() }), req.body ?? {});
    const { data } = await currentData(wb);
    const id = await createWorkbookRecord(ctx, { ownerId: auth.user.id, title: title ?? `${wb.title} (Kopie)`, description: wb.description, data: S.cloneWorkbook(data), template: wb.template });
    await ctx.audit.fromRequest(req, { action: 'workbook.duplicated', entityType: 'workbook', entityId: id, summary: `Kopie von „${wb.title}“` });
    reply.status(201);
    return { id };
  });

  app.post('/:id/favorite', viewPerm, async (req) => {
    const { wb, auth } = await load(req, 'view');
    await db('workbook_favorites').insert({ workbook_id: wb.id, user_id: auth.user.id }).onConflict(['workbook_id', 'user_id']).ignore();
    return { favorite: true };
  });

  app.delete('/:id/favorite', viewPerm, async (req) => {
    const { wb, auth } = await load(req, 'view');
    await db('workbook_favorites').where({ workbook_id: wb.id, user_id: auth.user.id }).delete();
    return { favorite: false };
  });

  app.get('/:id/shares', viewPerm, async (req) => {
    const { wb } = await load(req, 'view');
    return db('workbook_shares')
      .join('users', 'users.id', 'workbook_shares.user_id')
      .where('workbook_shares.workbook_id', wb.id)
      .select('users.id as userId', 'users.name as name', 'users.email as email', 'workbook_shares.permission as permission')
      .orderBy('users.name');
  });

  app.put('/:id/shares', viewPerm, async (req) => {
    const { wb } = await load(req, 'owner');
    const { shares } = parse(z.object({ shares: z.array(z.object({ userId: z.number().int().positive(), permission: z.enum(['view', 'edit']) })).max(500) }), req.body);
    const unique = new Map(shares.filter((s) => s.userId !== wb.owner_id).map((s) => [s.userId, s.permission]));
    await db.transaction(async (trx) => {
      await trx('workbook_shares').where({ workbook_id: wb.id }).delete();
      if (unique.size) {
        const valid = (await trx('users').whereIn('id', [...unique.keys()]).select('id')) as Array<{ id: number }>;
        const now = nowIso();
        if (valid.length) await trx('workbook_shares').insert(valid.map((u) => ({ workbook_id: wb.id, user_id: u.id, permission: unique.get(u.id), created_at: now })));
      }
    });
    await ctx.audit.fromRequest(req, { action: 'workbook.shared', entityType: 'workbook', entityId: wb.id, summary: `${unique.size} Freigabe(n)` });
    return { ok: true };
  });

  // ------------------------------------------------------------ content API

  app.post('/:id/ops', viewPerm, async (req) => {
    const { wb, auth } = await load(req, 'edit');
    const body = parse(z.object({ base: z.number().int().min(0).optional(), ops: z.array(z.unknown()).min(1).max(1000) }), req.body);
    const room = await manager.get(wb.id);
    const results: Array<{ ok: boolean; version?: number; error?: string }> = [];
    try {
      let base = body.base ?? room.version;
      for (const op of body.ops) {
        const r = room.apply(op as S.Op, base, { userId: auth.user.id });
        if (r.ok) {
          results.push({ ok: true, version: r.version });
          if (body.base === undefined) base = room.version;
        } else results.push({ ok: false, error: r.reason });
      }
      await room.save();
    } finally {
      manager.release(room);
    }
    return { version: room.version, results };
  });

  app.get('/:id/values', viewPerm, async (req) => {
    const { wb } = await load(req, 'view');
    const q = parse(z.object({ sheet: z.string().max(100).optional(), range: z.string().max(30).optional(), format: z.enum(['value', 'text', 'raw']).default('value') }), req.query);
    const { data } = await currentData(wb);
    const sheet = q.sheet ? (S.findSheetByName(data, q.sheet) ?? S.findSheet(data, q.sheet)) : data.sheets[0];
    if (!sheet) throw notFound('Tabellenblatt nicht gefunden.');
    const bounds = S.usedBounds(sheet);
    const rect = q.range ? S.parseRect(q.range) : { r1: 0, c1: 0, r2: Math.max(0, bounds.rows - 1), c2: Math.max(0, bounds.cols - 1) };
    if (!rect) throw badRequest('Ungültiger Bereich, erwartet z. B. A1:C10.');
    if ((rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1) > 200_000) throw badRequest('Bereich zu groß (max. 200.000 Zellen).');
    const model = new S.WorkbookModel(S.cloneWorkbook(data));
    const values: unknown[][] = [];
    for (let r = rect.r1; r <= rect.r2; r++) {
      const row: unknown[] = [];
      for (let c = rect.c1; c <= rect.c2; c++) {
        if (q.format === 'raw') row.push(sheet.cells[S.cellKey(r, c)]?.v ?? null);
        else if (q.format === 'text') row.push(model.view(sheet.id, r, c).text);
        else {
          const v = model.getValue(sheet.id, r, c);
          row.push(v instanceof S.FormulaError ? v.code : v);
        }
      }
      values.push(row);
    }
    return { sheet: sheet.name, range: S.rectToA1(rect), values };
  });

  app.get('/:id/export', viewPerm, async (req, reply) => {
    const { wb, auth } = await load(req, 'view');
    const q = parse(z.object({ format: z.enum(['xlsx', 'csv']).default('xlsx'), sheet: z.string().max(100).optional() }), req.query);
    const { data } = await currentData(wb);
    const safe = wb.title.replace(/[^\p{L}\p{N} _.-]+/gu, '_').slice(0, 100) || 'Tabelle';
    if (q.format === 'csv') {
      const sheet = q.sheet ? (S.findSheet(data, q.sheet) ?? S.findSheetByName(data, q.sheet)) : data.sheets[0];
      if (!sheet) throw notFound('Tabellenblatt nicht gefunden.');
      const name = `${safe} - ${sheet.name}.csv`;
      reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(name)}`);
      return reply.send(sheetToCsv(data, sheet.id));
    }
    const buf = await workbookToXlsx(data, { title: wb.title, author: auth.user.name });
    reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(`${safe}.xlsx`)}`);
    return reply.send(buf);
  });

  // ------------------------------------------------------------ snapshots (versions)

  app.get('/:id/snapshots', viewPerm, async (req) => {
    const { wb } = await load(req, 'view');
    return db('workbook_snapshots')
      .leftJoin('users', 'users.id', 'workbook_snapshots.created_by')
      .where('workbook_snapshots.workbook_id', wb.id)
      .orderBy('workbook_snapshots.id', 'desc')
      .select('workbook_snapshots.id', 'workbook_snapshots.name', 'workbook_snapshots.version', 'workbook_snapshots.created_at as createdAt', 'users.name as createdByName');
  });

  app.post('/:id/snapshots', viewPerm, async (req, reply) => {
    const { wb, auth } = await load(req, 'edit');
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200).optional() }), req.body ?? {});
    const { data, version } = await currentData(wb);
    const sid = await insertId(db, 'workbook_snapshots', {
      workbook_id: wb.id,
      name: name ?? `Version vom ${new Date().toLocaleString('de-DE')}`,
      version,
      data: JSON.stringify(data),
      created_by: auth.user.id,
      created_at: nowIso(),
    });
    await ctx.audit.fromRequest(req, { action: 'workbook.snapshot', entityType: 'workbook', entityId: wb.id, summary: name ?? 'Version gespeichert' });
    reply.status(201);
    return { id: sid };
  });

  app.post('/:id/snapshots/:sid/restore', viewPerm, async (req) => {
    const { wb, auth } = await load(req, 'edit');
    const sid = Number((req.params as { sid: string }).sid);
    const snap = (await db('workbook_snapshots').where({ id: sid, workbook_id: wb.id }).first()) as { data: string; name: string } | undefined;
    if (!snap) throw notFound('Version nicht gefunden.');
    // keep the current state as a version before restoring
    const { data: current, version } = await currentData(wb);
    await insertId(db, 'workbook_snapshots', { workbook_id: wb.id, name: `Vor Wiederherstellung von „${snap.name}“`, version, data: JSON.stringify(current), created_by: auth.user.id, created_at: nowIso() });
    const room = await manager.get(wb.id);
    room.reset(JSON.parse(snap.data) as S.WorkbookData, auth.user.id);
    await room.save();
    manager.release(room);
    await ctx.audit.fromRequest(req, { action: 'workbook.restored', entityType: 'workbook', entityId: wb.id, summary: snap.name });
    return { ok: true, version: room.version };
  });

  app.delete('/:id/snapshots/:sid', viewPerm, async (req) => {
    const { wb } = await load(req, 'owner');
    await db('workbook_snapshots').where({ id: Number((req.params as { sid: string }).sid), workbook_id: wb.id }).delete();
    return { ok: true };
  });

  // ------------------------------------------------------------ real-time collaboration

  app.get('/:id/live', { websocket: true }, async (socket, req) => {
    const fail = (code: number, reason: string) => {
      try {
        socket.send(JSON.stringify({ type: 'closed', reason }));
      } catch {
        /* ignore */
      }
      socket.close(code, reason);
    };
    const origin = req.headers.origin;
    if (origin) {
      const host = ctx.config.baseUrl ? new URL(ctx.config.baseUrl).host : req.headers.host;
      try {
        if (new URL(origin).host !== host) return fail(1008, 'Ungültiger Ursprung');
      } catch {
        return fail(1008, 'Ungültiger Ursprung');
      }
    }
    if (!req.auth) return fail(4001, 'Nicht angemeldet');
    let loaded: Awaited<ReturnType<typeof load>>;
    try {
      loaded = await load(req, 'view');
    } catch (e) {
      return fail(4004, e instanceof Error ? e.message : 'Kein Zugriff');
    }
    const room = await manager.get(loaded.wb.id);
    const client: ClientInfo = {
      clientId: randomToken(9),
      userId: loaded.auth.user.id,
      name: loaded.auth.user.name,
      color: room.nextColor(),
      access: loaded.access,
      socket,
    };
    room.join(client);
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) {
        socket.terminate?.();
        return;
      }
      alive = false;
      try {
        socket.ping?.();
      } catch {
        /* ignore */
      }
    }, 30_000);
    heartbeat.unref();
    socket.on('pong', () => {
      alive = true;
    });
    socket.on('message', (raw: Buffer) => {
      alive = true;
      let msg: { type?: string; id?: string; base?: number; op?: S.Op; sheet?: string; sel?: ClientInfo['sel'] };
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      switch (msg.type) {
        case 'op': {
          if (client.access === 'view') {
            room.send(client, { type: 'reject', opId: msg.id, reason: 'Nur Lesezugriff', resync: true });
            return;
          }
          const r = room.apply(msg.op as S.Op, Number(msg.base), { userId: client.userId, clientId: client.clientId, opId: msg.id });
          if (!r.ok) room.send(client, { type: 'reject', opId: msg.id, reason: r.reason, resync: r.resync });
          else if (!r.op) room.send(client, { type: 'ack', opId: msg.id, version: r.version });
          return;
        }
        case 'presence':
          room.presence(client.clientId, typeof msg.sheet === 'string' ? msg.sheet.slice(0, 64) : undefined, msg.sel ?? null);
          return;
        case 'resync':
          room.send(client, { type: 'reset', version: room.version, data: room.doc });
          return;
        case 'ping':
          room.send(client, { type: 'pong' });
          return;
      }
    });
    socket.on('close', () => {
      clearInterval(heartbeat);
      room.leave(client.clientId);
    });
  });
}

export const spreadsheetsModule: ServerModule = {
  id: 'spreadsheets',
  name: 'Tabellen',
  description: 'Tabellenkalkulation mit Formeln, Echtzeit-Zusammenarbeit und Excel-Import/-Export',
  version: '1.0.0',
  icon: 'sheet',
  permissions: [
    { key: 'spreadsheets.view', module: 'spreadsheets', label: 'Freigegebene Tabellen öffnen' },
    { key: 'spreadsheets.create', module: 'spreadsheets', label: 'Eigene Tabellen erstellen und bearbeiten' },
    { key: 'spreadsheets.manage_all', module: 'spreadsheets', label: 'Alle Tabellen verwalten (auch fremde)' },
  ],
  defaultRolePermissions: {
    manager: ['spreadsheets.view', 'spreadsheets.create'],
    user: ['spreadsheets.view', 'spreadsheets.create'],
    viewer: ['spreadsheets.view'],
  },
  migrations: [
    {
      name: '20261127_0400_spreadsheets_init',
      async up(knex) {
        await knex.schema.createTable('workbooks', (t) => {
          t.increments('id').primary();
          t.string('title', 200).notNullable();
          t.text('description').nullable();
          t.integer('owner_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.string('visibility', 20).notNullable().defaultTo('private');
          t.string('internal_access', 10).notNullable().defaultTo('view');
          t.integer('version').notNullable().defaultTo(0);
          t.text('data', 'longtext').notNullable();
          t.integer('size_bytes').notNullable().defaultTo(0);
          t.integer('sheet_count').notNullable().defaultTo(1);
          t.string('template', 50).nullable();
          timestamps(t);
          t.integer('updated_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.index(['owner_id']);
          t.index(['updated_at']);
        });
        await knex.schema.createTable('workbook_shares', (t) => {
          t.integer('workbook_id').unsigned().notNullable().references('id').inTable('workbooks').onDelete('CASCADE');
          t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
          t.string('permission', 10).notNullable();
          t.string('created_at', 32).notNullable();
          t.primary(['workbook_id', 'user_id']);
        });
        await knex.schema.createTable('workbook_favorites', (t) => {
          t.integer('workbook_id').unsigned().notNullable().references('id').inTable('workbooks').onDelete('CASCADE');
          t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
          t.primary(['workbook_id', 'user_id']);
        });
        await knex.schema.createTable('workbook_snapshots', (t) => {
          t.increments('id').primary();
          t.integer('workbook_id').unsigned().notNullable().references('id').inTable('workbooks').onDelete('CASCADE');
          t.string('name', 200).notNullable();
          t.integer('version').notNullable();
          t.text('data', 'longtext').notNullable();
          t.integer('created_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          t.string('created_at', 32).notNullable();
          t.index(['workbook_id']);
        });
      },
      async down(knex) {
        for (const t of ['workbook_snapshots', 'workbook_favorites', 'workbook_shares', 'workbooks']) await knex.schema.dropTableIfExists(t);
      },
    },
  ],
  init(ctx) {
    ctx.entities.register({
      type: 'workbook',
      label: 'Arbeitsmappe',
      module: 'spreadsheets',
      view: 'spreadsheets.manage_all',
      edit: 'spreadsheets.manage_all',
      exists: async (id) => !!(await ctx.db('workbooks').where({ id: Number(id) }).first('id')),
    });
  },
  register,
  async search(ctx, auth, q) {
    if (!hasPermission(auth.permissions, 'spreadsheets.view') && !hasPermission(auth.permissions, 'spreadsheets.create')) return [];
    const uid = auth.user.id;
    const qb = ctx.db('workbooks').select('id', 'title', 'updated_at').limit(8);
    if (!hasPermission(auth.permissions, 'spreadsheets.manage_all')) {
      qb.where((w) => w.where('owner_id', uid).orWhere('visibility', 'internal').orWhereIn('id', ctx.db('workbook_shares').select('workbook_id').where('user_id', uid)));
    }
    const rows = (await whereSearch(qb, q, ['title', 'description'])) as Array<{ id: number; title: string; updated_at: string }>;
    return rows.map((r) => ({ module: 'spreadsheets', type: 'workbook', id: r.id, title: r.title, subtitle: 'Arbeitsmappe', url: `/spreadsheets/${r.id}` }));
  },
  async dashboard(ctx, auth) {
    if (!hasPermission(auth.permissions, 'spreadsheets.view') && !hasPermission(auth.permissions, 'spreadsheets.create')) return [];
    const uid = auth.user.id;
    const rows = (await ctx.db('workbooks')
      .leftJoin('users', 'users.id', 'workbooks.updated_by')
      .where((w) => w.where('workbooks.owner_id', uid).orWhere('workbooks.visibility', 'internal').orWhereIn('workbooks.id', ctx.db('workbook_shares').select('workbook_id').where('user_id', uid)))
      .orderBy('workbooks.updated_at', 'desc')
      .limit(6)
      .select('workbooks.id', 'workbooks.title', 'workbooks.updated_at', 'users.name as editor')) as Array<{ id: number; title: string; updated_at: string; editor: string | null }>;
    return [
      {
        id: 'spreadsheets.recent',
        module: 'spreadsheets',
        title: 'Zuletzt bearbeitete Tabellen',
        type: 'list',
        order: 35,
        data: rows.map((r) => ({ title: r.title, subtitle: r.editor ? `zuletzt von ${r.editor}` : undefined, date: r.updated_at, link: `/spreadsheets/${r.id}` })),
      },
    ];
  },
};
