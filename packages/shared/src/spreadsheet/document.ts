/**
 * Workbook document model and operations.
 *
 * The document is plain JSON (stored as-is in the database). All changes are
 * expressed as operations (`Op`) that are applied deterministically on server
 * and clients. `applyOp` returns the inverse operations (for undo) and
 * `transformOp` rebases an operation over a concurrent structural change
 * (for real-time collaboration).
 */
import { cellKey, normalizeRect, parseCellKey, rectContains, type Rect } from './address';
import type { Locale } from './format';
import { isFormulaRaw } from './input';
import {
  adjustFormulaForStructure,
  removeSheetFromFormula,
  renameSheetInFormula,
  transformIndex,
  transformInterval,
  type StructureChange,
} from './references';

export interface CellBorders {
  t?: string;
  r?: string;
  b?: string;
  l?: string;
}

export interface CellStyle {
  /** bold */
  b?: boolean;
  /** italic */
  i?: boolean;
  /** underline */
  u?: boolean;
  /** strikethrough */
  st?: boolean;
  /** font color */
  fc?: string;
  /** background color */
  bg?: string;
  /** horizontal alignment */
  ha?: 'left' | 'center' | 'right';
  /** vertical alignment */
  va?: 'top' | 'middle' | 'bottom';
  /** number format code (Excel notation) */
  nf?: string;
  /** wrap text */
  wr?: boolean;
  /** font size in pt */
  fs?: number;
  /** borders (CSS colors) */
  bd?: CellBorders;
}

export type StylePatch = { [K in keyof CellStyle]?: CellStyle[K] | null };

export interface CellData {
  /** canonical raw value */
  v?: string;
  s?: CellStyle;
}

export interface SheetData {
  id: string;
  name: string;
  rows: number;
  cols: number;
  cells: Record<string, CellData>;
  colWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
  frozenRows?: number;
  frozenCols?: number;
  color?: string;
}

export interface WorkbookData {
  sheets: SheetData[];
  locale?: Locale;
}

export interface CellPatch {
  r: number;
  c: number;
  /** undefined = unchanged, null/'' = clear */
  v?: string | null;
  /** undefined = unchanged, null = clear, object = replace */
  s?: CellStyle | null;
}

export type Op =
  | { t: 'set'; sheet: string; cells: CellPatch[] }
  | { t: 'style'; sheet: string; range: Rect; patch: StylePatch }
  | { t: 'clear'; sheet: string; range: Rect; what: 'all' | 'values' | 'formats' }
  | { t: 'insertRows' | 'deleteRows' | 'insertCols' | 'deleteCols'; sheet: string; at: number; count: number; name?: string }
  | { t: 'colWidth'; sheet: string; col: number; count?: number; width: number | null }
  | { t: 'rowHeight'; sheet: string; row: number; count?: number; height: number | null }
  | { t: 'gridSize'; sheet: string; rows?: number; cols?: number }
  | { t: 'freeze'; sheet: string; rows: number; cols: number }
  | { t: 'sheetColor'; sheet: string; color: string | null }
  | { t: 'addSheet'; sheet: string; name: string; index?: number; data?: Partial<Omit<SheetData, 'id' | 'name'>> }
  | { t: 'removeSheet'; sheet: string; name?: string }
  | { t: 'renameSheet'; sheet: string; name: string; prev?: string }
  | { t: 'moveSheet'; sheet: string; index: number };

export type OpType = Op['t'];

export const DEFAULT_ROWS = 1000;
export const DEFAULT_COLS = 26;
export const MAX_GRID_ROWS = 100_000;
export const MAX_GRID_COLS = 1_000;
export const MAX_CELL_LENGTH = 32_767;
export const MAX_CELLS_PER_OP = 100_000;
export const MAX_STYLE_RANGE = 300_000;
export const DEFAULT_COL_WIDTH = 100;
export const DEFAULT_ROW_HEIGHT = 24;

/** Ops that change the coordinate system and are only applied in server order. */
export const STRUCTURAL_OPS: ReadonlySet<OpType> = new Set<OpType>([
  'insertRows',
  'deleteRows',
  'insertCols',
  'deleteCols',
  'addSheet',
  'removeSheet',
  'renameSheet',
  'moveSheet',
]);

export function isStructuralOp(op: Op): boolean {
  return STRUCTURAL_OPS.has(op.t);
}

let idCounter = 0;
export function newSheetId(): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `s${Date.now().toString(36)}${rand}${idCounter.toString(36)}`;
}

export function createSheet(id: string, name: string, rows = DEFAULT_ROWS, cols = DEFAULT_COLS): SheetData {
  return { id, name, rows, cols, cells: {} };
}

export function createWorkbook(sheetName = 'Tabelle1', locale: Locale = 'de'): WorkbookData {
  return { sheets: [createSheet(newSheetId(), sheetName)], locale };
}

