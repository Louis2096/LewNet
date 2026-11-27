import type { FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { nowIso } from '../db/index';

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string | number;
  summary?: string;
  changes?: Record<string, unknown>;
  userId?: number | null;
  userName?: string | null;
  ip?: string | null;
}

const HIDDEN_FIELDS = new Set(['password_hash', 'totp_secret', 'recovery_codes', 'token_hash', 'data']);

/** Shallow diff of two records: { field: [old, new] }. */
export function diffRecords(
  before: Record<string, unknown> | undefined | null,
  after: Record<string, unknown> | undefined | null,
  ignore: string[] = ['updated_at', 'updated_by', 'created_at'],
): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const k of keys) {
    if (ignore.includes(k)) continue;
    const a = before?.[k] ?? null;
    const b = after?.[k] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = HIDDEN_FIELDS.has(k) ? ['***', '***'] : [a, b];
  }
  return out;
}

export class AuditService {
  constructor(private readonly db: Knex) {}

  async log(entry: AuditEntry): Promise<void> {
    await this.db('audit_log').insert({
      user_id: entry.userId ?? null,
      user_name: entry.userName ?? null,
      action: entry.action,
      entity_type: entry.entityType ?? null,
      entity_id: entry.entityId === undefined ? null : String(entry.entityId),
      summary: entry.summary?.slice(0, 500) ?? null,
      changes: entry.changes && Object.keys(entry.changes).length ? JSON.stringify(entry.changes) : null,
      ip: entry.ip ?? null,
      created_at: nowIso(),
    });
  }

  /** Logs an entry for the authenticated user of a request. */
  async fromRequest(req: FastifyRequest, entry: Omit<AuditEntry, 'userId' | 'userName' | 'ip'>): Promise<void> {
    await this.log({ ...entry, userId: req.auth?.user.id ?? null, userName: req.auth?.user.name ?? null, ip: req.ip });
  }
}
