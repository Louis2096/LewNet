import { SUPER_PERMISSION, hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { insertId, nowIso, paginate, parseJson, toBool, whereSearch } from '../db/index';
import { hashPassword, randomToken } from '../lib/crypto';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { parse, patchSchema, zEmail, zPage } from '../lib/validation';
import { appUrl, createOneTimeToken } from './auth/routes';
import { requireAuth, requirePermission, revokeUserSessions } from './auth/session';
import type { UserRow } from './auth/types';
import { diffRecords } from './audit';
import { CUSTOM_FIELD_TYPES, mapCustomFieldRow } from './customFields';
import { checkPasswordPolicy, countAdmins, createUser, findUserByEmail, loadRoles, setUserRoles, toPublicUser } from './users';

async function userWithRoles(ctx: AppContext, id: number) {
  const user = (await ctx.db('users').where({ id }).first()) as UserRow | undefined;
  if (!user) throw notFound('Benutzer nicht gefunden.');
  const roles = await loadRoles(ctx.db, id);
  return {
    ...toPublicUser(
      user,
      roles.map(({ id: rid, key, name }) => ({ id: rid, key, name })),
    ),
    lockedUntil: user.locked_until && Date.parse(user.locked_until) > Date.now() ? user.locked_until : null,
  };
}

async function sendInvite(ctx: AppContext, req: import('fastify').FastifyRequest, userId: number): Promise<string> {
  const user = (await ctx.db('users').where({ id: userId }).first()) as UserRow;
  const token = await createOneTimeToken(ctx, 'invite', userId, 24 * 7);
  const url = `${appUrl(ctx, req)}/invite?token=${encodeURIComponent(token)}`;
  const site = ctx.settings.get<string>('general.siteName');
  await ctx.mail.send({
    to: user.email,
    subject: `Einladung zu ${site}`,
    text: `Hallo ${user.name},\n\nSie wurden zu ${site} eingeladen. Über folgenden Link legen Sie Ihr Passwort fest (7 Tage gültig):\n${url}`,
    html: ctx.mail.renderHtml(`Einladung zu ${site}`, [`Hallo ${user.name},`, `Sie wurden zu ${site} eingeladen. Legen Sie über den Button Ihr Passwort fest. Der Link ist 7 Tage gültig.`], {
      label: 'Einladung annehmen',
      url,
    }),
  });
  return url;
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const usersPerm = { preHandler: requirePermission('admin.users') };
  const rolesPerm = { preHandler: requirePermission('admin.roles') };
  const settingsPerm = { preHandler: requirePermission('admin.settings') };

  // ------------------------------------------------------------ users

  app.get('/api/users/lookup', async (req) => {
    requireAuth(req);
    const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
    const qb = ctx.db('users').whereNot('status', 'disabled').select('id', 'name', 'email').orderBy('name').limit(50);
    whereSearch(qb, q, ['name', 'email']);
    return qb;
  });

  app.get('/api/users', usersPerm, async (req) => {
    const query = parse(zPage.extend({ status: z.enum(['active', 'disabled', 'invited']).optional(), roleId: z.coerce.number().int().optional() }), req.query);
    const qb = ctx.db('users').select('users.*');
    whereSearch(qb, query.q, ['users.name', 'users.email']);
    if (query.status) qb.where('users.status', query.status);
    if (query.roleId) qb.whereIn('users.id', ctx.db('user_roles').select('user_id').where('role_id', query.roleId));
    const sortable: Record<string, string> = { name: 'users.name', email: 'users.email', lastLoginAt: 'users.last_login_at', createdAt: 'users.created_at', status: 'users.status' };
    const page = await paginate<UserRow>(qb, { ...query, order: [{ column: sortable[query.sort ?? 'name'] ?? 'users.name', dir: query.dir }] });
    const ids = page.items.map((u) => u.id);
    const roleRows = ids.length
      ? ((await ctx.db('user_roles').join('roles', 'roles.id', 'user_roles.role_id').whereIn('user_roles.user_id', ids).select('user_roles.user_id', 'roles.id', 'roles.key', 'roles.name')) as Array<{
          user_id: number;
          id: number;
          key: string;
          name: string;
        }>)
      : [];
    return {
      ...page,
      items: page.items.map((u) => ({
        ...toPublicUser(
          u,
          roleRows.filter((r) => r.user_id === u.id).map(({ id, key, name }) => ({ id, key, name })),
        ),
        lockedUntil: u.locked_until && Date.parse(u.locked_until) > Date.now() ? u.locked_until : null,
      })),
    };
  });

  app.get('/api/users/:id', usersPerm, async (req) => userWithRoles(ctx, Number((req.params as { id: string }).id)));

  app.post('/api/users', usersPerm, async (req, reply) => {
    const body = parse(
      z.object({
        email: zEmail,
        name: z.string().trim().min(1).max(200),
        password: z.string().max(256).optional().nullable(),
        roleIds: z.array(z.number().int()).default([]),
        invite: z.boolean().default(false),
        mustChangePassword: z.boolean().default(false),
        locale: z.enum(['de', 'en']).optional(),
      }),
      req.body,
    );
    if (!body.password && !body.invite) throw badRequest('Bitte ein Passwort vergeben oder eine Einladung versenden.', { password: 'Erforderlich' });
    const id = await createUser(ctx, {
      email: body.email,
      name: body.name,
      password: body.invite ? null : body.password,
      roleIds: body.roleIds,
      status: body.invite ? 'invited' : 'active',
      locale: body.locale,
      mustChangePassword: body.mustChangePassword,
    });
    let inviteUrl: string | undefined;
    if (body.invite) inviteUrl = await sendInvite(ctx, req, id);
    await ctx.audit.fromRequest(req, { action: 'user.created', entityType: 'user', entityId: id, summary: `${body.name} <${body.email}>` });
    reply.status(201);
    return { user: await userWithRoles(ctx, id), inviteUrl, mailDelivered: ctx.mail.isConfigured() };
  });

  app.patch('/api/users/:id', usersPerm, async (req) => {
    const auth = requireAuth(req);
    const id = Number((req.params as { id: string }).id);
    const body = parse(
      z.object({
        email: zEmail.optional(),
        name: z.string().trim().min(1).max(200).optional(),
        status: z.enum(['active', 'disabled']).optional(),
        roleIds: z.array(z.number().int()).optional(),
        locale: z.enum(['de', 'en']).optional(),
      }),
      req.body,
    );
    const before = await userWithRoles(ctx, id);
    if (id === auth.user.id && body.status === 'disabled') throw badRequest('Sie können Ihr eigenes Konto nicht deaktivieren.');
    if (body.email && body.email !== before.email) {
      const other = await findUserByEmail(ctx.db, body.email);
      if (other && other.id !== id) throw conflict('Diese E-Mail-Adresse wird bereits verwendet.', { email: 'Bereits vergeben' });
    }
    await ctx.db.transaction(async (trx) => {
      const update: Record<string, unknown> = { updated_at: nowIso() };
      if (body.email) update.email = body.email;
      if (body.name) update.name = body.name;
      if (body.status && before.status !== 'invited') update.status = body.status;
      if (body.locale) update.locale = body.locale;
      await trx('users').where({ id }).update(update);
      if (body.roleIds) await setUserRoles(trx, id, body.roleIds);
    });
    if ((await countAdmins(ctx.db)) === 0) {
      // roll back the dangerous part
      await setUserRoles(ctx.db, id, before.roles.map((r) => r.id));
      await ctx.db('users').where({ id }).update({ status: before.status });
      throw badRequest('Es muss mindestens ein aktiver Administrator vorhanden bleiben.');
    }
    if (body.status === 'disabled') await revokeUserSessions(ctx, id);
    const after = await userWithRoles(ctx, id);
    await ctx.audit.fromRequest(req, {
      action: 'user.updated',
      entityType: 'user',
      entityId: id,
      summary: after.name,
      changes: diffRecords(
        { name: before.name, email: before.email, status: before.status, roles: before.roles.map((r) => r.name) },
        { name: after.name, email: after.email, status: after.status, roles: after.roles.map((r) => r.name) },
      ),
    });
    return after;
  });

  app.post('/api/users/:id/reset-password', usersPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(z.object({ password: z.string().max(256).optional(), mustChange: z.boolean().default(true) }), req.body ?? {});
    const user = await userWithRoles(ctx, id);
    const password = body.password || `${randomToken(9)}A1!`;
    checkPasswordPolicy(ctx, password);
    await ctx.db('users')
      .where({ id })
      .update({ password_hash: await hashPassword(password), must_change_password: body.mustChange, failed_logins: 0, locked_until: null, status: user.status === 'invited' ? 'active' : user.status, updated_at: nowIso() });
    await revokeUserSessions(ctx, id);
    await ctx.audit.fromRequest(req, { action: 'user.password_reset', entityType: 'user', entityId: id, summary: user.name });
    return { password: body.password ? undefined : password };
  });

  app.post('/api/users/:id/invite', usersPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const user = await userWithRoles(ctx, id);
    if (user.status !== 'invited') throw badRequest('Der Benutzer hat die Einladung bereits angenommen.');
    const inviteUrl = await sendInvite(ctx, req, id);
    return { inviteUrl, mailDelivered: ctx.mail.isConfigured() };
  });

  app.post('/api/users/:id/reset-2fa', usersPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const user = await userWithRoles(ctx, id);
    await ctx.db('users').where({ id }).update({ totp_enabled: false, totp_secret: null, recovery_codes: null, updated_at: nowIso() });
    await ctx.audit.fromRequest(req, { action: 'user.2fa_reset', entityType: 'user', entityId: id, summary: user.name });
    return { ok: true };
  });

  app.post('/api/users/:id/unlock', usersPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    await ctx.db('users').where({ id }).update({ failed_logins: 0, locked_until: null });
    await ctx.audit.fromRequest(req, { action: 'user.unlocked', entityType: 'user', entityId: id });
    return { ok: true };
  });

  app.delete('/api/users/:id', usersPerm, async (req) => {
    const auth = requireAuth(req);
    const id = Number((req.params as { id: string }).id);
    if (id === auth.user.id) throw badRequest('Sie können Ihr eigenes Konto nicht löschen.');
    const user = await userWithRoles(ctx, id);
    if ((await countAdmins(ctx.db, id)) === 0) throw badRequest('Der letzte Administrator kann nicht gelöscht werden.');
    await ctx.db('users').where({ id }).delete();
    await ctx.audit.fromRequest(req, { action: 'user.deleted', entityType: 'user', entityId: id, summary: `${user.name} <${user.email}>` });
    return { ok: true };
  });

  // ------------------------------------------------------------ roles

  app.get('/api/roles', async (req) => {
    requireAuth(req);
    const rows = (await ctx.db('roles').orderBy('id')) as Array<{ id: number; key: string; name: string; description: string | null; permissions: string; is_system: number | boolean }>;
    const counts = (await ctx.db('user_roles').select('role_id').count({ count: '*' }).groupBy('role_id')) as Array<{ role_id: number; count: number | string }>;
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description,
      permissions: parseJson<string[]>(r.permissions, []),
      isSystem: toBool(r.is_system),
      userCount: Number(counts.find((c) => c.role_id === r.id)?.count ?? 0),
    }));
  });

  const roleBody = z.object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional().nullable(),
    permissions: z.array(z.string().max(100)).max(500),
  });

  function validPermissions(perms: string[]): string[] {
    const known = new Set(ctx.permissions.map((p) => p.key));
    const modules = new Set(ctx.permissions.map((p) => p.module));
    const out = perms.filter((p) => p === SUPER_PERMISSION || known.has(p) || (p.endsWith('.*') && modules.has(p.slice(0, -2))));
    return [...new Set(out)].sort();
  }

  app.post('/api/roles', rolesPerm, async (req, reply) => {
    const body = parse(roleBody.extend({ key: z.string().trim().regex(/^[a-z0-9_-]{2,64}$/, 'Nur Kleinbuchstaben, Ziffern, - und _').optional() }), req.body);
    const key = body.key ?? `${body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'rolle'}-${randomToken(3).toLowerCase()}`;
    const now = nowIso();
    const id = await insertId(ctx.db, 'roles', {
      key,
      name: body.name,
      description: body.description ?? null,
      permissions: JSON.stringify(validPermissions(body.permissions)),
      is_system: false,
      created_at: now,
      updated_at: now,
    });
    await ctx.audit.fromRequest(req, { action: 'role.created', entityType: 'role', entityId: id, summary: body.name });
    reply.status(201);
    return { id };
  });

  app.patch('/api/roles/:id', rolesPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(patchSchema(roleBody), req.body);
    const role = (await ctx.db('roles').where({ id }).first()) as { key: string; name: string; permissions: string } | undefined;
    if (!role) throw notFound('Rolle nicht gefunden.');
    const update: Record<string, unknown> = { updated_at: nowIso() };
    if (body.name) update.name = body.name;
    if (body.description !== undefined) update.description = body.description;
    if (body.permissions) {
      if (role.key === 'admin') throw badRequest('Die Berechtigungen der Administrator-Rolle können nicht geändert werden.');
      update.permissions = JSON.stringify(validPermissions(body.permissions));
    }
    await ctx.db('roles').where({ id }).update(update);
    if ((await countAdmins(ctx.db)) === 0) {
      await ctx.db('roles').where({ id }).update({ permissions: role.permissions });
      throw badRequest('Es muss mindestens ein aktiver Administrator vorhanden bleiben.');
    }
    await ctx.audit.fromRequest(req, {
      action: 'role.updated',
      entityType: 'role',
      entityId: id,
      summary: body.name ?? role.name,
      changes: body.permissions ? { permissions: [parseJson<string[]>(role.permissions, []), validPermissions(body.permissions)] } : undefined,
    });
    return { ok: true };
  });

  app.delete('/api/roles/:id', rolesPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const role = (await ctx.db('roles').where({ id }).first()) as { name: string; is_system: number | boolean } | undefined;
    if (!role) throw notFound('Rolle nicht gefunden.');
    if (toBool(role.is_system)) throw badRequest('Systemrollen können nicht gelöscht werden.');
    await ctx.db('roles').where({ id }).delete();
    await ctx.audit.fromRequest(req, { action: 'role.deleted', entityType: 'role', entityId: id, summary: role.name });
    return { ok: true };
  });

  app.get('/api/system/permissions', async (req) => {
    requireAuth(req);
    const modules = [{ id: 'admin', name: 'Administration' }, ...ctx.modules.available().map((m) => ({ id: m.id, name: m.name }))];
    return modules.map((m) => ({ module: m.id, name: m.name, permissions: ctx.permissions.filter((p) => p.module === m.id) }));
  });

  // ------------------------------------------------------------ settings

  app.get('/api/settings', settingsPerm, async () => ({ values: ctx.settings.all(), mailConfigured: ctx.mail.isConfigured(), smtpFromEnv: !!ctx.config.smtp }));

  app.put('/api/settings', settingsPerm, async (req) => {
    const body = parse(z.record(z.string(), z.unknown()), req.body);
    if ('modules.enabled' in body) delete body['modules.enabled'];
    const before = ctx.settings.all();
    await ctx.settings.setMany(body);
    const after = ctx.settings.all();
    await ctx.audit.fromRequest(req, { action: 'settings.updated', entityType: 'settings', changes: diffRecords(before, after) });
    return { values: after };
  });

  app.post('/api/settings/mail/test', settingsPerm, async (req) => {
    const auth = requireAuth(req);
    const { to } = parse(z.object({ to: zEmail.optional() }), req.body ?? {});
    const check = await ctx.mail.verify();
    if (!check.ok) return check;
    const res = await ctx.mail.send({
      to: to ?? auth.user.email,
      subject: 'Test-E-Mail',
      text: 'Diese Test-E-Mail bestätigt, dass der E-Mail-Versand funktioniert.',
      html: ctx.mail.renderHtml('Test-E-Mail', ['Diese Test-E-Mail bestätigt, dass der E-Mail-Versand funktioniert.']),
    });
    return { ok: res.delivered, message: res.delivered ? 'Test-E-Mail versendet.' : 'Versand fehlgeschlagen, siehe Server-Log.' };
  });

  app.get('/api/settings/modules', settingsPerm, async () =>
    ctx.modules.all.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      version: m.version,
      icon: m.icon,
      enabled: ctx.modules.isEnabled(m.id),
      available: ctx.modules.available().includes(m),
      locked: !!ctx.config.forcedModules,
    })),
  );

  app.put('/api/settings/modules', settingsPerm, async (req) => {
    if (ctx.config.forcedModules) throw badRequest('Die Module werden über die Umgebungsvariable MODULES festgelegt.');
    const { enabled } = parse(z.object({ enabled: z.array(z.string()) }), req.body);
    const valid = enabled.filter((id) => ctx.modules.get(id));
    const before = ctx.settings.get<string[]>('modules.enabled');
    await ctx.settings.set('modules.enabled', valid);
    await ctx.audit.fromRequest(req, { action: 'settings.modules', entityType: 'settings', changes: { 'modules.enabled': [before, valid] } });
    return { enabled: valid };
  });

  // ------------------------------------------------------------ custom fields

  app.get('/api/custom-fields/entities', async (req) => {
    requireAuth(req);
    return ctx.entities
      .list()
      .filter((e) => e.customFields && ctx.modules.isEnabled(e.module))
      .map((e) => ({ type: e.type, label: e.label, module: e.module }));
  });

  app.get('/api/custom-fields', async (req) => {
    requireAuth(req);
    const { entityType } = parse(z.object({ entityType: z.string().optional() }), req.query);
    const qb = ctx.db('custom_field_definitions').orderBy([{ column: 'entity_type' }, { column: 'sort_order' }, { column: 'id' }]);
    if (entityType) qb.where('entity_type', entityType);
    return ((await qb) as Parameters<typeof mapCustomFieldRow>[0][]).map(mapCustomFieldRow);
  });

  const fieldBody = z.object({
    entityType: z.string().min(1).max(50),
    key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,62}$/, 'Nur Kleinbuchstaben, Ziffern und _, beginnend mit Buchstabe'),
    label: z.string().trim().min(1).max(120),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(100)).max(200).default([]),
    required: z.boolean().default(false),
    showInList: z.boolean().default(false),
    sortOrder: z.number().int().default(0),
    helpText: z.string().trim().max(255).optional().nullable(),
  });

  app.post('/api/custom-fields', settingsPerm, async (req, reply) => {
    const body = parse(fieldBody, req.body);
    const entity = ctx.entities.get(body.entityType);
    if (!entity?.customFields) throw badRequest('Unbekannter Datensatztyp.', { entityType: 'Unbekannt' });
    if (body.type === 'select' && body.options.length === 0) throw badRequest('Auswahlfelder benötigen Optionen.', { options: 'Mindestens eine Option' });
    const now = nowIso();
    const id = await insertId(ctx.db, 'custom_field_definitions', {
      entity_type: body.entityType,
      key: body.key,
      label: body.label,
      type: body.type,
      options: JSON.stringify(body.options),
      required: body.required,
      show_in_list: body.showInList,
      sort_order: body.sortOrder,
      help_text: body.helpText ?? null,
      created_at: now,
      updated_at: now,
    });
    ctx.customFields.invalidate();
    await ctx.audit.fromRequest(req, { action: 'custom_field.created', entityType: 'custom_field', entityId: id, summary: `${entity.label}: ${body.label}` });
    reply.status(201);
    return { id };
  });

  app.patch('/api/custom-fields/:id', settingsPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(patchSchema(fieldBody.omit({ entityType: true, key: true, type: true })), req.body);
    const exists = await ctx.db('custom_field_definitions').where({ id }).first();
    if (!exists) throw notFound();
    const update: Record<string, unknown> = { updated_at: nowIso() };
    if (body.label !== undefined) update.label = body.label;
    if (body.options !== undefined) update.options = JSON.stringify(body.options);
    if (body.required !== undefined) update.required = body.required;
    if (body.showInList !== undefined) update.show_in_list = body.showInList;
    if (body.sortOrder !== undefined) update.sort_order = body.sortOrder;
    if (body.helpText !== undefined) update.help_text = body.helpText;
    await ctx.db('custom_field_definitions').where({ id }).update(update);
    ctx.customFields.invalidate();
    await ctx.audit.fromRequest(req, { action: 'custom_field.updated', entityType: 'custom_field', entityId: id });
    return { ok: true };
  });

  app.delete('/api/custom-fields/:id', settingsPerm, async (req) => {
    const id = Number((req.params as { id: string }).id);
    await ctx.db('custom_field_definitions').where({ id }).delete();
    ctx.customFields.invalidate();
    await ctx.audit.fromRequest(req, { action: 'custom_field.deleted', entityType: 'custom_field', entityId: id });
    return { ok: true };
  });

  // ------------------------------------------------------------ jobs

  app.get('/api/system/jobs', settingsPerm, async () => ctx.jobs.status());

  app.post('/api/system/jobs/:name/run', settingsPerm, async (req) => {
    const { name } = req.params as { name: string };
    if (!ctx.jobs.list().some((j) => j.name === name)) throw notFound('Job nicht gefunden.');
    const res = await ctx.jobs.run(name, ctx);
    await ctx.audit.fromRequest(req, { action: 'system.job_run', summary: name });
    return res;
  });

  // ------------------------------------------------------------ audit log

  app.get('/api/audit', { preHandler: requirePermission('admin.audit') }, async (req) => {
    const query = parse(
      zPage.extend({
        entityType: z.string().max(50).optional(),
        entityId: z.string().max(64).optional(),
        userId: z.coerce.number().int().optional(),
        action: z.string().max(80).optional(),
        from: z.string().max(32).optional(),
        to: z.string().max(32).optional(),
      }),
      req.query,
    );
    const qb = ctx.db('audit_log').select();
    if (query.entityType) qb.where('entity_type', query.entityType);
    if (query.entityId) qb.where('entity_id', query.entityId);
    if (query.userId) qb.where('user_id', query.userId);
    if (query.action) qb.where('action', 'like', `${query.action.replace(/[%_]/g, '')}%`);
    if (query.from) qb.where('created_at', '>=', query.from);
    if (query.to) qb.where('created_at', '<=', `${query.to}￿`);
    whereSearch(qb, query.q, ['summary', 'user_name', 'action']);
    const page = await paginate<Record<string, unknown>>(qb, { ...query, order: [{ column: 'id', dir: 'desc' }] });
    return { ...page, items: page.items.map((r) => ({ ...r, changes: parseJson(r.changes, null) })) };
  });

  app.get('/api/audit/entity/:type/:id', async (req) => {
    const auth = requireAuth(req);
    const { type, id } = req.params as { type: string; id: string };
    const entity = ctx.entities.get(type);
    const allowed = entity ? hasPermission(auth.permissions, entity.view) : false;
    if (!allowed && !hasPermission(auth.permissions, 'admin.audit')) throw forbidden();
    const rows = (await ctx.db('audit_log').where({ entity_type: type, entity_id: id }).orderBy('id', 'desc').limit(200)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, changes: parseJson(r.changes, null) }));
  });
}
