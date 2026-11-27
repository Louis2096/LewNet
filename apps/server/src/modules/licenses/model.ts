import crypto from 'node:crypto';
import type { Knex } from 'knex';
import type { AppContext } from '../../context';
import { todayIso, toBool } from '../../db/index';
import { generateSigningKeys, type SigningKeys } from '../../lib/crypto';
import { centsToAmount, jsonArray, jsonObject } from '../common';

export const LICENSE_TYPES = ['subscription', 'perpetual', 'volume', 'site', 'oem', 'concurrent', 'trial', 'open_source', 'other'] as const;
export const LICENSE_STATUSES = ['active', 'suspended', 'revoked', 'cancelled', 'draft'] as const;
export const EFFECTIVE_STATUSES = ['active', 'expiring', 'expired', 'suspended', 'revoked', 'cancelled', 'draft'] as const;
export const DIRECTIONS = ['inbound', 'outbound'] as const;
export const BILLING_CYCLES = ['once', 'monthly', 'quarterly', 'yearly'] as const;
export const PRODUCT_KINDS = ['external', 'own'] as const;
export const ASSIGNEE_TYPES = ['user', 'contact', 'asset', 'other'] as const;

export const TYPE_LABELS: Record<string, string> = {
  subscription: 'Abonnement',
  perpetual: 'Dauerlizenz',
  volume: 'Volumenlizenz',
  site: 'Standortlizenz',
  oem: 'OEM',
  concurrent: 'Concurrent (gleichzeitig)',
  trial: 'Testlizenz',
  open_source: 'Open Source',
  other: 'Sonstige',
};
export const STATUS_LABELS: Record<string, string> = {
  active: 'Aktiv',
  expiring: 'Läuft bald ab',
  expired: 'Abgelaufen',
  suspended: 'Pausiert',
  revoked: 'Widerrufen',
  cancelled: 'Gekündigt',
  draft: 'Entwurf',
};
export const BILLING_LABELS: Record<string, string> = { once: 'Einmalig', monthly: 'Monatlich', quarterly: 'Quartalsweise', yearly: 'Jährlich' };
export const DIRECTION_LABELS: Record<string, string> = { inbound: 'Eigene Lizenz (erworben)', outbound: 'Kundenlizenz (vergeben)' };

