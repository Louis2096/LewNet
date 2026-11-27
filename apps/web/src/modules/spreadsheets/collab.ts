/**
 * Client side of the real-time collaboration protocol (see server rooms.ts).
 *
 * - Non-structural ops (cell values, styles, sizes) are applied optimistically and
 *   sent with the last server version as base; the server echoes every op to all
 *   clients in its global order. Echoes of our own ops are re-applied only when
 *   remote ops arrived in between (idempotent ops make this safe).
 * - Structural ops (insert/delete rows/cols, sheet operations) are applied when the
 *   server echoes them, so the local coordinate system always equals server version `base`.
 * - Undo/redo entries are rebased over remote structural ops with transformOp.
 */
import { Spreadsheet as S } from '@lewnet/shared';

type Op = S.Op;

export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'closed';

export interface Peer {
  clientId: string;
  userId: number;
  name: string;
  color: string;
  access: string;
  sheet?: string;
  sel: { r1: number; c1: number; r2: number; c2: number } | null;
}

interface PendingOp {
  inverse: Op[];
  dirty: boolean;
  op: Op;
}

let opCounter = 0;
const newOpId = () => `${Date.now().toString(36)}-${(opCounter++).toString(36)}`;

export class CollabSession {
  model: S.WorkbookModel | null = null;
  version = 0;
  clientId = '';
  access: 'owner' | 'edit' | 'view' = 'view';
  status: ConnectionStatus = 'connecting';
  closedReason: string | null = null;
  peers = new Map<string, Peer>();
  undoStack: Op[][] = [];
  redoStack: Op[][] = [];
  /** true while a structural op waits for the server (edits are blocked briefly). */
  busy = false;
  lastError: string | null = null;

