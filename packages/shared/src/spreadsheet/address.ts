/** A1-notation helpers. Rows and columns are zero-based internally. */

export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

export interface CellRef {
  row: number;
  col: number;
  rowAbs: boolean;
  colAbs: boolean;
}

/** Inclusive, normalized rectangle (r1 <= r2, c1 <= c2). */
export interface Rect {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export function colName(col: number): string {
  let s = '';
  let n = col + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function colIndex(name: string): number {
  let n = 0;
  const up = name.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    const code = up.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

export function a1(row: number, col: number): string {
  return `${colName(col)}${row + 1}`;
}

const CELL_RE = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})$/;
const COL_RE = /^(\$?)([A-Za-z]{1,3})$/;
const ROW_RE = /^(\$?)([0-9]{1,7})$/;

export function parseCellRef(s: string): CellRef | null {
  const m = CELL_RE.exec(s);
  if (!m) return null;
  const col = colIndex(m[2]!);
  const row = Number(m[4]) - 1;
  if (col < 0 || col >= MAX_COLS || row < 0 || row >= MAX_ROWS) return null;
  return { row, col, colAbs: m[1] === '$', rowAbs: m[3] === '$' };
}

export function parseColRef(s: string): { col: number; abs: boolean } | null {
  const m = COL_RE.exec(s);
  if (!m) return null;
  const col = colIndex(m[2]!);
  if (col < 0 || col >= MAX_COLS) return null;
  return { col, abs: m[1] === '$' };
}

export function parseRowRef(s: string): { row: number; abs: boolean } | null {
  const m = ROW_RE.exec(s);
  if (!m) return null;
  const row = Number(m[2]) - 1;
  if (row < 0 || row >= MAX_ROWS) return null;
  return { row, abs: m[1] === '$' };
}

export function formatCellRef(ref: CellRef): string {
  return `${ref.colAbs ? '$' : ''}${colName(ref.col)}${ref.rowAbs ? '$' : ''}${ref.row + 1}`;
}

export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export function parseCellKey(key: string): [number, number] {
  const i = key.indexOf(':');
  return [Number(key.slice(0, i)), Number(key.slice(i + 1))];
}

export function normalizeRect(r1: number, c1: number, r2: number, c2: number): Rect {
  return {
    r1: Math.min(r1, r2),
    c1: Math.min(c1, c2),
    r2: Math.max(r1, r2),
    c2: Math.max(c1, c2),
  };
}

export function rectContains(rect: Rect, row: number, col: number): boolean {
  return row >= rect.r1 && row <= rect.r2 && col >= rect.c1 && col <= rect.c2;
}

export function rectSize(rect: Rect): number {
  return (rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1);
}

/** Parses "A1" or "A1:C3" (no sheet prefix) into a rectangle. */
export function parseRect(s: string): Rect | null {
  const parts = s.trim().split(':');
  if (parts.length === 1) {
    const c = parseCellRef(parts[0]!);
    return c ? { r1: c.row, c1: c.col, r2: c.row, c2: c.col } : null;
  }
  if (parts.length !== 2) return null;
  const a = parseCellRef(parts[0]!);
  const b = parseCellRef(parts[1]!);
  if (!a || !b) return null;
  return normalizeRect(a.row, a.col, b.row, b.col);
}

export function rectToA1(rect: Rect): string {
  const start = a1(rect.r1, rect.c1);
  if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return start;
  return `${start}:${a1(rect.r2, rect.c2)}`;
}

const PLAIN_SHEET_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** Quotes a sheet name for use in formulas if necessary. */
export function quoteSheetName(name: string): string {
  if (PLAIN_SHEET_RE.test(name) && !CELL_RE.test(name) && !/^(TRUE|FALSE)$/i.test(name)) {
    return name;
  }
  return `'${name.replace(/'/g, "''")}'`;
}
