import { hasPermission } from '@lewnet/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../../context';
import { nowIso, parseJson, toBool } from '../../db/index';
import { randomToken, sha256 } from '../../lib/crypto';
import { forbidden, HttpError, unauthorized } from '../../lib/errors';
import { loadAuthInfo } from '../users';
import type { AuthInfo, UserRow } from './types';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthInfo | null;
    /** Session that passed the password step but still needs the second factor. */
    pendingMfa: { sessionId: string; userId: number } | null;
  }
}

const MFA_PENDING_MINUTES = 10;
const TOUCH_INTERVAL_MS = 60_000;

export interface SessionOptions {
  remember?: boolean;
  mfaPending?: boolean;
  ip?: string;
  userAgent?: string;
}

function sessionTtlHours(ctx: AppContext, remember: boolean): number {
  return remember ? ctx.settings.get<number>('security.rememberDays') * 24 : ctx.settings.get<number>('security.sessionHours');
}

export async function createSession(ctx: AppContext, userId: number, opts: SessionOptions): Promise<{ token: string; id: string; ttlHours: number }> {
  const token = randomToken(32);
  const id = sha256(token);
  const ttlHours = sessionTtlHours(ctx, !!opts.remember);
  const now = Date.now();
  const expires = opts.mfaPending ? now + MFA_PENDING_MINUTES * 60_000 : now + ttlHours * 3_600_000;
  await ctx.db('sessions').insert({
    id,
    user_id: userId,
    created_at: new Date(now).toISOString(),
    last_seen_at: new Date(now).toISOString(),
    expires_at: new Date(expires).toISOString(),
    ttl_hours: ttlHours,
    ip: opts.ip?.slice(0, 64) ?? null,
    user_agent: opts.userAgent?.slice(0, 500) ?? null,
    mfa_pending: !!opts.mfaPending,
  });
  return { token, id, ttlHours };
}

export async function completeMfa(ctx: AppContext, sessionId: string): Promise<void> {
  const row = (await ctx.db('sessions').where({ id: sessionId }).first()) as { ttl_hours: number } | undefined;
  if (!row) throw unauthorized();
  await ctx.db('sessions')
    .where({ id: sessionId })
    .update({ mfa_pending: false, last_seen_at: nowIso(), expires_at: new Date(Date.now() + row.ttl_hours * 3_600_000).toISOString() });
}

function isSecure(ctx: AppContext, req: FastifyRequest): boolean {
  if (ctx.config.cookieSecure !== 'auto') return ctx.config.cookieSecure;
  if (ctx.config.baseUrl) return ctx.config.baseUrl.startsWith('https://');
  return req.protocol === 'https';
}

export function setSessionCookie(ctx: AppContext, req: FastifyRequest, reply: FastifyReply, token: string, ttlHours: number, persistent: boolean): void {
  reply.setCookie(ctx.config.sessionCookie, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure(ctx, req),
    ...(persistent ? { maxAge: ttlHours * 3600 } : {}),
  });
}

export function clearSessionCookie(ctx: AppContext, req: FastifyRequest, reply: FastifyReply): void {
  reply.clearCookie(ctx.config.sessionCookie, { path: '/', httpOnly: true, sameSite: 'lax', secure: isSecure(ctx, req) });
}

export async function destroySession(ctx: AppContext, sessionId: string): Promise<void> {
  await ctx.db('sessions').where({ id: sessionId }).delete();
}

