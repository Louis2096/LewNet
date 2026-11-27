import type { Knex } from 'knex';
import { z, type ZodType } from 'zod';
import { nowIso, parseJson } from '../db/index';
import { badRequest } from '../lib/errors';

export interface SettingDef<T = unknown> {
  key: string;
  default: T;
  schema: ZodType<T>;
  /** Visible to every (also anonymous) client via /api/system/info. */
  public?: boolean;
  /** Never returned by the API (passwords). */
  secret?: boolean;
}

export const coreSettings: SettingDef[] = [
  { key: 'general.siteName', default: 'LewNet', schema: z.string().trim().min(1).max(80), public: true },
  { key: 'general.companyName', default: '', schema: z.string().trim().max(120), public: true },
  { key: 'general.defaultLocale', default: 'de', schema: z.enum(['de', 'en']), public: true },
  { key: 'general.accentColor', default: '#4f46e5', schema: z.string().regex(/^#[0-9a-fA-F]{6}$/), public: true },
  { key: 'general.loginMessage', default: '', schema: z.string().max(500), public: true },
  { key: 'auth.registration', default: 'disabled', schema: z.enum(['disabled', 'open']), public: true },
  { key: 'auth.defaultRole', default: 'user', schema: z.string().min(1).max(64) },
  { key: 'security.passwordMinLength', default: 10, schema: z.number().int().min(6).max(128), public: true },
  { key: 'security.sessionHours', default: 12, schema: z.number().int().min(1).max(24 * 90) },
  { key: 'security.rememberDays', default: 30, schema: z.number().int().min(1).max(365) },
  { key: 'security.maxFailedLogins', default: 10, schema: z.number().int().min(3).max(100) },
  { key: 'security.lockMinutes', default: 15, schema: z.number().int().min(1).max(1440) },
  { key: 'modules.enabled', default: ['contacts', 'assets', 'licenses', 'spreadsheets'], schema: z.array(z.string()) },
  { key: 'mail.host', default: '', schema: z.string().max(255) },
  { key: 'mail.port', default: 587, schema: z.number().int().min(1).max(65535) },
  { key: 'mail.secure', default: false, schema: z.boolean() },
  { key: 'mail.user', default: '', schema: z.string().max(255) },
  { key: 'mail.password', default: '', schema: z.string().max(255), secret: true },
  { key: 'mail.from', default: '', schema: z.string().max(255) },
];

export class SettingsService {
  private defs = new Map<string, SettingDef>();
  private values = new Map<string, unknown>();
  private internal = new Map<string, unknown>();

  constructor(private readonly db: Knex) {}

  register(def: SettingDef): void {
    this.defs.set(def.key, def);
  }

  definitions(): SettingDef[] {
    return [...this.defs.values()];
  }

  async load(): Promise<void> {
    const rows = (await this.db('settings').select('key', 'value')) as Array<{ key: string; value: string }>;
    this.values.clear();
    this.internal.clear();
    for (const r of rows) {
      const v = parseJson<unknown>(r.value, null);
      if (r.key.startsWith('_internal.')) this.internal.set(r.key, v);
      else this.values.set(r.key, v);
    }
  }

  get<T = unknown>(key: string): T {
    const def = this.defs.get(key);
    if (this.values.has(key)) {
      const v = this.values.get(key);
      if (!def) return v as T;
      const r = def.schema.safeParse(v);
      return (r.success ? r.data : def.default) as T;
    }
    return def?.default as T;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.setMany({ [key]: value });
  }

  async setMany(values: Record<string, unknown>): Promise<void> {
    const parsed: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      const def = this.defs.get(key);
      if (!def) {
        errors[key] = 'Unbekannte Einstellung';
        continue;
      }
      if (def.secret && value === '********') continue; // unchanged placeholder
      const r = def.schema.safeParse(value);
      if (!r.success) errors[key] = r.error.issues[0]?.message ?? 'Ungültiger Wert';
      else parsed[key] = r.data;
    }
    if (Object.keys(errors).length) throw badRequest('Ungültige Einstellungen', errors);
    const now = nowIso();
    await this.db.transaction(async (trx) => {
      for (const [key, value] of Object.entries(parsed)) {
        await trx('settings').insert({ key, value: JSON.stringify(value), updated_at: now }).onConflict('key').merge();
      }
    });
    for (const [key, value] of Object.entries(parsed)) this.values.set(key, value);
  }

  /** All registered settings (secrets masked). */
  all(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const def of this.defs.values()) {
      const v = this.get(def.key);
      out[def.key] = def.secret ? (v ? '********' : '') : v;
    }
    return out;
  }

  publicValues(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const def of this.defs.values()) if (def.public) out[def.key] = this.get(def.key);
    return out;
  }

  getInternal<T>(key: string): T | undefined {
    return this.internal.get(`_internal.${key}`) as T | undefined;
  }

  async setInternal(key: string, value: unknown): Promise<void> {
    const k = `_internal.${key}`;
    await this.db('settings').insert({ key: k, value: JSON.stringify(value), updated_at: nowIso() }).onConflict('key').merge();
    this.internal.set(k, value);
  }
}
