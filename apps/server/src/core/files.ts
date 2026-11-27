import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Knex } from 'knex';
import { insertId, nowIso } from '../db/index';
import { randomToken } from '../lib/crypto';
import { HttpError } from '../lib/errors';

export interface AttachmentRow {
  id: number;
  entity_type: string;
  entity_id: string;
  filename: string;
  mime_type: string;
  size: number;
  storage_key: string;
  uploaded_by: number | null;
  created_at: string;
}

export class FileService {
  readonly root: string;

  constructor(
    private readonly db: Knex,
    dataDir: string,
    private readonly maxBytes: number,
  ) {
    this.root = path.join(dataDir, 'uploads');
  }

  private resolve(key: string): string {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Ungültiger Speicherpfad');
    return p;
  }

  async store(
    entityType: string,
    entityId: string,
    file: { filename: string; mimetype: string; stream: Readable },
    userId: number | null,
  ): Promise<AttachmentRow> {
    const now = new Date();
    const key = path.posix.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), randomToken(18));
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    let size = 0;
    const max = this.maxBytes;
    file.stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) file.stream.destroy(new HttpError(413, 'too_large', 'Die Datei ist zu groß.'));
    });
    try {
      await pipeline(file.stream, createWriteStream(target));
    } catch (e) {
      await rm(target, { force: true });
      throw e;
    }
    if ((file.stream as Readable & { truncated?: boolean }).truncated) {
      await rm(target, { force: true });
      throw new HttpError(413, 'too_large', 'Die Datei ist zu groß.');
    }
    const st = await stat(target);
    const filename = path.basename(file.filename || 'datei').replace(/[\u0000-\u001f"\\/]/g, '_').slice(0, 255) || 'datei';
    const id = await insertId(this.db, 'attachments', {
      entity_type: entityType,
      entity_id: entityId,
      filename,
      mime_type: (file.mimetype || 'application/octet-stream').slice(0, 150),
      size: st.size,
      storage_key: key,
      uploaded_by: userId,
      created_at: nowIso(),
    });
    return (await this.get(id))!;
  }

  async list(entityType: string, entityId: string): Promise<AttachmentRow[]> {
    return (await this.db('attachments').where({ entity_type: entityType, entity_id: entityId }).orderBy('created_at', 'desc')) as AttachmentRow[];
  }

  async get(id: number): Promise<AttachmentRow | undefined> {
    return (await this.db('attachments').where({ id }).first()) as AttachmentRow | undefined;
  }

  open(row: AttachmentRow): Readable {
    return createReadStream(this.resolve(row.storage_key));
  }

  async remove(row: AttachmentRow): Promise<void> {
    await this.db('attachments').where({ id: row.id }).delete();
    await rm(this.resolve(row.storage_key), { force: true });
  }

  async removeForEntity(entityType: string, entityId: string): Promise<void> {
    for (const row of await this.list(entityType, entityId)) await this.remove(row);
  }
}
