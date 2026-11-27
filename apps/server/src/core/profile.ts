import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { AppContext } from '../context';
import { insertId, nowIso, parseJson, toBool } from '../db/index';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  normalizeRecoveryCode,
  randomToken,
  sha256,
  totpUri,
  verifyPassword,
  verifyTotp,
} from '../lib/crypto';
import { badRequest, notFound } from '../lib/errors';
import { parse } from '../lib/validation';
import { requireAuth, revokeUserSessions } from './auth/session';
import type { UserRow } from './auth/types';
import { checkPasswordPolicy, findUserByEmail, toPublicUser } from './users';

export async function registerProfileRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/profile', async (req) => {
    const auth = requireAuth(req);
    return { user: toPublicUser(auth.user, auth.roles), permissions: auth.permissions };
  });

  app.patch('/api/profile', async (req) => {
    const auth = requireAuth(req);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        email: z.string().trim().toLowerCase().pipe(z.email()).optional(),
        locale: z.enum(['de', 'en']).optional(),
        theme: z.enum(['system', 'light', 'dark']).optional(),
        preferences: z.record(z.string(), z.unknown()).optional(),
        currentPassword: z.string().optional(),
      }),
      req.body,
    );
    const update: Record<string, unknown> = { updated_at: nowIso() };
    if (body.name) update.name = body.name;
    if (body.locale) update.locale = body.locale;
    if (body.theme) update.theme = body.theme;
    if (body.preferences) {
      const prefs = { ...parseJson<Record<string, unknown>>(auth.user.preferences, {}), ...body.preferences };
      if (JSON.stringify(prefs).length > 20_000) throw badRequest('Einstellungen zu groß');
      update.preferences = JSON.stringify(prefs);
    }
    if (body.email && body.email !== auth.user.email) {
      if (!body.currentPassword || !(await verifyPassword(body.currentPassword, auth.user.password_hash))) {
        throw badRequest('Zum Ändern der E-Mail-Adresse ist das aktuelle Passwort erforderlich.', { currentPassword: 'Passwort falsch' });
      }
      const other = await findUserByEmail(ctx.db, body.email);
      if (other && other.id !== auth.user.id) throw badRequest('Diese E-Mail-Adresse wird bereits verwendet.', { email: 'Bereits vergeben' });
      update.email = body.email;
    }
    await ctx.db('users').where({ id: auth.user.id }).update(update);
    await ctx.audit.fromRequest(req, { action: 'profile.updated', entityType: 'user', entityId: auth.user.id });
    const user = (await ctx.db('users').where({ id: auth.user.id }).first()) as UserRow;
    return { user: toPublicUser(user, auth.roles), permissions: auth.permissions };
  });

  app.post('/api/profile/password', async (req) => {
    const auth = requireAuth(req);
    const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(256) }), req.body);
    if (!(await verifyPassword(body.currentPassword, auth.user.password_hash))) {
      throw badRequest('Das aktuelle Passwort ist falsch.', { currentPassword: 'Falsches Passwort' });
    }
    checkPasswordPolicy(ctx, body.newPassword);
    if (body.newPassword === body.currentPassword) throw badRequest('Das neue Passwort muss sich vom alten unterscheiden.', { newPassword: 'Unverändert' });
    await ctx.db('users')
      .where({ id: auth.user.id })
      .update({ password_hash: await hashPassword(body.newPassword), must_change_password: false, updated_at: nowIso() });
    await revokeUserSessions(ctx, auth.user.id, auth.sessionId);
    await ctx.audit.fromRequest(req, { action: 'profile.password_changed', entityType: 'user', entityId: auth.user.id });
    return { ok: true };
  });

  // ------------------------------------------------------------ two-factor authentication

  app.post('/api/profile/2fa/setup', async (req) => {
    const auth = requireAuth(req);
    if (toBool(auth.user.totp_enabled)) throw badRequest('Die Zwei-Faktor-Authentifizierung ist bereits aktiv.');
    const secret = generateTotpSecret();
    await ctx.db('users').where({ id: auth.user.id }).update({ totp_secret: secret });
    const uri = totpUri(secret, auth.user.email, ctx.settings.get<string>('general.siteName'));
    const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220 });
    return { secret, otpauthUrl: uri, qrDataUrl: qr };
  });

  app.post('/api/profile/2fa/enable', async (req) => {
    const auth = requireAuth(req);
    const { code } = parse(z.object({ code: z.string().trim().min(6).max(10) }), req.body);
    const user = (await ctx.db('users').where({ id: auth.user.id }).first()) as UserRow;
    if (!user.totp_secret) throw badRequest('Bitte starten Sie die Einrichtung erneut.');
    if (!verifyTotp(user.totp_secret, code)) throw badRequest('Der Code ist ungültig. Prüfen Sie die Uhrzeit Ihres Geräts.', { code: 'Ungültiger Code' });
    const codes = generateRecoveryCodes();
    await ctx.db('users')
      .where({ id: user.id })
      .update({ totp_enabled: true, recovery_codes: JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))), updated_at: nowIso() });
    await ctx.audit.fromRequest(req, { action: 'profile.2fa_enabled', entityType: 'user', entityId: user.id });
    return { recoveryCodes: codes };
  });

  app.post('/api/profile/2fa/disable', async (req) => {
    const auth = requireAuth(req);
    const { password } = parse(z.object({ password: z.string().min(1) }), req.body);
    if (!(await verifyPassword(password, auth.user.password_hash))) throw badRequest('Das Passwort ist falsch.', { password: 'Falsches Passwort' });
    await ctx.db('users').where({ id: auth.user.id }).update({ totp_enabled: false, totp_secret: null, recovery_codes: null, updated_at: nowIso() });
    await ctx.audit.fromRequest(req, { action: 'profile.2fa_disabled', entityType: 'user', entityId: auth.user.id });
    return { ok: true };
  });

  app.post('/api/profile/2fa/recovery-codes', async (req) => {
    const auth = requireAuth(req);
    const { password } = parse(z.object({ password: z.string().min(1) }), req.body);
    if (!toBool(auth.user.totp_enabled)) throw badRequest('Die Zwei-Faktor-Authentifizierung ist nicht aktiv.');
    if (!(await verifyPassword(password, auth.user.password_hash))) throw badRequest('Das Passwort ist falsch.', { password: 'Falsches Passwort' });
    const codes = generateRecoveryCodes();
    await ctx.db('users')
      .where({ id: auth.user.id })
      .update({ recovery_codes: JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))) });
    await ctx.audit.fromRequest(req, { action: 'profile.recovery_codes_regenerated', entityType: 'user', entityId: auth.user.id });
    return { recoveryCodes: codes };
  });

  // ------------------------------------------------------------ sessions

  app.get('/api/profile/sessions', async (req) => {
    const auth = requireAuth(req);
    const rows = (await ctx.db('sessions')
      .where({ user_id: auth.user.id })
      .where('expires_at', '>', nowIso())
      .orderBy('last_seen_at', 'desc')) as Array<{ id: string; created_at: string; last_seen_at: string; ip: string | null; user_agent: string | null; mfa_pending: number | boolean }>;
    return rows
      .filter((r) => !toBool(r.mfa_pending))
      .map((r) => ({ id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, ip: r.ip, userAgent: r.user_agent, current: r.id === auth.sessionId }));
  });

  app.delete('/api/profile/sessions/:id', async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    await ctx.db('sessions').where({ id, user_id: auth.user.id }).delete();
    return { ok: true };
  });

  app.delete('/api/profile/sessions', async (req) => {
    const auth = requireAuth(req);
    await revokeUserSessions(ctx, auth.user.id, auth.sessionId);
    await ctx.audit.fromRequest(req, { action: 'profile.sessions_revoked', entityType: 'user', entityId: auth.user.id });
    return { ok: true };
  });

  // ------------------------------------------------------------ API tokens

  app.get('/api/profile/tokens', async (req) => {
    const auth = requireAuth(req);
    const rows = (await ctx.db('api_tokens').where({ user_id: auth.user.id }).orderBy('created_at', 'desc')) as Array<{
      id: number;
      name: string;
      prefix: string;
      permissions: string | null;
      last_used_at: string | null;
      expires_at: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      permissions: parseJson<string[] | null>(r.permissions, null),
      lastUsedAt: r.last_used_at,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  });

  app.post('/api/profile/tokens', async (req, reply) => {
    const auth = requireAuth(req);
    if (auth.via === 'token') throw badRequest('API-Tokens können nicht mit einem API-Token erstellt werden.');
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
        permissions: z.array(z.string().max(100)).max(100).nullable().optional(),
      }),
      req.body,
    );
    const scope = body.permissions?.length ? body.permissions.filter((p) => hasPermission(auth.permissions, p)) : null;
    const token = `lnt_${randomToken(30)}`;
    const id = await insertId(ctx.db, 'api_tokens', {
      user_id: auth.user.id,
      name: body.name,
      token_hash: sha256(token),
      prefix: token.slice(0, 12),
      permissions: scope ? JSON.stringify(scope) : null,
      expires_at: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString() : null,
      created_at: nowIso(),
    });
    await ctx.audit.fromRequest(req, { action: 'profile.token_created', entityType: 'api_token', entityId: id, summary: body.name });
    reply.status(201);
    return { id, token, name: body.name };
  });

  app.delete('/api/profile/tokens/:id', async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const n = await ctx.db('api_tokens').where({ id: Number(id), user_id: auth.user.id }).delete();
    if (!n) throw notFound();
    await ctx.audit.fromRequest(req, { action: 'profile.token_deleted', entityType: 'api_token', entityId: id });
    return { ok: true };
  });
}