export type LicenseRow = Record<string, unknown> & {
  id: number;
  product_id: number;
  status: string;
  expires_at: string | null;
  license_key: string | null;
};

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonthsIso(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export function effectiveStatus(status: string, expiresAt: string | null, expiringDays: number, today = todayIso()): string {
  if (status !== 'active') return status;
  if (!expiresAt) return 'active';
  const left = daysBetween(today, expiresAt);
  if (left < 0) return 'expired';
  if (left <= expiringDays) return 'expiring';
  return 'active';
}

export function annualCostCents(cents: number | null, cycle: string): number | null {
  if (cents === null || cents === undefined) return null;
  switch (cycle) {
    case 'monthly':
      return cents * 12;
    case 'quarterly':
      return cents * 4;
    case 'yearly':
      return cents;
    default:
      return 0;
  }
}

/** Applies an effective-status filter to a license query. */
export function whereEffectiveStatus(qb: Knex.QueryBuilder, status: string, expiringDays: number): void {
  const today = todayIso();
  const limit = todayIso(expiringDays);
  switch (status) {
    case 'expired':
      qb.where('licenses.status', 'active').whereNotNull('licenses.expires_at').where('licenses.expires_at', '<', today);
      break;
    case 'expiring':
      qb.where('licenses.status', 'active').whereBetween('licenses.expires_at', [today, limit]);
      break;
    case 'active':
      qb.where('licenses.status', 'active').where((w) => w.whereNull('licenses.expires_at').orWhere('licenses.expires_at', '>', limit));
      break;
    case 'valid':
      qb.where('licenses.status', 'active').where((w) => w.whereNull('licenses.expires_at').orWhere('licenses.expires_at', '>=', today));
      break;
    default:
      qb.where('licenses.status', status);
  }
}

export function maskKey(key: string | null | undefined): string | null {
  if (!key) return key ?? null;
  if (key.length <= 8) return key.replace(/[A-Za-z0-9]/g, '•');
  const head = key.slice(0, 4);
  const tail = key.slice(-4);
  return head + key.slice(4, -4).replace(/[A-Za-z0-9]/g, '•') + tail;
}

export function mapLicense(r: LicenseRow, opts: { showKey: boolean; expiringDays: number }) {
  const cents = r.cost_cents === null || r.cost_cents === undefined ? null : Number(r.cost_cents);
  const annual = annualCostCents(cents, String(r.billing_cycle ?? 'once'));
  const today = todayIso();
  const expires = r.expires_at;
  const notice = expires && r.notice_period_days ? addDaysIso(expires, -Number(r.notice_period_days)) : null;
  return {
    id: r.id,
    productId: r.product_id,
    productName: r.product_name ?? null,
    productCode: r.product_code ?? null,
    productCategory: r.product_category ?? null,
    manufacturer: r.product_manufacturer ?? null,
    name: r.name,
    licenseKey: opts.showKey ? r.license_key : maskKey(r.license_key),
    keyMasked: !opts.showKey && !!r.license_key,
    type: r.type,
    direction: r.direction,
    status: r.status,
    effectiveStatus: effectiveStatus(r.status, expires, opts.expiringDays, today),
    seats: r.seats === null || r.seats === undefined ? null : Number(r.seats),
    assignedCount: r.assigned_count !== undefined ? Number(r.assigned_count) : undefined,
    maxActivations: r.max_activations === null || r.max_activations === undefined ? null : Number(r.max_activations),
    activationCount: r.activation_count !== undefined ? Number(r.activation_count) : undefined,
    organizationId: r.organization_id,
    organizationName: r.organization_name ?? null,
    contactId: r.contact_id,
    contactName: r.contact_name ?? null,
    holderName: r.holder_name,
    holderEmail: r.holder_email,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name ?? null,
    purchaseDate: r.purchase_date,
    startDate: r.start_date,
    expiresAt: expires,
    daysUntilExpiry: expires ? daysBetween(today, expires) : null,
    autoRenew: toBool(r.auto_renew),
    noticePeriodDays: r.notice_period_days === null || r.notice_period_days === undefined ? null : Number(r.notice_period_days),
    noticeDeadline: notice,
    billingCycle: r.billing_cycle,
    cost: centsToAmount(cents),
    annualCost: centsToAmount(annual),
    currency: r.currency,
    orderNumber: r.order_number,
    invoiceNumber: r.invoice_number,
    costCenter: r.cost_center,
    features: jsonArray(r.features),
    tags: jsonArray(r.tags),
    notes: r.notes,
    customFields: jsonObject(r.custom_fields),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type License = ReturnType<typeof mapLicense>;

export function mapProduct(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    productCode: r.product_code,
    manufacturer: r.manufacturer,
    vendorId: r.vendor_id,
    vendorName: r.vendor_name ?? null,
    category: r.category,
    version: r.version,
    website: r.website,
    description: r.description,
    keyTemplate: r.key_template,
    defaultType: r.default_type,
    defaultDurationMonths: r.default_duration_months === null || r.default_duration_months === undefined ? null : Number(r.default_duration_months),
    defaultMaxActivations: r.default_max_activations === null || r.default_max_activations === undefined ? null : Number(r.default_max_activations),
    defaultFeatures: jsonArray(r.default_features),
    notes: r.notes,
    customFields: jsonObject(r.custom_fields),
    licenseCount: r.license_count !== undefined ? Number(r.license_count) : undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------- license keys

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '0123456789';

/**
 * Generates a key from a template: X = letter or digit, A = letter, 9 or # = digit,
 * everything else is copied. Example: "LEW-XXXX-XXXX-XXXX".
 */
export function generateKey(template: string): string {
  let out = '';
  for (const ch of template) {
    if (ch === 'X') out += ALNUM[crypto.randomInt(ALNUM.length)];
    else if (ch === 'A') out += LETTERS[crypto.randomInt(LETTERS.length)];
    else if (ch === '9' || ch === '#') out += DIGITS[crypto.randomInt(DIGITS.length)];
    else out += ch;
  }
  return out;
}

export function keyEntropyBits(template: string): number {
  let bits = 0;
  for (const ch of template) {
    if (ch === 'X') bits += Math.log2(ALNUM.length);
    else if (ch === 'A') bits += Math.log2(LETTERS.length);
    else if (ch === '9' || ch === '#') bits += Math.log2(10);
  }
  return Math.round(bits);
}

export async function uniqueKey(db: Knex, template: string, reserved = new Set<string>()): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const key = generateKey(template);
    if (reserved.has(key)) continue;
    const exists = await db('licenses').where({ license_key: key }).first('id');
    if (!exists) return key;
  }
  throw new Error('Konnte keinen eindeutigen Lizenzschlüssel erzeugen. Bitte eine längere Vorlage verwenden.');
}

export function normalizeKey(key: string): string {
  return key.trim().toUpperCase();
}

/** Ed25519 key pair used to sign validation tokens (created on first use, stored in the database). */
export async function signingKeys(ctx: AppContext): Promise<SigningKeys & { kid: string }> {
  let keys = ctx.settings.getInternal<SigningKeys & { kid: string }>('licenses.signingKeys');
  if (!keys) {
    const generated = generateSigningKeys();
    keys = { ...generated, kid: crypto.createHash('sha256').update(generated.publicKeyPem).digest('hex').slice(0, 16) };
    await ctx.settings.setInternal('licenses.signingKeys', keys);
  }
  return keys;
}
