import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { nowIso, paginate } from '../db/index';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { parseTableFile } from '../lib/tabular';
import { parse } from '../lib/validation';
import type { DashboardWidget, SearchResult } from '../modules/types';
import { requireAuth } from './auth/session';

/** Routes for notifications, attachments, search, dashboard, imports and system info. */
export async function registerCommonRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ------------------------------------------------------------ system

  app.get('/api/health', async () => {
    await ctx.db.raw('select 1');
    return { status: 'ok', version: ctx.version, time: nowIso() };
  });

  app.get('/api/system/info', async (req) => {
    const row = (await ctx.db('users').count({ count: '*' }).first()) as { count: number | string };
    const pub = ctx.settings.publicValues();
    return {
      version: ctx.version,
      siteName: pub['general.siteName'],
      companyName: pub['general.companyName'],
      defaultLocale: pub['general.defaultLocale'],
      accentColor: pub['general.accentColor'],
      loginMessage: pub['general.loginMessage'],
      registration: pub['auth.registration'],
      passwordMinLength: pub['security.passwordMinLength'],
      needsSetup: Number(row.count) === 0,
      mailConfigured: ctx.mail.isConfigured(),
      modules: req.auth
        ? ctx.modules.enabled().map((m) => ({ id: m.id, name: m.name, icon: m.icon, description: m.description }))
        : [],
    };
  });

  // ------------------------------------------------------------ notifications

  app.get('/api/notifications', async (req) => {
    const auth = requireAuth(req);
    const q = parse(
      z.object({ unread: z.coerce.boolean().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }),
      req.query,
    );
    const qb = ctx.db('notifications').where('user_id', auth.user.id);
    if (q.unread) qb.whereNull('read_at');
    const page = await paginate(qb, { page: q.page, pageSize: q.pageSize, order: [{ column: 'id', dir: 'desc' }] });
    const unread = (await ctx.db('notifications').where('user_id', auth.user.id).whereNull('read_at').count({ count: '*' }).first()) as { count: number | string };
    return { ...page, unreadCount: Number(unread.count) };
  });

  app.get('/api/notifications/unread-count', async (req) => {
    const auth = requireAuth(req);
    const unread = (await ctx.db('notifications').where('user_id', auth.user.id).whereNull('read_at').count({ count: '*' }).first()) as { count: number | string };
    return { unreadCount: Number(unread.count) };
  });

  app.post('/api/notifications/:id/read', async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    await ctx.db('notifications').where({ id: Number(id), user_id: auth.user.id }).whereNull('read_at').update({ read_at: nowIso() });
    return { ok: true };
  });

  app.post('/api/notifications/read-all', async (req) => {
    const auth = requireAuth(req);
    await ctx.db('notifications').where({ user_id: auth.user.id }).whereNull('read_at').update({ read_at: nowIso() });
    return { ok: true };
  });

  app.delete('/api/notifications/:id', async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    await ctx.db('notifications').where({ id: Number(id), user_id: auth.user.id }).delete();
    return { ok: true };
  });

  // ------------------------------------------------------------ attachments

  async function entityAccess(type: string, id: string, mode: 'view' | 'edit', permissions: string[]) {
    const entity = ctx.entities.get(type);
    if (!entity || !ctx.modules.isEnabled(entity.module)) throw notFound('Unbekannter Datensatztyp.');
    if (!hasPermission(permissions, mode === 'view' ? entity.view : entity.edit)) throw forbidden();
    if (!(await entity.exists(id))) throw notFound('Datensatz nicht gefunden.');
  }

  const mapAttachment = (r: Record<string, unknown>) => ({
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    filename: r.filename,
    mimeType: r.mime_type,
    size: Number(r.size),
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
  });

  app.get('/api/attachments', async (req) => {
    const auth = requireAuth(req);
    const q = parse(z.object({ entityType: z.string().max(50), entityId: z.string().max(64) }), req.query);
    await entityAccess(q.entityType, q.entityId, 'view', auth.permissions);
    const rows = await ctx.files.list(q.entityType, q.entityId);
    return rows.map((r) => mapAttachment(r as unknown as Record<string, unknown>));
  });

  app.post('/api/attachments', async (req, reply) => {
    const auth = requireAuth(req);
    const file = await req.file({ limits: { fileSize: ctx.config.maxUploadBytes } });
    if (!file) throw badRequest('Keine Datei übermittelt.');
    const fields = file.fields as Record<string, { value?: string } | undefined>;
    const entityType = String(fields.entityType?.value ?? '');
    const entityId = String(fields.entityId?.value ?? '');
    if (!entityType || !entityId) throw badRequest('entityType und entityId sind erforderlich (vor der Datei senden).');
    await entityAccess(entityType, entityId, 'edit', auth.permissions);
    const row = await ctx.files.store(entityType, entityId, { filename: file.filename, mimetype: file.mimetype, stream: file.file }, auth.user.id);
    await ctx.audit.fromRequest(req, { action: 'attachment.uploaded', entityType, entityId, summary: row.filename });
    reply.status(201);
    return mapAttachment(row as unknown as Record<string, unknown>);
  });

  app.get('/api/attachments/:id/download', async (req, reply) => {
    const auth = requireAuth(req);
    const row = await ctx.files.get(Number((req.params as { id: string }).id));
    if (!row) throw notFound();
    await entityAccess(row.entity_type, row.entity_id, 'view', auth.permissions);
    const inline = (req.query as { inline?: string }).inline === '1' && /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(row.mime_type);
    reply
      .header('Content-Type', row.mime_type)
      .header('Content-Length', String(row.size))
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
    return reply.send(ctx.files.open(row));
  });

  app.delete('/api/attachments/:id', async (req) => {
    const auth = requireAuth(req);
    const row = await ctx.files.get(Number((req.params as { id: string }).id));
    if (!row) throw notFound();
    await entityAccess(row.entity_type, row.entity_id, 'edit', auth.permissions);
    await ctx.files.remove(row);
    await ctx.audit.fromRequest(req, { action: 'attachment.deleted', entityType: row.entity_type, entityId: row.entity_id, summary: row.filename });
    return { ok: true };
  });

  // ------------------------------------------------------------ import helper

  app.post('/api/import/parse', async (req) => {
    requireAuth(req);
    const file = await req.file({ limits: { fileSize: ctx.config.maxUploadBytes } });
    if (!file) throw badRequest('Keine Datei übermittelt.');
    const buf = await file.toBuffer();
    try {
      const sheets = await parseTableFile(file.filename, buf);
      return { filename: file.filename, sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.slice(0, 20_001) })) };
    } catch (e) {
      throw badRequest(e instanceof Error ? e.message : 'Datei konnte nicht gelesen werden.');
    }
  });

  // ------------------------------------------------------------ search & dashboard

  app.get('/api/search', async (req) => {
    const auth = requireAuth(req);
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(100) }), req.query);
    const results: SearchResult[] = [];
    for (const m of ctx.modules.enabled()) {
      if (!m.search) continue;
      try {
        results.push(...(await m.search(ctx, auth, q)));
      } catch (err) {
        req.log.warn({ err, module: m.id }, 'Suche im Modul fehlgeschlagen');
      }
    }
    if (hasPermission(auth.permissions, 'admin.users')) {
      const users = (await ctx.db('users')
        .whereRaw('LOWER(name) LIKE ? OR LOWER(email) LIKE ?', [`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`])
        .limit(5)
        .select('id', 'name', 'email')) as Array<{ id: number; name: string; email: string }>;
      results.push(...users.map((u) => ({ module: 'admin', type: 'user', id: u.id, title: u.name, subtitle: u.email, url: `/admin/users/${u.id}` })));
    }
    return { results };
  });

  app.get('/api/dashboard', async (req) => {
    const auth = requireAuth(req);
    const widgets: DashboardWidget[] = [];
    for (const m of ctx.modules.enabled()) {
      if (!m.dashboard) continue;
      try {
        widgets.push(...(await m.dashboard(ctx, auth)));
      } catch (err) {
        req.log.warn({ err, module: m.id }, 'Dashboard-Widget fehlgeschlagen');
      }
    }
    if (hasPermission(auth.permissions, 'admin.audit')) {
      const rows = (await ctx.db('audit_log')
        .whereNotIn('action', ['auth.login', 'auth.logout', 'auth.login_failed'])
        .orderBy('id', 'desc')
        .limit(8)
        .select('id', 'action', 'summary', 'user_name', 'created_at', 'entity_type', 'entity_id')) as Array<Record<string, unknown>>;
      widgets.push({ id: 'core.activity', module: 'admin', title: 'Letzte Aktivitäten', type: 'list', order: 90, data: rows });
    }
    widgets.sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
    return { widgets };
  });
}
