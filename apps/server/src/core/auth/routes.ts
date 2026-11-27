import type { FastifyContextConfig, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { nowIso, parseJson, toBool } from '../../db/index';
import { hashPassword, normalizeRecoveryCode, randomToken, sha256, verifyPassword, verifyTotp } from '../../lib/crypto';
import { badRequest, conflict, forbidden, HttpError, unauthorized } from '../../lib/errors';
import { parse, zEmail } from '../../lib/validation';
import { checkPasswordPolicy, createUser, findUserByEmail, loadAuthInfo, toPublicUser } from '../users';
import {
  clearSessionCookie,
  completeMfa,
  createSession,
  destroySession,
  requireAuth,
  revokeUserSessions,
  setSessionCookie,
} from './session';
import type { UserRow } from './types';

export function appUrl(ctx: AppContext, req: FastifyRequest): string {
  if (ctx.config.baseUrl) return ctx.config.baseUrl;
  const host = req.headers['x-forwarded-host'] && ctx.config.trustProxy ? String(req.headers['x-forwarded-host']) : req.headers.host;
  return `${req.protocol}://${host}`;
}

export async function createOneTimeToken(
  ctx: AppContext,
  type: 'password_reset' | 'invite',
  userId: number,
  hours: number,
  payload?: Record<string, unknown>,
): Promise<string> {
  const token = randomToken(32);
  await ctx.db('one_time_tokens').insert({
    token_hash: sha256(token),
    type,
    user_id: userId,
    payload: payload ? JSON.stringify(payload) : null,
    expires_at: new Date(Date.now() + hours * 3_600_000).toISOString(),
    created_at: nowIso(),
  });
  return token;
}

async function consumeToken(ctx: AppContext, type: string, token: string, consume: boolean): Promise<{ userId: number; payload: Record<string, unknown> }> {
  const row = (await ctx.db('one_time_tokens').where({ token_hash: sha256(token), type }).first()) as
    | { token_hash: string; user_id: number; payload: string | null; expires_at: string; used_at: string | null }
    | undefined;
  if (!row || row.used_at || Date.parse(row.expires_at) < Date.now()) {
    throw new HttpError(400, 'invalid_token', 'Der Link ist ungültig oder abgelaufen.');
  }
  if (consume) await ctx.db('one_time_tokens').where({ token_hash: row.token_hash }).update({ used_at: nowIso() });
  return { userId: row.user_id, payload: parseJson(row.payload, {}) };
}

async function meResponse(ctx: AppContext, user: UserRow) {
  const info = await loadAuthInfo(ctx.db, user, 'session');
  return { user: toPublicUser(user, info.roles), permissions: info.permissions };
}

async function startSession(ctx: AppContext, req: FastifyRequest, reply: import('fastify').FastifyReply, user: UserRow, remember: boolean) {
  const mfa = toBool(user.totp_enabled);
  const s = await createSession(ctx, user.id, { remember, mfaPending: mfa, ip: req.ip, userAgent: req.headers['user-agent'] });
  setSessionCookie(ctx, req, reply, s.token, s.ttlHours, remember);
  return { mfaRequired: mfa };
}

/** Per-route rate limit (requests per minute and IP). */
export function routeLimit(ctx: AppContext, max: number, timeWindow = '1 minute'): FastifyContextConfig {
  return ctx.config.rateLimitEnabled ? { rateLimit: { max, timeWindow } } : {};
}

export async function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const loginLimit = routeLimit(ctx, 10);
  const mailLimit = routeLimit(ctx, 5);

  app.post('/api/auth/login', { config: loginLimit }, async (req, reply) => {
    const body = parse(
      z.object({ email: z.string().trim().min(1).max(255), password: z.string().min(1).max(256), remember: z.boolean().optional() }),
      req.body,
    );
    const user = await findUserByEmail(ctx.db, body.email);
    const invalid = () => unauthorized('E-Mail-Adresse oder Passwort ist falsch.');
    if (!user || user.status !== 'active') {
      await verifyPassword(body.password, null);
      await ctx.audit.log({ action: 'auth.login_failed', summary: `Fehlgeschlagene Anmeldung für ${body.email}`, ip: req.ip });
      throw invalid();
    }
    if (user.locked_until && Date.parse(user.locked_until) > Date.now()) {
      const minutes = Math.ceil((Date.parse(user.locked_until) - Date.now()) / 60_000);
      throw new HttpError(423, 'locked', `Das Konto ist wegen zu vieler Fehlversuche gesperrt. Bitte in ${minutes} Minute(n) erneut versuchen.`);
    }
    const ok = await verifyPassword(body.password, user.password_hash);
    if (!ok) {
      const failed = user.failed_logins + 1;
      const max = ctx.settings.get<number>('security.maxFailedLogins');
      const lock = failed >= max;
      await ctx.db('users')
        .where({ id: user.id })
        .update({
          failed_logins: lock ? 0 : failed,
          locked_until: lock ? new Date(Date.now() + ctx.settings.get<number>('security.lockMinutes') * 60_000).toISOString() : null,
        });
      await ctx.audit.log({ action: 'auth.login_failed', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip, summary: lock ? 'Konto gesperrt' : undefined });
      throw invalid();
    }
    await ctx.db('users').where({ id: user.id }).update({ failed_logins: 0, locked_until: null });
    const { mfaRequired } = await startSession(ctx, req, reply, user, !!body.remember);
    if (mfaRequired) return { mfaRequired: true };
    await ctx.db('users').where({ id: user.id }).update({ last_login_at: nowIso() });
    await ctx.audit.log({ action: 'auth.login', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip });
    return { mfaRequired: false, ...(await meResponse(ctx, user)) };
  });

  app.post('/api/auth/mfa', { config: loginLimit }, async (req) => {
    const pending = req.pendingMfa;
    if (!pending) throw unauthorized('Die Anmeldung ist abgelaufen. Bitte erneut anmelden.');
    const { code } = parse(z.object({ code: z.string().trim().min(6).max(20) }), req.body);
    const user = (await ctx.db('users').where({ id: pending.userId }).first()) as UserRow;
    let ok = !!user.totp_secret && verifyTotp(user.totp_secret, code);
    if (!ok) {
      const codes = parseJson<string[]>(user.recovery_codes, []);
      const hash = sha256(normalizeRecoveryCode(code));
      if (codes.includes(hash)) {
        ok = true;
        await ctx.db('users').where({ id: user.id }).update({ recovery_codes: JSON.stringify(codes.filter((c) => c !== hash)) });
        await ctx.audit.log({ action: 'auth.recovery_code_used', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip });
      }
    }
    if (!ok) {
      await ctx.audit.log({ action: 'auth.mfa_failed', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip });
      throw badRequest('Der Code ist ungültig.', { code: 'Ungültiger Code' });
    }
    await completeMfa(ctx, pending.sessionId);
    await ctx.db('users').where({ id: user.id }).update({ last_login_at: nowIso() });
    await ctx.audit.log({ action: 'auth.login', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip, summary: 'mit 2FA' });
    return meResponse(ctx, user);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.auth?.sessionId ?? req.pendingMfa?.sessionId;
    if (sid) await destroySession(ctx, sid);
    if (req.auth) await ctx.audit.fromRequest(req, { action: 'auth.logout', entityType: 'user', entityId: req.auth.user.id });
    clearSessionCookie(ctx, req, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const auth = requireAuth(req);
    return { user: toPublicUser(auth.user, auth.roles), permissions: auth.permissions };
  });

  // Like /me, but anonymous visitors get 200 with user null (used by the web app on startup).
  app.get('/api/auth/session', async (req) => {
    if (!req.auth) return { user: null, permissions: [] };
    return { user: toPublicUser(req.auth.user, req.auth.roles), permissions: req.auth.permissions };
  });

  app.post('/api/auth/register', { config: loginLimit }, async (req, reply) => {
    if (ctx.settings.get<string>('auth.registration') !== 'open') throw forbidden('Die Registrierung ist deaktiviert.');
    const body = parse(z.object({ name: z.string().trim().min(1).max(200), email: zEmail, password: z.string().min(1).max(256) }), req.body);
    const id = await createUser(ctx, { ...body, roleKeys: [ctx.settings.get<string>('auth.defaultRole')] });
    const user = (await ctx.db('users').where({ id }).first()) as UserRow;
    await ctx.audit.log({ action: 'user.registered', entityType: 'user', entityId: id, userId: id, userName: user.name, ip: req.ip });
    await startSession(ctx, req, reply, user, false);
    reply.status(201);
    return meResponse(ctx, user);
  });

  app.post('/api/auth/forgot', { config: mailLimit }, async (req) => {
    const { email } = parse(z.object({ email: z.string().trim().max(255) }), req.body);
    const user = await findUserByEmail(ctx.db, email);
    if (user && user.status === 'active') {
      const token = await createOneTimeToken(ctx, 'password_reset', user.id, 2);
      const url = `${appUrl(ctx, req)}/reset-password?token=${encodeURIComponent(token)}`;
      const site = ctx.settings.get<string>('general.siteName');
      await ctx.mail.send({
        to: user.email,
        subject: `${site}: Passwort zurücksetzen`,
        text: `Hallo ${user.name},\n\nüber folgenden Link können Sie ein neues Passwort festlegen (gültig für 2 Stunden):\n${url}\n\nFalls Sie dies nicht angefordert haben, ignorieren Sie diese E-Mail.`,
        html: ctx.mail.renderHtml('Passwort zurücksetzen', [`Hallo ${user.name},`, 'über den folgenden Button können Sie ein neues Passwort festlegen. Der Link ist 2 Stunden gültig.', 'Falls Sie dies nicht angefordert haben, ignorieren Sie diese E-Mail.'], { label: 'Neues Passwort festlegen', url }),
      });
      await ctx.audit.log({ action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id, userId: user.id, userName: user.name, ip: req.ip });
    }
    return { ok: true };
  });

  app.post('/api/auth/reset', { config: loginLimit }, async (req) => {
    const body = parse(z.object({ token: z.string().min(10).max(200), password: z.string().min(1).max(256) }), req.body);
    checkPasswordPolicy(ctx, body.password);
    const { userId } = await consumeToken(ctx, 'password_reset', body.token, true);
    await ctx.db('users')
      .where({ id: userId })
      .update({ password_hash: await hashPassword(body.password), failed_logins: 0, locked_until: null, must_change_password: false, updated_at: nowIso() });
    await revokeUserSessions(ctx, userId);
    await ctx.audit.log({ action: 'auth.password_reset', entityType: 'user', entityId: userId, userId, ip: req.ip });
    return { ok: true };
  });

  app.get('/api/auth/invite/:token', async (req) => {
    const { token } = req.params as { token: string };
    const { userId } = await consumeToken(ctx, 'invite', token, false);
    const user = (await ctx.db('users').where({ id: userId }).first()) as UserRow | undefined;
    if (!user || user.status !== 'invited') throw new HttpError(400, 'invalid_token', 'Die Einladung ist ungültig oder wurde bereits angenommen.');
    return { email: user.email, name: user.name };
  });

  app.post('/api/auth/invite/accept', { config: loginLimit }, async (req, reply) => {
    const body = parse(z.object({ token: z.string().min(10).max(200), name: z.string().trim().min(1).max(200), password: z.string().min(1).max(256) }), req.body);
    checkPasswordPolicy(ctx, body.password);
    const { userId } = await consumeToken(ctx, 'invite', body.token, false);
    const user = (await ctx.db('users').where({ id: userId }).first()) as UserRow | undefined;
    if (!user || user.status !== 'invited') throw new HttpError(400, 'invalid_token', 'Die Einladung ist ungültig oder wurde bereits angenommen.');
    await consumeToken(ctx, 'invite', body.token, true);
    await ctx.db('users')
      .where({ id: userId })
      .update({ name: body.name, password_hash: await hashPassword(body.password), status: 'active', updated_at: nowIso() });
    const fresh = (await ctx.db('users').where({ id: userId }).first()) as UserRow;
    await ctx.audit.log({ action: 'user.invite_accepted', entityType: 'user', entityId: userId, userId, userName: fresh.name, ip: req.ip });
    await startSession(ctx, req, reply, fresh, false);
    return meResponse(ctx, fresh);
  });

  // ------------------------------------------------------------ first start setup

  app.get('/api/setup', async () => {
    const row = (await ctx.db('users').count({ count: '*' }).first()) as { count: number | string };
    return { needsSetup: Number(row.count) === 0 };
  });

  app.post('/api/setup', { config: loginLimit }, async (req, reply) => {
    const body = parse(
      z.object({
        siteName: z.string().trim().min(1).max(80).optional(),
        companyName: z.string().trim().max(120).optional(),
        name: z.string().trim().min(1).max(200),
        email: zEmail,
        password: z.string().min(1).max(256),
      }),
      req.body,
    );
    const row = (await ctx.db('users').count({ count: '*' }).first()) as { count: number | string };
    if (Number(row.count) > 0) throw conflict('Die Einrichtung wurde bereits abgeschlossen.');
    const id = await createUser(ctx, { email: body.email, name: body.name, password: body.password, roleKeys: ['admin'] });
    const settings: Record<string, unknown> = {};
    if (body.siteName) settings['general.siteName'] = body.siteName;
    if (body.companyName) settings['general.companyName'] = body.companyName;
    if (Object.keys(settings).length) await ctx.settings.setMany(settings);
    const user = (await ctx.db('users').where({ id }).first()) as UserRow;
    await ctx.audit.log({ action: 'system.setup', entityType: 'user', entityId: id, userId: id, userName: user.name, ip: req.ip, summary: 'Ersteinrichtung abgeschlossen' });
    await startSession(ctx, req, reply, user, false);
    reply.status(201);
    return meResponse(ctx, user);
  });
}