  private ws: WebSocket | null = null;
  private pending = new Map<string, PendingOp>();
  private structuralWaiters = new Map<string, { resolve: (inverse: Op[]) => void; reject: (e: Error) => void }>();
  private listeners = new Set<() => void>();
  private errorListeners = new Set<(msg: string) => void>();
  private retry = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private volatileTimer?: ReturnType<typeof setInterval>;
  private presenceTimer?: ReturnType<typeof setTimeout>;
  private lastPresence: string | null = null;
  private disposed = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly workbookId: number,
    private readonly locale: 'de' | 'en',
  ) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onError(l: (msg: string) => void): () => void {
    this.errorListeners.add(l);
    return () => this.errorListeners.delete(l);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private fail(msg: string): void {
    this.lastError = msg;
    for (const l of this.errorListeners) l(msg);
  }

  connect(): void {
    // connect() after dispose() revives the session (React StrictMode mounts effects twice)
    this.disposed = false;
    clearTimeout(this.retryTimer);
    if (this.ws) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/api/spreadsheets/${this.workbookId}/live`);
    this.ws = ws;
    this.status = this.model ? 'offline' : 'connecting';
    this.emit();
    ws.onmessage = (ev) => {
      try {
        this.handle(JSON.parse(String(ev.data)));
      } catch (e) {
        console.error('Ungültige Nachricht', e);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.status === 'closed' || this.disposed) return;
      this.status = 'offline';
      for (const w of this.structuralWaiters.values()) w.reject(new Error('Verbindung unterbrochen'));
      this.structuralWaiters.clear();
      this.busy = false;
      this.emit();
      const delay = Math.min(15_000, 500 * 2 ** this.retry++);
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
    if (!this.volatileTimer) {
      this.volatileTimer = setInterval(() => {
        if (this.model && this.model.engine.recalcVolatile().length) this.emit();
      }, 30_000);
    }
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.volatileTimer);
    this.volatileTimer = undefined;
    clearTimeout(this.presenceTimer);
    this.ws?.close();
    this.ws = null;
  }

  private send(msg: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  private handle(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'init': {
        const data = msg.data as S.WorkbookData;
        const lost = this.pending.size;
        this.version = Number(msg.version);
        this.clientId = String(msg.clientId);
        this.access = msg.access as CollabSession['access'];
        if (!this.model) this.model = new S.WorkbookModel(data, { locale: data.locale ?? this.locale });
        else this.model.reset(data);
        this.pending.clear();
        this.undoStack = [];
        this.redoStack = [];
        this.peers.clear();
        for (const p of (msg.users as Peer[]) ?? []) this.peers.set(p.clientId, p);
        this.status = 'online';
        this.retry = 0;
        this.busy = false;
        if (lost) this.fail(`${lost} Änderung(en) konnten während der Verbindungsunterbrechung nicht gespeichert werden.`);
        this.lastPresence = null;
        this.emit();
        return;
      }
      case 'op': {
        const op = msg.op as Op;
        const own = msg.clientId === this.clientId;
        this.version = Number(msg.version);
        const opId = msg.opId as string | undefined;
        if (own && opId) {
          const waiter = this.structuralWaiters.get(opId);
          if (waiter) {
            this.structuralWaiters.delete(opId);
            const res = this.model!.apply(op, true);
            waiter.resolve(res.inverse);
          } else {
            const p = this.pending.get(opId);
            this.pending.delete(opId);
            if (p?.dirty) this.model!.apply(op, true);
          }
        } else {
          for (const p of this.pending.values()) p.dirty = true;
          this.model!.apply(op, true);
          if (S.isStructuralOp(op)) this.rebaseHistory(op);
        }
        this.emit();
        return;
      }
      case 'ack': {
        const opId = msg.opId as string;
        this.version = Number(msg.version);
        this.pending.delete(opId);
        const waiter = this.structuralWaiters.get(opId);
        if (waiter) {
          this.structuralWaiters.delete(opId);
          waiter.resolve([]);
        }
        return;
      }
      case 'reject': {
        const opId = msg.opId as string;
        const p = this.pending.get(opId);
        this.pending.delete(opId);
        const waiter = this.structuralWaiters.get(opId);
        if (waiter) {
          this.structuralWaiters.delete(opId);
          waiter.reject(new Error(String(msg.reason)));
        }
        if (p) {
          for (const inv of p.inverse) {
            try {
              this.model!.apply(inv, true);
            } catch {
              /* ignore */
            }
          }
        }
        this.fail(String(msg.reason ?? 'Änderung abgelehnt'));
        if (msg.resync) this.send({ type: 'resync' });
        this.emit();
        return;
      }
      case 'reset': {
        this.version = Number(msg.version);
        this.model?.reset(msg.data as S.WorkbookData);
        this.pending.clear();
        this.undoStack = [];
        this.redoStack = [];
        this.emit();
        return;
      }
      case 'presence': {
        const p = msg as unknown as Peer;
        this.peers.set(p.clientId, p);
        this.emit();
        return;
      }
      case 'leave':
        this.peers.delete(String(msg.clientId));
        this.emit();
        return;
      case 'closed':
        this.status = 'closed';
        this.closedReason = String(msg.reason ?? '');
        this.emit();
        return;
    }
  }

  private rebaseHistory(remote: Op): void {
    const rebase = (stack: Op[][]) =>
      stack
        .map((entry) => entry.map((o) => S.transformOp(o, remote)).filter((o): o is Op => o !== null))
        .filter((entry) => entry.length > 0);
    this.undoStack = rebase(this.undoStack);
    this.redoStack = rebase(this.redoStack);
  }

  get canEdit(): boolean {
    return this.access !== 'view' && this.status === 'online' && !this.busy;
  }

  /** Applies ops as one user action (one undo step). Returns false if not possible. */
  run(ops: Op[], record: 'undo' | 'redo' | 'none' = 'undo'): Promise<boolean> {
    const task = this.chain.then(() => this.runNow(ops, record));
    this.chain = task.catch(() => undefined);
    return task;
  }

  private async runNow(ops: Op[], record: 'undo' | 'redo' | 'none'): Promise<boolean> {
    if (!this.model || this.access === 'view' || this.status !== 'online') return false;
    const inverses: Op[][] = [];
    try {
      for (const op of ops) {
        const err = S.validateOp(this.model.doc, S.normalizeOp(this.model.doc, op));
        if (err) {
          this.fail(err);
          break;
        }
        if (S.isStructuralOp(op)) {
          const id = newOpId();
          this.busy = true;
          this.emit();
          const inverse = await new Promise<Op[]>((resolve, reject) => {
            this.structuralWaiters.set(id, { resolve, reject });
            if (!this.send({ type: 'op', id, base: this.version, op })) {
              this.structuralWaiters.delete(id);
              reject(new Error('Keine Verbindung'));
            }
          });
          inverses.push(inverse);
        } else {
          const res = this.model.apply(op);
          inverses.push(res.inverse);
          const id = newOpId();
          this.pending.set(id, { inverse: res.inverse, dirty: false, op });
          this.send({ type: 'op', id, base: this.version, op });
        }
      }
    } catch (e) {
      this.fail(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy = false;
    }
    if (inverses.length) {
      const inverse = inverses.reverse().flat();
      if (record === 'undo') {
        this.undoStack.push(inverse);
        if (this.undoStack.length > 200) this.undoStack.shift();
        this.redoStack = [];
      } else if (record === 'redo') {
        this.redoStack.push(inverse);
      }
    }
    this.emit();
    return inverses.length === ops.length;
  }

  async undo(): Promise<void> {
    const entry = this.undoStack.pop();
    if (!entry) return;
    const before = this.redoStack.length;
    await this.run(entry, 'redo');
    if (this.redoStack.length === before) this.emit();
  }

  async redo(): Promise<void> {
    const entry = this.redoStack.pop();
    if (!entry) return;
    const saved = this.redoStack;
    await this.run(entry, 'undo');
    // run('undo') clears the redo stack; keep remaining redo entries
    this.redoStack = saved;
    this.emit();
  }

  /** Sends the current selection to collaborators (throttled). */
  setPresence(sheet: string, sel: Peer['sel']): void {
    const key = JSON.stringify([sheet, sel]);
    if (key === this.lastPresence) return;
    this.lastPresence = key;
    clearTimeout(this.presenceTimer);
    this.presenceTimer = setTimeout(() => this.send({ type: 'presence', sheet, sel }), 120);
  }
}