export function findSheet(doc: WorkbookData, id: string): SheetData | undefined {
  return doc.sheets.find((s) => s.id === id);
}

export function findSheetByName(doc: WorkbookData, name: string): SheetData | undefined {
  const lower = name.toLowerCase();
  return doc.sheets.find((s) => s.name.toLowerCase() === lower);
}

export function cloneWorkbook(doc: WorkbookData): WorkbookData {
  return JSON.parse(JSON.stringify(doc)) as WorkbookData;
}

/** Returns a sheet name that is not used yet ("Tabelle2", "Kopie (2)", …). */
export function uniqueSheetName(doc: WorkbookData, base: string): string {
  if (!findSheetByName(doc, base)) return base;
  const m = /^(.*?)(?: \((\d+)\))?$/.exec(base);
  const stem = m?.[1] ?? base;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${stem} (${i})`;
    if (!findSheetByName(doc, candidate)) return candidate;
  }
  return `${stem} ${Date.now()}`;
}

export function nextSheetName(doc: WorkbookData, prefix = 'Tabelle'): string {
  for (let i = doc.sheets.length + 1; i < 10_000; i++) {
    const n = `${prefix}${i}`;
    if (!findSheetByName(doc, n)) return n;
  }
  return uniqueSheetName(doc, prefix);
}

function isEmptyStyle(s: CellStyle | undefined | null): boolean {
  if (!s) return true;
  for (const k of Object.keys(s) as Array<keyof CellStyle>) {
    const v = s[k];
    if (v === undefined || v === null || v === false || v === '') continue;
    if (k === 'bd' && typeof v === 'object' && Object.values(v).every((x) => !x)) continue;
    return false;
  }
  return true;
}

function cleanStyle(s: CellStyle): CellStyle | undefined {
  const out: CellStyle = {};
  for (const [k, v] of Object.entries(s)) {
    if (v === undefined || v === null || v === false || v === '') continue;
    if (k === 'bd') {
      const bd: CellBorders = {};
      for (const [side, color] of Object.entries(v as CellBorders)) if (color) bd[side as keyof CellBorders] = color;
      if (Object.keys(bd).length) out.bd = bd;
      continue;
    }
    (out as Record<string, unknown>)[k] = v;
  }
  return isEmptyStyle(out) ? undefined : out;
}

export function mergeStyle(base: CellStyle | undefined, patch: StylePatch): CellStyle | undefined {
  const out: Record<string, unknown> = { ...(base ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else if (k === 'bd' && typeof v === 'object') out.bd = { ...((out.bd as CellBorders) ?? {}), ...(v as CellBorders) };
    else out[k] = v;
  }
  return cleanStyle(out as CellStyle);
}

export interface ApplyResult {
  /** Operations that undo this operation (apply in order). */
  inverse: Op[];
  /** Cells whose value changed, per sheet id (cell keys "r:c"). Only for non-structural ops. */
  changed: Map<string, Set<string>>;
  /** True when coordinates/formulas changed globally and dependents need a full rebuild. */
  structural: boolean;
  /** The operation with annotations needed for transformation (sheet names). */
  annotated: Op;
}

export class OpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpError';
  }
}

function mustSheet(doc: WorkbookData, id: string): SheetData {
  const s = findSheet(doc, id);
  if (!s) throw new OpError(`Tabellenblatt ${id} existiert nicht`);
  return s;
}

function changedFor(map: Map<string, Set<string>>, sheet: string): Set<string> {
  let set = map.get(sheet);
  if (!set) {
    set = new Set();
    map.set(sheet, set);
  }
  return set;
}

interface Rewritten {
  sheet: string;
  r: number;
  c: number;
  before: string;
}

/** Rewrites all formulas of the workbook in place; returns original values for undo. */
function rewriteFormulas(doc: WorkbookData, fn: (raw: string, sheetId: string) => string): Rewritten[] {
  const out: Rewritten[] = [];
  for (const sheet of doc.sheets) {
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (!isFormulaRaw(cell.v)) continue;
      const next = fn(cell.v, sheet.id);
      if (next !== cell.v) {
        const [r, c] = parseCellKey(key);
        out.push({ sheet: sheet.id, r, c, before: cell.v });
        sheet.cells[key] = { ...cell, v: next };
      }
    }
  }
  return out;
}

function restoreOps(rewritten: Rewritten[]): Op[] {
  const bySheet = new Map<string, CellPatch[]>();
  for (const r of rewritten) {
    let list = bySheet.get(r.sheet);
    if (!list) bySheet.set(r.sheet, (list = []));
    list.push({ r: r.r, c: r.c, v: r.before });
  }
  return [...bySheet.entries()].map(([sheet, cells]) => ({ t: 'set', sheet, cells }));
}

function shiftKeyedMap(
  map: Record<string, number> | undefined,
  change: Pick<StructureChange, 'kind' | 'at' | 'count'>,
): Record<string, number> | undefined {
  if (!map) return map;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    const n = transformIndex(Number(k), change);
    if (n !== null) out[String(n)] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function applyStructure(doc: WorkbookData, op: Extract<Op, { t: 'insertRows' | 'deleteRows' | 'insertCols' | 'deleteCols' }>): ApplyResult {
  const sheet = mustSheet(doc, op.sheet);
  const axis = op.t === 'insertRows' || op.t === 'deleteRows' ? 'row' : 'col';
  const kind = op.t === 'insertRows' || op.t === 'insertCols' ? 'insert' : 'delete';
  const change: StructureChange = { sheetId: sheet.id, sheetName: sheet.name, axis, kind, at: op.at, count: op.count };

  // 1. rewrite formulas (positions unchanged so far)
  const rewritten = rewriteFormulas(doc, (raw, sid) => adjustFormulaForStructure(raw, sid, change));

  // 2. move cells
  const deleted: CellPatch[] = [];
  const cells: Record<string, CellData> = {};
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const [r, c] = parseCellKey(key);
    const idx = axis === 'row' ? r : c;
    const next = transformIndex(idx, change);
    if (next === null) {
      deleted.push({ r, c, v: cell.v ?? null, s: cell.s ?? null });
      continue;
    }
    cells[axis === 'row' ? cellKey(next, c) : cellKey(r, next)] = cell;
  }
  sheet.cells = cells;

  // 3. sizes, frozen panes
  const deletedSizes: Op[] = [];
  if (axis === 'row') {
    if (kind === 'delete' && sheet.rowHeights) {
      for (let i = op.at; i < op.at + op.count; i++) {
        const h = sheet.rowHeights[String(i)];
        if (h !== undefined) deletedSizes.push({ t: 'rowHeight', sheet: sheet.id, row: i, height: h });
      }
    }
    const rh = shiftKeyedMap(sheet.rowHeights, change);
    if (rh) sheet.rowHeights = rh;
    else delete sheet.rowHeights;
    sheet.rows = Math.max(1, kind === 'insert' ? sheet.rows + op.count : sheet.rows - Math.min(op.count, Math.max(0, sheet.rows - op.at)));
    if (sheet.frozenRows && op.at < sheet.frozenRows) {
      sheet.frozenRows = kind === 'insert' ? sheet.frozenRows + op.count : Math.max(0, sheet.frozenRows - Math.min(op.count, sheet.frozenRows - op.at));
    }
  } else {
    if (kind === 'delete' && sheet.colWidths) {
      for (let i = op.at; i < op.at + op.count; i++) {
        const w = sheet.colWidths[String(i)];
        if (w !== undefined) deletedSizes.push({ t: 'colWidth', sheet: sheet.id, col: i, width: w });
      }
    }
    const cw = shiftKeyedMap(sheet.colWidths, change);
    if (cw) sheet.colWidths = cw;
    else delete sheet.colWidths;
    sheet.cols = Math.max(1, kind === 'insert' ? sheet.cols + op.count : sheet.cols - Math.min(op.count, Math.max(0, sheet.cols - op.at)));
    if (sheet.frozenCols && op.at < sheet.frozenCols) {
      sheet.frozenCols = kind === 'insert' ? sheet.frozenCols + op.count : Math.max(0, sheet.frozenCols - Math.min(op.count, sheet.frozenCols - op.at));
    }
  }

  const inverseType = ({ insertRows: 'deleteRows', deleteRows: 'insertRows', insertCols: 'deleteCols', deleteCols: 'insertCols' } as const)[op.t];
  const inverse: Op[] = [{ t: inverseType, sheet: sheet.id, at: op.at, count: op.count }];
  if (deleted.length) inverse.push({ t: 'set', sheet: sheet.id, cells: deleted });
  inverse.push(...deletedSizes, ...restoreOps(rewritten));
  return { inverse, changed: new Map(), structural: true, annotated: { ...op, name: sheet.name } };
}

/** Applies an operation to the document (mutating it). Throws OpError for invalid operations. */
export function applyOp(doc: WorkbookData, op: Op): ApplyResult {
  const changed = new Map<string, Set<string>>();
  switch (op.t) {
    case 'set': {
      const sheet = mustSheet(doc, op.sheet);
      const inv: CellPatch[] = [];
      const ch = changedFor(changed, sheet.id);
      for (const p of op.cells) {
        const key = cellKey(p.r, p.c);
        const prev = sheet.cells[key];
        const back: CellPatch = { r: p.r, c: p.c };
        if (p.v !== undefined) back.v = prev?.v ?? null;
        if (p.s !== undefined) back.s = prev?.s ? { ...prev.s } : null;
        inv.push(back);
        const cell: CellData = prev ? { ...prev } : {};
        if (p.v !== undefined) {
          if (p.v === null || p.v === '') delete cell.v;
          else cell.v = p.v;
        }
        if (p.s !== undefined) {
          const st = p.s === null ? undefined : cleanStyle(p.s);
          if (st) cell.s = st;
          else delete cell.s;
        }
        if (cell.v === undefined && cell.s === undefined) delete sheet.cells[key];
        else sheet.cells[key] = cell;
        if (p.v !== undefined) ch.add(key);
      }
      inv.reverse();
      return { inverse: [{ t: 'set', sheet: sheet.id, cells: inv }], changed, structural: false, annotated: op };
    }
    case 'style': {
      const sheet = mustSheet(doc, op.sheet);
      const { r1, c1, r2, c2 } = normalizeRect(op.range.r1, op.range.c1, op.range.r2, op.range.c2);
      const inv: CellPatch[] = [];
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          const key = cellKey(r, c);
          const prev = sheet.cells[key];
          const next = mergeStyle(prev?.s, op.patch);
          if (JSON.stringify(next ?? null) === JSON.stringify(prev?.s ?? null)) continue;
          inv.push({ r, c, s: prev?.s ? { ...prev.s } : null });
          const cell: CellData = prev ? { ...prev } : {};
          if (next) cell.s = next;
          else delete cell.s;
          if (cell.v === undefined && cell.s === undefined) delete sheet.cells[key];
          else sheet.cells[key] = cell;
        }
      }
      return { inverse: inv.length ? [{ t: 'set', sheet: sheet.id, cells: inv }] : [], changed, structural: false, annotated: op };
    }
    case 'clear': {
      const sheet = mustSheet(doc, op.sheet);
      const rect = normalizeRect(op.range.r1, op.range.c1, op.range.r2, op.range.c2);
      const inv: CellPatch[] = [];
      const ch = changedFor(changed, sheet.id);
      for (const [key, cell] of Object.entries(sheet.cells)) {
        const [r, c] = parseCellKey(key);
        if (!rectContains(rect, r, c)) continue;
        const back: CellPatch = { r, c };
        const next: CellData = { ...cell };
        if (op.what === 'all' || op.what === 'values') {
          if (cell.v === undefined) {
            if (op.what === 'values') continue;
          } else {
            back.v = cell.v;
            delete next.v;
          }
        }
        if (op.what === 'all' || op.what === 'formats') {
          if (cell.s !== undefined) {
            back.s = { ...cell.s };
            delete next.s;
          } else if (op.what === 'formats') continue;
        }
        inv.push(back);
        if (next.v === undefined && next.s === undefined) delete sheet.cells[key];
        else sheet.cells[key] = next;
        if (back.v !== undefined) ch.add(key);
      }
      return { inverse: inv.length ? [{ t: 'set', sheet: sheet.id, cells: inv }] : [], changed, structural: false, annotated: op };
    }
    case 'insertRows':
    case 'deleteRows':
    case 'insertCols':
    case 'deleteCols':
      return applyStructure(doc, op);
    case 'colWidth': {
      const sheet = mustSheet(doc, op.sheet);
      const count = Math.max(1, op.count ?? 1);
      const inverse: Op[] = [];
      sheet.colWidths ??= {};
      for (let i = op.col; i < op.col + count; i++) {
        const prev = sheet.colWidths[String(i)];
        inverse.push({ t: 'colWidth', sheet: sheet.id, col: i, width: prev ?? null });
        if (op.width === null) delete sheet.colWidths[String(i)];
        else sheet.colWidths[String(i)] = op.width;
      }
      if (Object.keys(sheet.colWidths).length === 0) delete sheet.colWidths;
      return { inverse, changed, structural: false, annotated: op };
    }
    case 'rowHeight': {
      const sheet = mustSheet(doc, op.sheet);
      const count = Math.max(1, op.count ?? 1);
      const inverse: Op[] = [];
      sheet.rowHeights ??= {};
      for (let i = op.row; i < op.row + count; i++) {
        const prev = sheet.rowHeights[String(i)];
        inverse.push({ t: 'rowHeight', sheet: sheet.id, row: i, height: prev ?? null });
        if (op.height === null) delete sheet.rowHeights[String(i)];
        else sheet.rowHeights[String(i)] = op.height;
      }
      if (Object.keys(sheet.rowHeights).length === 0) delete sheet.rowHeights;
      return { inverse, changed, structural: false, annotated: op };
    }
    case 'gridSize': {
      const sheet = mustSheet(doc, op.sheet);
      const inverse: Op[] = [{ t: 'gridSize', sheet: sheet.id, rows: sheet.rows, cols: sheet.cols }];
      if (op.rows !== undefined) sheet.rows = op.rows;
      if (op.cols !== undefined) sheet.cols = op.cols;
      return { inverse, changed, structural: false, annotated: op };
    }
    case 'freeze': {
      const sheet = mustSheet(doc, op.sheet);
      const inverse: Op[] = [{ t: 'freeze', sheet: sheet.id, rows: sheet.frozenRows ?? 0, cols: sheet.frozenCols ?? 0 }];
      sheet.frozenRows = op.rows || undefined;
      sheet.frozenCols = op.cols || undefined;
      if (!sheet.frozenRows) delete sheet.frozenRows;
      if (!sheet.frozenCols) delete sheet.frozenCols;
      return { inverse, changed, structural: false, annotated: op };
    }
    case 'sheetColor': {
      const sheet = mustSheet(doc, op.sheet);
      const inverse: Op[] = [{ t: 'sheetColor', sheet: sheet.id, color: sheet.color ?? null }];
      if (op.color) sheet.color = op.color;
      else delete sheet.color;
      return { inverse, changed, structural: false, annotated: op };
    }
    case 'addSheet': {
      if (findSheet(doc, op.sheet)) throw new OpError('Tabellenblatt-ID existiert bereits');
      if (findSheetByName(doc, op.name)) throw new OpError(`Ein Tabellenblatt „${op.name}“ existiert bereits`);
      const data = op.data ?? {};
      const sheet: SheetData = {
        id: op.sheet,
        name: op.name,
        rows: data.rows ?? DEFAULT_ROWS,
        cols: data.cols ?? DEFAULT_COLS,
        cells: data.cells ? JSON.parse(JSON.stringify(data.cells)) : {},
      };
      if (data.colWidths) sheet.colWidths = { ...data.colWidths };
      if (data.rowHeights) sheet.rowHeights = { ...data.rowHeights };
      if (data.frozenRows) sheet.frozenRows = data.frozenRows;
      if (data.frozenCols) sheet.frozenCols = data.frozenCols;
      if (data.color) sheet.color = data.color;
      const index = op.index === undefined ? doc.sheets.length : Math.max(0, Math.min(doc.sheets.length, op.index));
      doc.sheets.splice(index, 0, sheet);
      return { inverse: [{ t: 'removeSheet', sheet: sheet.id }], changed, structural: true, annotated: op };
    }
    case 'removeSheet': {
      const sheet = mustSheet(doc, op.sheet);
      if (doc.sheets.length <= 1) throw new OpError('Das letzte Tabellenblatt kann nicht gelöscht werden');
      const index = doc.sheets.indexOf(sheet);
      doc.sheets.splice(index, 1);
      const rewritten = rewriteFormulas(doc, (raw) => removeSheetFromFormula(raw, sheet.name));
      const { id, name, ...rest } = sheet;
      const inverse: Op[] = [{ t: 'addSheet', sheet: id, name, index, data: rest }, ...restoreOps(rewritten)];
      return { inverse, changed, structural: true, annotated: { ...op, name } };
    }
    case 'renameSheet': {
      const sheet = mustSheet(doc, op.sheet);
      const prev = sheet.name;
      if (prev === op.name) return { inverse: [], changed, structural: false, annotated: { ...op, prev } };
      const other = findSheetByName(doc, op.name);
      if (other && other.id !== sheet.id) throw new OpError(`Ein Tabellenblatt „${op.name}“ existiert bereits`);
      rewriteFormulas(doc, (raw) => renameSheetInFormula(raw, prev, op.name));
      sheet.name = op.name;
      return { inverse: [{ t: 'renameSheet', sheet: sheet.id, name: prev }], changed, structural: true, annotated: { ...op, prev } };
    }
    case 'moveSheet': {
      const sheet = mustSheet(doc, op.sheet);
      const from = doc.sheets.indexOf(sheet);
      const to = Math.max(0, Math.min(doc.sheets.length - 1, op.index));
      doc.sheets.splice(from, 1);
      doc.sheets.splice(to, 0, sheet);
      return { inverse: [{ t: 'moveSheet', sheet: sheet.id, index: from }], changed, structural: true, annotated: op };
    }
  }
}

// ---------------------------------------------------------------- validation

const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const INVALID_SHEET_CHARS = /[[\]:*?/\\]/;

export function validateSheetName(name: unknown): string | null {
  if (typeof name !== 'string' || name.trim() === '') return 'Name darf nicht leer sein';
  if (name.length > 100) return 'Name ist zu lang (max. 100 Zeichen)';
  if (INVALID_SHEET_CHARS.test(name)) return 'Name darf keines der Zeichen [ ] : * ? / \\ enthalten';
  if (name.startsWith("'") || name.endsWith("'")) return 'Name darf nicht mit einem Apostroph beginnen oder enden';
  return null;
}

function isInt(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

function validateStyle(s: unknown, allowNull: boolean): string | null {
  if (s === null) return allowNull ? null : 'Ungültiger Stil';
  if (typeof s !== 'object' || Array.isArray(s)) return 'Ungültiger Stil';
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (v === null || v === undefined) {
      if (!allowNull) return `Ungültiger Wert für ${k}`;
      continue;
    }
    switch (k) {
      case 'b':
      case 'i':
      case 'u':
      case 'st':
      case 'wr':
        if (typeof v !== 'boolean') return `Ungültiger Wert für ${k}`;
        break;
      case 'fc':
      case 'bg':
        if (typeof v !== 'string' || !COLOR_RE.test(v)) return `Ungültige Farbe für ${k}`;
        break;
      case 'ha':
        if (!['left', 'center', 'right'].includes(v as string)) return 'Ungültige Ausrichtung';
        break;
      case 'va':
        if (!['top', 'middle', 'bottom'].includes(v as string)) return 'Ungültige vertikale Ausrichtung';
        break;
      case 'nf':
        if (typeof v !== 'string' || v.length > 255) return 'Ungültiges Zahlenformat';
        break;
      case 'fs':
        if (typeof v !== 'number' || v < 6 || v > 72) return 'Ungültige Schriftgröße';
        break;
      case 'bd':
        if (typeof v !== 'object') return 'Ungültiger Rahmen';
        for (const [side, color] of Object.entries(v as Record<string, unknown>)) {
          if (!['t', 'r', 'b', 'l'].includes(side)) return 'Ungültiger Rahmen';
          if (color !== null && color !== undefined && (typeof color !== 'string' || !COLOR_RE.test(color))) return 'Ungültige Rahmenfarbe';
        }
        break;
      default:
        return `Unbekannte Stileigenschaft ${k}`;
    }
  }
  return null;
}

function validateRect(r: unknown, sheet: SheetData): string | null {
  if (!r || typeof r !== 'object') return 'Ungültiger Bereich';
  const { r1, c1, r2, c2 } = r as Rect;
  if (!isInt(r1, 0, MAX_GRID_ROWS) || !isInt(r2, 0, MAX_GRID_ROWS) || !isInt(c1, 0, MAX_GRID_COLS) || !isInt(c2, 0, MAX_GRID_COLS)) {
    return 'Ungültiger Bereich';
  }
  if (r1 > r2 || c1 > c2) return 'Ungültiger Bereich';
  if (r2 >= Math.max(sheet.rows, 1) + MAX_GRID_ROWS || c2 >= MAX_GRID_COLS) return 'Bereich außerhalb des Tabellenblatts';
  return null;
}

/** Validates an operation against the document. Returns an error message or null. */
export function validateOp(doc: WorkbookData, op: unknown): string | null {
  if (!op || typeof op !== 'object') return 'Ungültige Operation';
  const o = op as Op;
  if (o.t === 'addSheet') {
    if (typeof o.sheet !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(o.sheet)) return 'Ungültige Tabellenblatt-ID';
    if (findSheet(doc, o.sheet)) return 'Tabellenblatt-ID existiert bereits';
    const err = validateSheetName(o.name);
    if (err) return err;
    if (findSheetByName(doc, o.name)) return `Ein Tabellenblatt „${o.name}“ existiert bereits`;
    if (doc.sheets.length >= 200) return 'Zu viele Tabellenblätter';
    if (o.data !== undefined) {
      if (typeof o.data !== 'object' || o.data === null) return 'Ungültige Blattdaten';
      if (o.data.rows !== undefined && !isInt(o.data.rows, 1, MAX_GRID_ROWS)) return 'Ungültige Zeilenanzahl';
      if (o.data.cols !== undefined && !isInt(o.data.cols, 1, MAX_GRID_COLS)) return 'Ungültige Spaltenanzahl';
      if (o.data.cells !== undefined && (typeof o.data.cells !== 'object' || Object.keys(o.data.cells).length > MAX_CELLS_PER_OP)) {
        return 'Ungültige Zellen';
      }
    }
    return null;
  }
  if (typeof (o as { sheet?: unknown }).sheet !== 'string') return 'Tabellenblatt fehlt';
  const sheet = findSheet(doc, o.sheet);
  if (!sheet) return 'Tabellenblatt existiert nicht';
  switch (o.t) {
    case 'set': {
      if (!Array.isArray(o.cells) || o.cells.length === 0) return 'Keine Zellen angegeben';
      if (o.cells.length > MAX_CELLS_PER_OP) return 'Zu viele Zellen in einer Operation';
      for (const p of o.cells) {
        if (!p || !isInt(p.r, 0, MAX_GRID_ROWS - 1) || !isInt(p.c, 0, MAX_GRID_COLS - 1)) return 'Ungültige Zellposition';
        if (p.v !== undefined && p.v !== null && (typeof p.v !== 'string' || p.v.length > MAX_CELL_LENGTH)) return 'Ungültiger Zellinhalt';
        if (p.s !== undefined) {
          const e = validateStyle(p.s, true);
          if (e) return e;
        }
      }
      return null;
    }
    case 'style': {
      const e = validateRect(o.range, sheet);
      if (e) return e;
      const size = (o.range.r2 - o.range.r1 + 1) * (o.range.c2 - o.range.c1 + 1);
      if (size > MAX_STYLE_RANGE) return 'Bereich zu groß';
      return validateStyle(o.patch, true);
    }
    case 'clear':
      if (!['all', 'values', 'formats'].includes(o.what)) return 'Ungültige Löschart';
      return validateRect(o.range, sheet);
    case 'insertRows':
    case 'insertCols': {
      const max = o.t === 'insertRows' ? MAX_GRID_ROWS : MAX_GRID_COLS;
      const size = o.t === 'insertRows' ? sheet.rows : sheet.cols;
      if (!isInt(o.at, 0, size) || !isInt(o.count, 1, 10_000)) return 'Ungültige Position oder Anzahl';
      if (size + o.count > max) return o.t === 'insertRows' ? 'Maximale Zeilenanzahl erreicht' : 'Maximale Spaltenanzahl erreicht';
      return null;
    }
    case 'deleteRows':
    case 'deleteCols': {
      const size = o.t === 'deleteRows' ? sheet.rows : sheet.cols;
      if (!isInt(o.at, 0, size - 1) || !isInt(o.count, 1, size)) return 'Ungültige Position oder Anzahl';
      if (o.count >= size && o.at === 0) return 'Es muss mindestens eine Zeile/Spalte übrig bleiben';
      return null;
    }
    case 'colWidth':
      if (!isInt(o.col, 0, MAX_GRID_COLS - 1)) return 'Ungültige Spalte';
      if (o.count !== undefined && !isInt(o.count, 1, MAX_GRID_COLS)) return 'Ungültige Anzahl';
      if (o.width !== null && !(typeof o.width === 'number' && o.width >= 16 && o.width <= 2000)) return 'Ungültige Breite';
      return null;
    case 'rowHeight':
      if (!isInt(o.row, 0, MAX_GRID_ROWS - 1)) return 'Ungültige Zeile';
      if (o.count !== undefined && !isInt(o.count, 1, MAX_GRID_ROWS)) return 'Ungültige Anzahl';
      if (o.height !== null && !(typeof o.height === 'number' && o.height >= 12 && o.height <= 1000)) return 'Ungültige Höhe';
      return null;
    case 'gridSize':
      if (o.rows !== undefined && !isInt(o.rows, 1, MAX_GRID_ROWS)) return 'Ungültige Zeilenanzahl';
      if (o.cols !== undefined && !isInt(o.cols, 1, MAX_GRID_COLS)) return 'Ungültige Spaltenanzahl';
      return null;
    case 'freeze':
      if (!isInt(o.rows, 0, 100) || !isInt(o.cols, 0, 50)) return 'Ungültige Fixierung';
      return null;
    case 'sheetColor':
      if (o.color !== null && (typeof o.color !== 'string' || !COLOR_RE.test(o.color))) return 'Ungültige Farbe';
      return null;
    case 'removeSheet':
      if (doc.sheets.length <= 1) return 'Das letzte Tabellenblatt kann nicht gelöscht werden';
      return null;
    case 'renameSheet': {
      const e = validateSheetName(o.name);
      if (e) return e;
      const other = findSheetByName(doc, o.name);
      if (other && other.id !== sheet.id) return `Ein Tabellenblatt „${o.name}“ existiert bereits`;
      return null;
    }
    case 'moveSheet':
      if (!isInt(o.index, 0, doc.sheets.length - 1)) return 'Ungültige Position';
      return null;
    default:
      return 'Unbekannte Operation';
  }
}

// ---------------------------------------------------------------- transformation (collaboration)

function transformRect(rect: Rect, axis: 'row' | 'col', change: Pick<StructureChange, 'kind' | 'at' | 'count'>): Rect | null {
  if (axis === 'row') {
    const r = transformInterval(rect.r1, rect.r2, change);
    return r ? { ...rect, r1: r[0], r2: r[1] } : null;
  }
  const c = transformInterval(rect.c1, rect.c2, change);
  return c ? { ...rect, c1: c[0], c2: c[1] } : null;
}

function rewritePatchFormulas(op: Extract<Op, { t: 'set' }>, fn: (raw: string) => string): Extract<Op, { t: 'set' }> {
  let changed = false;
  const cells = op.cells.map((p) => {
    if (typeof p.v !== 'string' || !isFormulaRaw(p.v)) return p;
    const v = fn(p.v);
    if (v === p.v) return p;
    changed = true;
    return { ...p, v };
  });
  return changed ? { ...op, cells } : op;
}

/**
 * Rebases `op` (created without knowledge of `against`) so that it can be
 * applied after `against`. Returns null if the operation became void.
 * `against` must be the annotated operation returned by applyOp.
 */
export function transformOp(op: Op, against: Op): Op | null {
  switch (against.t) {
    case 'insertRows':
    case 'deleteRows':
    case 'insertCols':
    case 'deleteCols': {
      const axis = against.t === 'insertRows' || against.t === 'deleteRows' ? 'row' : 'col';
      const kind = against.t === 'insertRows' || against.t === 'insertCols' ? 'insert' : 'delete';
      const change: StructureChange = {
        sheetId: against.sheet,
        sheetName: against.name ?? '',
        axis,
        kind,
        at: against.at,
        count: against.count,
      };
      const same = op.sheet === against.sheet;
      switch (op.t) {
        case 'set': {
          let next = rewritePatchFormulas(op, (raw) => adjustFormulaForStructure(raw, op.sheet, change));
          if (same) {
            const cells: CellPatch[] = [];
            for (const p of next.cells) {
              const idx = transformIndex(axis === 'row' ? p.r : p.c, change);
              if (idx === null) continue;
              cells.push(axis === 'row' ? { ...p, r: idx } : { ...p, c: idx });
            }
            if (cells.length === 0) return null;
            next = { ...next, cells };
          }
          return next;
        }
        case 'style':
        case 'clear': {
          if (!same) return op;
          const range = transformRect(op.range, axis, change);
          return range ? { ...op, range } : null;
        }
        case 'insertRows':
        case 'deleteRows':
        case 'insertCols':
        case 'deleteCols': {
          if (!same) return op;
          const opAxis = op.t === 'insertRows' || op.t === 'deleteRows' ? 'row' : 'col';
          if (opAxis !== axis) return op;
          const opInsert = op.t === 'insertRows' || op.t === 'insertCols';
          const a = op.at;
          const n = op.count;
          const b = against.at;
          const m = against.count;
          if (opInsert) {
            if (kind === 'insert') return { ...op, at: a >= b ? a + m : a };
            if (a <= b) return op;
            if (a >= b + m) return { ...op, at: a - m };
            return { ...op, at: b };
          }
          if (kind === 'insert') {
            if (b <= a) return { ...op, at: a + m };
            if (b >= a + n) return op;
            return { ...op, count: n + m };
          }
          if (a + n <= b) return op;
          if (a >= b + m) return { ...op, at: a - m };
          const overlap = Math.min(a + n, b + m) - Math.max(a, b);
          const count = n - overlap;
          if (count <= 0) return null;
          return { ...op, at: a < b ? a : b, count };
        }
        case 'colWidth': {
          if (!same || axis !== 'col') return op;
          const idx = transformIndex(op.col, change);
          return idx === null ? null : { ...op, col: idx };
        }
        case 'rowHeight': {
          if (!same || axis !== 'row') return op;
          const idx = transformIndex(op.row, change);
          return idx === null ? null : { ...op, row: idx };
        }
        default:
          return op;
      }
    }
    case 'renameSheet': {
      if (!against.prev || against.prev === against.name) return op;
      if (op.t === 'set') return rewritePatchFormulas(op, (raw) => renameSheetInFormula(raw, against.prev!, against.name));
      return op;
    }
    case 'removeSheet': {
      if (op.sheet === against.sheet) return null;
      if (op.t === 'set' && against.name) return rewritePatchFormulas(op, (raw) => removeSheetFromFormula(raw, against.name!));
      return op;
    }
    default:
      return op;
  }
}

/** Fixes harmless conflicts before validation (e.g. duplicate sheet names from concurrent adds). */
export function normalizeOp(doc: WorkbookData, op: Op): Op {
  if (op.t === 'addSheet' && typeof op.name === 'string' && findSheetByName(doc, op.name)) {
    return { ...op, name: uniqueSheetName(doc, op.name) };
  }
  return op;
}

/** Number of rows/cols that contain data (for exports, full column refs, etc.). */
export function usedBounds(sheet: SheetData): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const [key, cell] of Object.entries(sheet.cells)) {
    if (cell.v === undefined) continue;
    const [r, c] = parseCellKey(key);
    if (r + 1 > rows) rows = r + 1;
    if (c + 1 > cols) cols = c + 1;
  }
  return { rows, cols };
}
