import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on', 'ja'].includes(v.trim().toLowerCase())));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  BASE_URL: optionalString,
  DATA_DIR: z.string().default('./data'),
  DATABASE_CLIENT: z.enum(['sqlite', 'pg', 'postgres', 'postgresql', 'mysql', 'mysql2', 'mariadb']).default('sqlite'),
  DATABASE_URL: optionalString,
  DATABASE_SSL: bool.default(false),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  TRUST_PROXY: bool.default(false),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  SESSION_COOKIE: z.string().default('lewnet_session'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: bool.default(false),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(2048).default(25),
  WEB_DIST_DIR: optionalString,
  MODULES: optionalString,
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  MAIL_FROM: optionalString,
  ADMIN_EMAIL: optionalString,
  ADMIN_PASSWORD: optionalString,
  ADMIN_NAME: optionalString,
  JOBS_ENABLED: bool.default(true),
  RATE_LIMIT_ENABLED: bool.default(true),
});

export type DatabaseClient = 'sqlite' | 'pg' | 'mysql';

export interface Config {
  env: 'development' | 'production' | 'test';
  host: string;
  port: number;
  baseUrl?: string;
  dataDir: string;
  database: {
    client: DatabaseClient;
    /** file path for sqlite (":memory:" allowed), connection string otherwise */
    url: string;
    ssl: boolean;
    poolMax: number;
  };
  trustProxy: boolean;
  cookieSecure: 'auto' | boolean;
  sessionCookie: string;
  logLevel: string;
  logPretty: boolean;
  maxUploadBytes: number;
  webDistDir?: string;
  /** If set, only these modules are available (overrides the admin setting). */
  forcedModules?: string[];
  smtp?: { host: string; port: number; secure: boolean; user?: string; password?: string };
  mailFrom?: string;
  bootstrapAdmin?: { email: string; password: string; name: string };
  jobsEnabled: boolean;
  rateLimitEnabled: boolean;
}

function findWebDist(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../web/dist'), // apps/server/dist -> apps/web/dist
    path.resolve(here, '../../../apps/web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
    path.resolve(process.cwd(), 'web'),
  ];
  return candidates.find((p) => existsSync(path.join(p, 'index.html')));
}

export function loadConfig(env: Record<string, string | undefined> = process.env, overrides: Partial<Config> = {}): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Ungültige Konfiguration:\n${msg}`);
  }
  const e = parsed.data;
  const client: DatabaseClient = e.DATABASE_CLIENT === 'sqlite' ? 'sqlite' : e.DATABASE_CLIENT.startsWith('p') ? 'pg' : 'mysql';
  const dataDir = path.resolve(e.DATA_DIR);
  let url = e.DATABASE_URL;
  if (client === 'sqlite') url = url ?? path.join(dataDir, 'lewnet.sqlite');
  if (!url) throw new Error('DATABASE_URL muss für PostgreSQL/MySQL gesetzt sein');
  const config: Config = {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    baseUrl: e.BASE_URL?.replace(/\/+$/, ''),
    dataDir,
    database: { client, url, ssl: e.DATABASE_SSL, poolMax: e.DATABASE_POOL_MAX },
    trustProxy: e.TRUST_PROXY,
    cookieSecure: e.COOKIE_SECURE === 'auto' ? 'auto' : e.COOKIE_SECURE === 'true',
    sessionCookie: e.SESSION_COOKIE,
    logLevel: e.LOG_LEVEL,
    logPretty: e.LOG_PRETTY,
    maxUploadBytes: Math.round(e.MAX_UPLOAD_MB * 1024 * 1024),
    webDistDir: e.WEB_DIST_DIR ? path.resolve(e.WEB_DIST_DIR) : findWebDist(),
    forcedModules: e.MODULES ? e.MODULES.split(',').map((m) => m.trim()).filter(Boolean) : undefined,
    smtp: e.SMTP_HOST ? { host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_SECURE, user: e.SMTP_USER, password: e.SMTP_PASSWORD } : undefined,
    mailFrom: e.MAIL_FROM,
    bootstrapAdmin:
      e.ADMIN_EMAIL && e.ADMIN_PASSWORD ? { email: e.ADMIN_EMAIL, password: e.ADMIN_PASSWORD, name: e.ADMIN_NAME ?? 'Administrator' } : undefined,
    jobsEnabled: e.JOBS_ENABLED,
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    ...overrides,
  };
  return config;
}

/** Loads variables from a .env file (if present) without overriding existing ones. */
export function loadDotEnv(file = '.env'): void {
  const candidates = [path.resolve(process.cwd(), file), path.resolve(process.cwd(), '../../', file)];
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        process.loadEnvFile(p);
      } catch {
        /* ignore malformed files */
      }
      return;
    }
  }
}
