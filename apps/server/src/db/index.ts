import { mkdirSync } from 'node:fs';
import path from 'node:path';
import knexFactory, { type Knex } from 'knex';
import type { Config } from '../config';

export type Db = Knex;

export interface Migration {
  /** Unique, sortable name, e.g. "20261127_0001_core_init". */
  name: string;
  up(knex: Knex): Promise<void>;
  down?(knex: Knex): Promise<void>;
}

export function createDb(config: Config): Knex {
  const { client, url, ssl, poolMax } = config.database;
  if (client === 'sqlite') {
    if (url !== ':memory:' && !url.startsWith('file:')) mkdirSync(path.dirname(path.resolve(url)), { recursive: true });
    return knexFactory({
      client: 'better-sqlite3',
      connection: { filename: url },
      useNullAsDefault: true,
      pool: {
        min: 1,
        max: 1,
        afterCreate: (conn: { pragma(s: string): unknown }, done: (err: Error | null, conn: unknown) => void) => {
          try {
            if (url !== ':memory:') conn.pragma('journal_mode = WAL');
            conn.pragma('foreign_keys = ON');
            conn.pragma('busy_timeout = 5000');
            conn.pragma('synchronous = NORMAL');
            done(null, conn);
          } catch (e) {
            done(e as Error, conn);
          }
        },
      },
    });
  }
  if (client === 'pg') {
    return knexFactory({
      client: 'pg',
      connection: { connectionString: url, ssl: ssl ? { rejectUnauthorized: false } : undefined },
      pool: { min: 0, max: poolMax },
    });
  }
  return knexFactory({
    client: 'mysql2',
    connection: url,
    pool: { min: 0, max: poolMax },
  });
}

class ListMigrationSource implements Knex.MigrationSource<Migration> {
  constructor(private readonly migrations: Migration[]) {}
  getMigrations(): Promise<Migration[]> {
    return Promise.resolve([...this.migrations].sort((a, b) => a.name.localeCompare(b.name)));
  }
  getMigrationName(m: Migration): string {
    return m.name;
  }
  getMigration(m: Migration): Promise<Knex.Migration> {
    return Promise.resolve({ up: m.up, down: m.down ?? (async () => {}) });
  }
}

export async function runMigrations(db: Knex, migrations: Migration[]): Promise<string[]> {
  const [, applied] = (await db.migrate.latest({
    migrationSource: new ListMigrationSource(migrations),
    tableName: 'lewnet_migrations',
  })) as [number, string[]];
  return applied;
}

// ---------------------------------------------------------------- helpers

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Inserts a row and returns the generated id (works for SQLite, PostgreSQL and MySQL). */
export async function insertId(db: Knex | Knex.Transaction, table: string, data: Record<string, unknown>): Promise<number> {
  const res = (await db(table).insert(data, ['id'])) as Array<number | { id: number }>;
  const first = res[0];
  return Number(typeof first === 'object' && first !== null ? first.id : first);
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 't' || v === 'true';
}

/** Escapes LIKE wildcards; use with `ESCAPE '\\'`. */
export function likeValue(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

/** Adds a case-insensitive search over several columns. */
export function whereSearch(qb: Knex.QueryBuilder, q: string | undefined, columns: string[]): Knex.QueryBuilder {
  if (!q) return qb;
  const value = likeValue(q);
  // MySQL uses backslash as default LIKE escape character (and as string escape)
  const client = String((qb as unknown as { client?: { config?: { client?: string } } }).client?.config?.client ?? '');
  const escape = client.startsWith('mysql') ? '' : " ESCAPE '\\'";
  return qb.where((w) => {
    for (const col of columns) w.orWhereRaw(`LOWER(${col}) LIKE ?${escape}`, [value]);
  });
}

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Runs a paginated query. The query must not contain ORDER BY for counting (pass `order`). */
export async function paginate<T>(
  qb: Knex.QueryBuilder,
  opts: { page: number; pageSize: number; order?: Array<{ column: string; dir: 'asc' | 'desc' }> },
): Promise<PageResult<T>> {
  const countRow = (await qb.clone().clearSelect().clearOrder().count({ count: '*' }).first()) as { count: number | string } | undefined;
  const total = Number(countRow?.count ?? 0);
  let q = qb.clone();
  for (const o of opts.order ?? []) q = q.orderBy(o.column, o.dir);
  const items = (await q.limit(opts.pageSize).offset((opts.page - 1) * opts.pageSize)) as T[];
  return { items, total, page: opts.page, pageSize: opts.pageSize };
}