export async function revokeUserSessions(ctx: AppContext, userId: number, exceptSessionId?: string): Promise<void> {
  await ctx.db('sessions')
    .where({ user_id: userId })
    .modify((q) => {
      if (exceptSessionId) q.whereNot('id', exceptSessionId);
    })
    .delete();
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PASSWORD_CHANGE_ALLOWED = ['/api/auth/', '/api/profile', '/api/system/info'];

export function requireAuth(req: FastifyRequest): AuthInfo {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function requirePermission(...permissions: string[]) {
  return async (req: FastifyRequest) => {
    const auth = requireAuth(req);
    if (!permissions.some((p) => hasPermission(auth.permissions, p))) throw forbidden();
  };
}

export function can(req: FastifyRequest, permission: string): boolean {
  return !!req.auth && hasPermission(req.auth.permissions, permission);
}

async function authFromToken(ctx: AppContext, raw: string): Promise<AuthInfo | null> {
  const row = (await ctx.db('api_tokens').where({ token_hash: sha256(raw) }).first()) as
    | { id: number; user_id: number; permissions: string | null; expires_at: string | null; last_used_at: string | null }
    | undefined;
  if (!row) return null;
  if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return null;
  const user = (await ctx.db('users').where({ id: row.user_id }).first()) as UserRow | undefined;
  if (!user || user.status !== 'active') return null;
  const info = await loadAuthInfo(ctx.db, user, 'token');
  const scope = parseJson<string[] | null>(row.permissions, null);
  if (scope) info.permissions = info.permissions.filter((p) => hasPermission(scope, p)).concat(scope.filter((p) => hasPermission(info.permissions, p)));
  info.permissions = [...new Set(info.permissions)];
  info.tokenId = row.id;
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > TOUCH_INTERVAL_MS) {
    await ctx.db('api_tokens').where({ id: row.id }).update({ last_used_at: nowIso() });
  }
  return info;
}

/** Registers request authentication (cookie session or Bearer API token) and CSRF protection. */
export function registerAuth(app: FastifyInstance, ctx: AppContext): void {
  app.decorateRequest('auth', null);
  app.decorateRequest('pendingMfa', null);

  app.addHook('onRequest', async (req) => {
    req.auth = null;
    req.pendingMfa = null;
    const url = req.url;
    if (!url.startsWith('/api/')) return;
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;

    // CSRF protection: state changing requests authenticated by cookie need the custom header,
    // which cannot be set cross-site without CORS (which is not enabled).
    if (!bearer && UNSAFE_METHODS.has(req.method) && !url.startsWith('/api/public/')) {
      if (req.headers['x-requested-with'] !== 'LewNet') {
        throw new HttpError(403, 'csrf', 'Ungültige Anfrage (CSRF-Schutz). Bitte laden Sie die Seite neu.');
      }
    }

    if (bearer) {
      const info = await authFromToken(ctx, bearer);
      if (!info) throw new HttpError(401, 'invalid_token', 'Ungültiges oder abgelaufenes API-Token.');
      req.auth = info;
      return;
    }

    const token = req.cookies[ctx.config.sessionCookie];
    if (!token) return;
    const id = sha256(token);
    const session = (await ctx.db('sessions').where({ id }).first()) as
      | { id: string; user_id: number; expires_at: string; last_seen_at: string; ttl_hours: number; mfa_pending: number | boolean }
      | undefined;
    if (!session || Date.parse(session.expires_at) < Date.now()) return;
    const user = (await ctx.db('users').where({ id: session.user_id }).first()) as UserRow | undefined;
    if (!user || user.status !== 'active') return;
    if (toBool(session.mfa_pending)) {
      req.pendingMfa = { sessionId: session.id, userId: user.id };
      return;
    }
    const info = await loadAuthInfo(ctx.db, user, 'session');
    info.sessionId = session.id;
    req.auth = info;
    if (Date.now() - Date.parse(session.last_seen_at) > TOUCH_INTERVAL_MS) {
      await ctx.db('sessions')
        .where({ id: session.id })
        .update({ last_seen_at: nowIso(), expires_at: new Date(Date.now() + session.ttl_hours * 3_600_000).toISOString() });
    }
  });

  app.addHook('preHandler', async (req) => {
    if (!req.auth || !toBool(req.auth.user.must_change_password) || req.auth.via !== 'session') return;
    if (PASSWORD_CHANGE_ALLOWED.some((p) => req.url.startsWith(p))) return;
    throw new HttpError(403, 'password_change_required', 'Bitte ändern Sie zuerst Ihr Passwort.');
  });
}
