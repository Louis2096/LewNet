/**
 * Real-time collaboration rooms. One room per open workbook keeps the document
 * in memory, serializes operations (assigning versions), rebases operations that
 * were created on an older version over concurrent structural changes, broadcasts
 * them to all connected clients and persists the document (debounced).
 *
 * Protocol (JSON over WebSocket):
 *   client -> server: {type:'op', id, base, op} | {type:'presence', sheet, sel} | {type:'resync'} | {type:'ping'}
 *   server -> client: {type:'init', ...} | {type:'op', version, op, opId, clientId, userId}
 *                     | {type:'reject', opId, reason, resync} | {type:'reset', version, data}
 *                     | {type:'presence', ...} | {type:'leave', clientId} | {type:'pong'} | {type:'closed', reason}
 */
import { Spreadsheet as S } from '@lewnet/shared';
import type { AppContext } from '../../context';
import { nowIso } from '../../db/index';

type Op = S.Op;
type WorkbookData = S.WorkbookData;

export interface Socket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
}

export interface ClientInfo {
  clientId: string;
  userId: number;
  name: string;
  color: string;
  access: 'owner' | 'edit' | 'view';
  socket?: Socket;
  sheet?: string;
  sel?: { r1: number; c1: number; r2: number; c2: number } | null;
}

const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5'];
const LOG_LIMIT = 1000;
const SAVE_DELAY_MS = 800;

export type OpResult = { ok: true; version: number; op: Op | null } | { ok: false; reason: string; resync: boolean };

export class Room {
  readonly clients = new Map<string, ClientInfo>();
  /** structural ops with their version, for rebasing stale client ops */
  private log: Array<{ version: number; op: Op }> = [];
  /** oldest base version from which ops can still be rebased */
  private minBase: number;
  private dirty = false;
  private saveTimer?: NodeJS.Timeout;
  private lastEditor: number | null = null;
  private colorIndex = 0;
  closed = false;

  constructor(
    readonly id: number,
    public doc: WorkbookData,
    public version: number,
    private readonly ctx: AppContext,
    private readonly onEmpty: (room: Room) => void,
  ) {
    this.minBase = version;
  }

  nextColor(): string {
    return COLORS[this.colorIndex++ % COLORS.length]!;
  }

  join(client: ClientInfo): void {
    this.clients.set(client.clientId, client);
    this.send(client, {
      type: 'init',
      clientId: client.clientId,
      version: this.version,
      data: this.doc,
      access: client.access,
      users: [...this.clients.values()].filter((c) => c.clientId !== client.clientId).map(presenceOf),
    });
    this.broadcast({ type: 'presence', ...presenceOf(client) }, client.clientId);
  }

  leave(clientId: string): void {
    if (!this.clients.delete(clientId)) return;
    this.broadcast({ type: 'leave', clientId });
    if (this.clients.size === 0) this.onEmpty(this);
  }

  presence(clientId: string, sheet: string | undefined, sel: ClientInfo['sel']): void {
    const c = this.clients.get(clientId);
    if (!c) return;
    c.sheet = sheet;
    c.sel = sel;
    this.broadcast({ type: 'presence', ...presenceOf(c) }, clientId);
  }

  send(client: ClientInfo, msg: unknown): void {
    if (!client.socket || client.socket.readyState !== 1) return;
    try {
      client.socket.send(JSON.stringify(msg));
    } catch {
      /* ignore broken sockets */
    }
  }

