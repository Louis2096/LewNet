import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { AppContext } from '../context';
import { diffRecords } from '../core/audit';
import { parseJson } from '../db/index';
import { badRequest, notFound } from '../lib/errors';
import { tableToCsv, toXlsx, type TableColumn } from '../lib/tabular';

export async function getOr404<T>(db: Knex, table: string, id: number, message = 'Eintrag nicht gefunden.'): Promise<T> {
  const row = (await db(table).where({ id }).first()) as T | undefined;
  if (!row) throw notFound(message);
  return row;
}

export const zExportQuery = z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') });

export async function sendTable<T>(
  reply: FastifyReply,
  format: 'csv' | 'xlsx',
  basename: string,
  columns: TableColumn<T>[],
  rows: T[],
): Promise<FastifyReply> {
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `${basename}_${stamp}.${format}`;
  reply.header('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  if (format === 'csv') {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    return reply.send(tableToCsv(columns, rows));
  }
  reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return reply.send(await toXlsx(basename, columns, rows));
}

export async function userNameMap(db: Knex, ids: Array<number | null | undefined>): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  if (!unique.length) return new Map();
  const rows = (await db('users').whereIn('id', unique).select('id', 'name')) as Array<{ id: number; name: string }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Writes an audit entry with a field diff for create/update/delete operations. */
export async function auditChange(
  ctx: AppContext,
  req: FastifyRequest,
  action: string,
  entityType: string,
  entityId: number,
  summary: string,
  before?: Record<string, unknown> | null,
  after?: Record<string, unknown> | null,
): Promise<void> {
  const changes = before && after ? diffRecords(before, after) : undefined;
  if (before && after && changes && Object.keys(changes).length === 0) return;
  await ctx.audit.fromRequest(req, { action, entityType, entityId, summary, changes });
}

export function jsonArray(value: unknown): string[] {
  return parseJson<string[]>(value, []);
}

export function jsonObject(value: unknown): Record<string, unknown> {
  return parseJson<Record<string, unknown>>(value, {});
}

export function centsToAmount(cents: unknown): number | null {
  if (cents === null || cents === undefined || cents === '') return null;
  return Number(cents) / 100;
}

export function amountToCents(amount: number | null | undefined): number | null {
  if (amount === null || amount === undefined) return null;
  return Math.round(amount * 100);
}

/** Validates a referenced row exists (for FK fields coming from the client). */
export async function ensureExists(db: Knex, table: string, id: number | null | undefined, field: string, label: string): Promise<void> {
  if (id === null || id === undefined) return;
  const row = await db(table).where({ id }).first('id');
  if (!row) throw badRequest(`${label} existiert nicht.`, { [field]: 'Nicht gefunden' });
}

export interface ImportResult {
  created: number;
  updated: number;
  errors: Array<{ row: number; message: string }>;
}
