/**
 * Public license validation API for your own software products.
 *
 *   POST /api/public/licenses/activate    { key, machineId, productCode?, hostname?, appVersion? }
 *   POST /api/public/licenses/validate    { key, machineId?, productCode? }
 *   POST /api/public/licenses/deactivate  { key, machineId }
 *   GET  /api/public/licenses/public-key
 *
 * Successful responses contain a JWT signed with Ed25519 (alg "EdDSA") that the
 * client can verify offline with the public key.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { routeLimit } from '../../core/auth/routes';
import { nowIso, todayIso } from '../../db/index';
import { publicKeyJwk, signJwt } from '../../lib/crypto';
import { parse } from '../../lib/validation';
import { jsonArray } from '../common';
import { daysBetween, effectiveStatus, normalizeKey, signingKeys, type LicenseRow } from './model';

const body = z.object({
  key: z.string().trim().min(4).max(500),
  machineId: z.string().trim().min(1).max(200).optional(),
  productCode: z.string().trim().max(100).optional(),
  hostname: z.string().trim().max(200).optional(),
  appVersion: z.string().trim().max(50).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

type Result = { valid: false; status: string; message: string } | { valid: true; status: string; message: string; license: Record<string, unknown>; token: string; tokenExpiresAt: string };

const MESSAGES: Record<string, string> = {
  not_found: 'Lizenz nicht gefunden.',
  product_mismatch: 'Die Lizenz gehört zu einem anderen Produkt.',
  expired: 'Die Lizenz ist abgelaufen.',
  suspended: 'Die Lizenz ist pausiert.',
  revoked: 'Die Lizenz wurde widerrufen.',
  cancelled: 'Die Lizenz wurde gekündigt.',
  draft: 'Die Lizenz ist noch nicht freigegeben.',
  activation_limit: 'Die maximale Anzahl an Aktivierungen ist erreicht.',
  not_activated: 'Die Lizenz ist auf diesem Gerät nicht aktiviert.',
  machine_required: 'Für diese Lizenz ist eine Geräte-ID erforderlich.',
  disabled: 'Die Lizenzprüfung ist deaktiviert.',
};

function fail(status: string): Result {
  return { valid: false, status, message: MESSAGES[status] ?? status };
}

export function registerPublicLicenseApi(app: FastifyInstance, ctx: AppContext): void {
  const db = ctx.db;
  const limit = { config: routeLimit(ctx, 60) };

  async function load(key: string, productCode?: string) {
    const row = (await db('licenses')
      .join('license_products', 'license_products.id', 'licenses.product_id')
      .leftJoin('organizations', 'organizations.id', 'licenses.organization_id')
      .where('licenses.direction', 'outbound')
      .whereRaw('UPPER(licenses.license_key) = ?', [normalizeKey(key)])
      .select('licenses.*', 'license_products.name as product_name', 'license_products.product_code as product_code', 'organizations.name as organization_name')
      .first()) as (LicenseRow & { product_name: string; product_code: string | null; organization_name: string | null }) | undefined;
    if (!row) return { error: 'not_found' as const };
    if (productCode && (row.product_code ?? '').toLowerCase() !== productCode.toLowerCase()) return { error: 'product_mismatch' as const };
    const status = effectiveStatus(row.status, row.expires_at, 0);
    if (status !== 'active' && status !== 'expiring') return { error: status };
    return { row };
  }

  async function activationCount(licenseId: number): Promise<number> {
    const r = (await db('license_activations').where({ license_id: licenseId }).whereNull('deactivated_at').count({ c: '*' }).first()) as { c: number | string };
    return Number(r.c);
  }

  async function success(row: LicenseRow & { product_name: string; product_code: string | null; organization_name: string | null }, machineId?: string): Promise<Result> {
    const keys = await signingKeys(ctx);
    const now = Math.floor(Date.now() / 1000);
    const validityDays = ctx.settings.get<number>('licenses.tokenValidityDays');
    let exp = now + validityDays * 86_400;
    if (row.expires_at) exp = Math.min(exp, Math.floor(Date.parse(`${row.expires_at}T23:59:59Z`) / 1000));
    const features = jsonArray(row.features);
    const license = {
      id: row.id,
      product: row.product_name,
      productCode: row.product_code,
      type: row.type,
      holder: row.holder_name ?? row.organization_name ?? null,
      features,
      seats: row.seats ?? null,
      maxActivations: row.max_activations ?? null,
      activations: await activationCount(row.id),
      expiresAt: row.expires_at,
      daysLeft: row.expires_at ? daysBetween(todayIso(), row.expires_at) : null,
    };
    const token = signJwt(
      {
        iss: ctx.config.baseUrl ?? 'lewnet',
        sub: String(row.id),
        lic: row.license_key,
        prd: row.product_code,
        typ: row.type,
        hld: license.holder,
        ftr: features,
        ...(machineId ? { mid: machineId } : {}),
        lex: row.expires_at,
        iat: now,
        exp,
      },
      keys.privateKeyPem,
      keys.kid,
    );
    return { valid: true, status: 'active', message: 'Lizenz gültig.', license, token, tokenExpiresAt: new Date(exp * 1000).toISOString() };
  }

  function send(reply: FastifyReply, r: Result) {
    reply.status(r.valid ? 200 : r.status === 'not_found' ? 404 : 403);
    return r;
  }

  const enabled = () => ctx.settings.get<boolean>('licenses.publicApi');

  app.get('/public-key', async () => {
    const keys = await signingKeys(ctx);
    return { algorithm: 'Ed25519', alg: 'EdDSA', kid: keys.kid, publicKeyPem: keys.publicKeyPem, jwk: { ...publicKeyJwk(keys.publicKeyPem), kid: keys.kid, alg: 'EdDSA', use: 'sig' } };
  });

  app.post('/activate', limit, async (req, reply) => {
    if (!enabled()) return send(reply, fail('disabled'));
    const b = parse(body, req.body);
    const res = await load(b.key, b.productCode);
    if ('error' in res) return send(reply, fail(res.error!));
    const { row } = res;
    if (!b.machineId) return send(reply, fail('machine_required'));
    const existing = (await db('license_activations').where({ license_id: row.id, machine_id: b.machineId }).first()) as
      | { id: number; deactivated_at: string | null }
      | undefined;
    const now = nowIso();
    const details = { hostname: b.hostname ?? null, ip: req.ip, app_version: b.appVersion ?? null, meta: b.meta ? JSON.stringify(b.meta).slice(0, 4000) : null, last_seen_at: now };
    if (existing && !existing.deactivated_at) {
      await db('license_activations').where({ id: existing.id }).update(details);
    } else {
      const max = row.max_activations === null || row.max_activations === undefined ? null : Number(row.max_activations);
      if (max !== null && (await activationCount(row.id)) >= max) return send(reply, fail('activation_limit'));
      if (existing) await db('license_activations').where({ id: existing.id }).update({ ...details, activated_at: now, deactivated_at: null });
      else await db('license_activations').insert({ license_id: row.id, machine_id: b.machineId, activated_at: now, ...details });
      await ctx.audit.log({ action: 'license.activated', entityType: 'license', entityId: row.id, summary: `Aktiviert auf ${b.hostname ?? b.machineId}`, ip: req.ip });
    }
    return send(reply, await success(row, b.machineId));
  });

  app.post('/validate', limit, async (req, reply) => {
    if (!enabled()) return send(reply, fail('disabled'));
    const b = parse(body, req.body);
    const res = await load(b.key, b.productCode);
    if ('error' in res) return send(reply, fail(res.error!));
    const { row } = res;
    const bound = row.max_activations !== null && row.max_activations !== undefined;
    if (b.machineId) {
      const act = (await db('license_activations').where({ license_id: row.id, machine_id: b.machineId }).whereNull('deactivated_at').first()) as { id: number } | undefined;
      if (!act && bound) return send(reply, fail('not_activated'));
      if (act) await db('license_activations').where({ id: act.id }).update({ last_seen_at: nowIso(), ip: req.ip, app_version: b.appVersion ?? null });
    } else if (bound) {
      return send(reply, fail('machine_required'));
    }
    return send(reply, await success(row, b.machineId));
  });

  app.post('/deactivate', limit, async (req, reply) => {
    if (!enabled()) return send(reply, fail('disabled'));
    const b = parse(body, req.body);
    if (!b.machineId) return send(reply, fail('machine_required'));
    const row = (await db('licenses').where('direction', 'outbound').whereRaw('UPPER(license_key) = ?', [normalizeKey(b.key)]).first('id')) as { id: number } | undefined;
    if (!row) return send(reply, fail('not_found'));
    const n = await db('license_activations').where({ license_id: row.id, machine_id: b.machineId }).whereNull('deactivated_at').update({ deactivated_at: nowIso() });
    if (n) await ctx.audit.log({ action: 'license.deactivated', entityType: 'license', entityId: row.id, summary: `Deaktiviert: ${b.machineId}`, ip: req.ip });
    reply.status(n ? 200 : 404);
    return n ? { ok: true, message: 'Aktivierung aufgehoben.' } : fail('not_activated');
  });
}