  broadcast(msg: unknown, exceptClientId?: string): void {
    const text = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.clientId === exceptClientId || !c.socket || c.socket.readyState !== 1) continue;
      try {
        c.socket.send(text);
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Applies an operation. `base` is the document version the client saw when creating it.
   * Runs synchronously so operations are strictly ordered.
   */
  apply(op: Op, base: number, origin: { userId: number; clientId?: string; opId?: string }): OpResult {
    if (this.closed) return { ok: false, reason: 'Die Arbeitsmappe wurde geschlossen.', resync: true };
    if (!Number.isInteger(base) || base > this.version) return { ok: false, reason: 'Ungültige Version', resync: true };
    let current: Op | null = op;
    if (base < this.version) {
      if (base < this.minBase) return { ok: false, reason: 'Zu viele Änderungen seit dem letzten Stand', resync: true };
      for (const entry of this.log) {
        if (entry.version <= base) continue;
        current = S.transformOp(current, entry.op);
        if (!current) break;
      }
    }
    if (!current) {
      // the operation became void (e.g. edited row was deleted concurrently)
      return { ok: true, version: this.version, op: null };
    }
    current = S.normalizeOp(this.doc, current);
    const error = S.validateOp(this.doc, current);
    if (error) return { ok: false, reason: error, resync: false };
    let result: S.ApplyResult;
    try {
      result = S.applyOp(this.doc, current);
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e), resync: true };
    }
    this.version++;
    if (S.isStructuralOp(current)) {
      this.log.push({ version: this.version, op: result.annotated });
      if (this.log.length > LOG_LIMIT) {
        const removed = this.log.shift()!;
        this.minBase = removed.version;
      }
    }
    this.lastEditor = origin.userId;
    this.scheduleSave();
    this.broadcast({ type: 'op', version: this.version, op: result.annotated, opId: origin.opId, clientId: origin.clientId, userId: origin.userId });
    return { ok: true, version: this.version, op: result.annotated };
  }

  /** Replaces the document (snapshot restore). All clients reload. */
  reset(doc: WorkbookData, userId: number): void {
    this.doc = doc;
    this.version++;
    this.log = [];
    this.minBase = this.version;
    this.lastEditor = userId;
    this.scheduleSave(0);
    this.broadcast({ type: 'reset', version: this.version, data: this.doc });
  }

  private scheduleSave(delay = SAVE_DELAY_MS): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.save().catch((err) => this.ctx.log.error({ err, workbook: this.id }, 'Speichern der Arbeitsmappe fehlgeschlagen'));
    }, delay);
    this.saveTimer.unref?.();
  }

  async save(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const json = JSON.stringify(this.doc);
    await this.ctx.db('workbooks')
      .where({ id: this.id })
      .update({
        data: json,
        version: this.version,
        size_bytes: Buffer.byteLength(json),
        sheet_count: this.doc.sheets.length,
        updated_at: nowIso(),
        ...(this.lastEditor ? { updated_by: this.lastEditor } : {}),
      });
  }

  async close(reason: string): Promise<void> {
    this.closed = true;
    for (const c of this.clients.values()) {
      this.send(c, { type: 'closed', reason });
      c.socket?.close(4000, reason.slice(0, 100));
    }
    this.clients.clear();
    await this.save();
  }
}

function presenceOf(c: ClientInfo) {
  return { clientId: c.clientId, userId: c.userId, name: c.name, color: c.color, access: c.access, sheet: c.sheet, sel: c.sel ?? null };
}

export class RoomManager {
  private rooms = new Map<number, Room>();
  private loading = new Map<number, Promise<Room>>();
  private idleTimers = new Map<number, NodeJS.Timeout>();

  constructor(private readonly ctx: AppContext) {}

  peek(id: number): Room | undefined {
    return this.rooms.get(id);
  }

  async get(id: number): Promise<Room> {
    const existing = this.rooms.get(id);
    if (existing && !existing.closed) {
      this.cancelIdle(id);
      return existing;
    }
    let p = this.loading.get(id);
    if (!p) {
      p = (async () => {
        const row = (await this.ctx.db('workbooks').where({ id }).first('data', 'version')) as { data: string; version: number } | undefined;
        if (!row) throw new Error('Arbeitsmappe nicht gefunden');
        const doc = JSON.parse(row.data) as WorkbookData;
        const room = new Room(id, doc, Number(row.version), this.ctx, (r) => this.scheduleIdle(r));
        this.rooms.set(id, room);
        return room;
      })().finally(() => this.loading.delete(id));
      this.loading.set(id, p);
    }
    return p;
  }

  private cancelIdle(id: number): void {
    const t = this.idleTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.idleTimers.delete(id);
    }
  }

  /** Keeps an empty room for a moment (quick reconnects) and then unloads it. */
  private scheduleIdle(room: Room, delay = 30_000): void {
    this.cancelIdle(room.id);
    const t = setTimeout(() => {
      this.idleTimers.delete(room.id);
      if (room.clients.size > 0) return;
      this.rooms.delete(room.id);
      room.save().catch((err) => this.ctx.log.error({ err }, 'Speichern fehlgeschlagen'));
    }, delay);
    t.unref?.();
    this.idleTimers.set(room.id, t);
  }

  /** Unloads a room if nobody is connected (used after REST operations). */
  release(room: Room): void {
    if (room.clients.size === 0) this.scheduleIdle(room, 5_000);
  }

  async close(id: number, reason: string): Promise<void> {
    const room = this.rooms.get(id);
    if (!room) return;
    this.rooms.delete(id);
    this.cancelIdle(id);
    await room.close(reason);
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.rooms.keys()]) await this.close(id, 'Server wird neu gestartet');
  }
}
