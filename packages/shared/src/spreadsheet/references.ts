/**
 * Formula reference rewriting: copy/paste offsets, row/column insertion and
 * deletion, sheet renames and removals.
 */
import { MAX_COLS, MAX_ROWS, parseCellRef, parseColRef, parseRowRef } from './address';
import { mapNode, printFormula, type Node, type RangeEnd } from './ast';
import { parseFormula } from './parser';
import { tokenize } from './tokenizer';

type RefNode = Extract<Node, { type: 'ref' }>;
type RangeNode = Extract<Node, { type: 'range' }>;

const REF_ERROR: Node = { type: 'err', code: '#REF!' };

/**
 * Parses `raw`, maps reference nodes with `fn` and prints the formula again.
 * Returns the original text when nothing changed or the formula is invalid.
 */
export function rewriteReferences(raw: string, fn: (node: RefNode | RangeNode) => Node): string {
  if (!raw.startsWith('=')) return raw;
  let ast: Node;
  try {
    ast = parseFormula(raw);
  } catch {
    return raw;
  }
  let changed = false;
  const out = mapNode(ast, (n) => {
    if (n.type !== 'ref' && n.type !== 'range') return n;
    const r = fn(n);
    if (r !== n) changed = true;
    return r;
  });
  return changed ? printFormula(out) : raw;
}

// ---------------------------------------------------------------- copy / fill

/** Shifts relative references by the given offset (used for copy/paste and fill). */
export function shiftFormula(raw: string, dRow: number, dCol: number): string {
  if (dRow === 0 && dCol === 0) return raw;
  return rewriteReferences(raw, (n) => {
    if (n.type === 'ref') {
      const row = n.ref.rowAbs ? n.ref.row : n.ref.row + dRow;
      const col = n.ref.colAbs ? n.ref.col : n.ref.col + dCol;
      if (row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return REF_ERROR;
      if (row === n.ref.row && col === n.ref.col) return n;
      return { ...n, ref: { ...n.ref, row, col } };
    }
    const shiftEnd = (e: RangeEnd): RangeEnd | null => {
      const row = n.kind === 'cols' || e.rowAbs ? e.row : e.row + dRow;
      const col = n.kind === 'rows' || e.colAbs ? e.col : e.col + dCol;
      if (row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return null;
      return { ...e, row, col };
    };
    const start = shiftEnd(n.start);
    const end = shiftEnd(n.end);
    if (!start || !end) return REF_ERROR;
    if (start.row === n.start.row && start.col === n.start.col && end.row === n.end.row && end.col === n.end.col) return n;
    return { ...n, start, end };
  });
}

// ---------------------------------------------------------------- structure changes

export interface StructureChange {
  /** Affected sheet. */
  sheetId: string;
  /** Name of the affected sheet at the time of the change. */
  sheetName: string;
  axis: 'row' | 'col';
  kind: 'insert' | 'delete';
  at: number;
  count: number;
}

function sameSheetName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0 || a.toLowerCase() === b.toLowerCase();
}

function targetsSheet(sheet: string | undefined, formulaSheetId: string, change: { sheetId: string; sheetName: string }): boolean {
  if (sheet === undefined) return formulaSheetId === change.sheetId;
  return sameSheetName(sheet, change.sheetName);
}

export function transformIndex(i: number, change: Pick<StructureChange, 'kind' | 'at' | 'count'>): number | null {
  if (change.kind === 'insert') return i >= change.at ? i + change.count : i;
  if (i < change.at) return i;
  if (i >= change.at + change.count) return i - change.count;
  return null;
}

export function transformInterval(a: number, b: number, change: Pick<StructureChange, 'kind' | 'at' | 'count'>): [number, number] | null {
  const { at, count } = change;
  if (change.kind === 'insert') return [a >= at ? a + count : a, b >= at ? b + count : b];
  const end = at + count - 1;
  if (b < at) return [a, b];
  if (a > end) return [a - count, b - count];
  const na = a < at ? a : at;
  const nb = b > end ? b - count : at - 1;
  if (nb < na) return null;
  return [na, nb];
}

/** Adjusts references of a formula located on sheet `formulaSheetId` for a row/column change. */
export function adjustFormulaForStructure(raw: string, formulaSheetId: string, change: StructureChange): string {
  const limit = change.axis === 'row' ? MAX_ROWS : MAX_COLS;
  return rewriteReferences(raw, (n) => {
    if (!targetsSheet(n.sheet, formulaSheetId, change)) return n;
    if (n.type === 'ref') {
      const cur = change.axis === 'row' ? n.ref.row : n.ref.col;
      const next = transformIndex(cur, change);
      if (next === null || next >= limit) return REF_ERROR;
      if (next === cur) return n;
      return { ...n, ref: change.axis === 'row' ? { ...n.ref, row: next } : { ...n.ref, col: next } };
    }
    if ((n.kind === 'cols' && change.axis === 'row') || (n.kind === 'rows' && change.axis === 'col')) return n;
    const a = change.axis === 'row' ? n.start.row : n.start.col;
    const b = change.axis === 'row' ? n.end.row : n.end.col;
    const res = transformInterval(a, b, change);
    if (!res) return REF_ERROR;
    const [na, nb] = res;
    if (nb >= limit) return REF_ERROR;
    if (na === a && nb === b) return n;
    if (change.axis === 'row') return { ...n, start: { ...n.start, row: na }, end: { ...n.end, row: nb } };
    return { ...n, start: { ...n.start, col: na }, end: { ...n.end, col: nb } };
  });
}

// ---------------------------------------------------------------- sheets

export function renameSheetInFormula(raw: string, oldName: string, newName: string): string {
  return rewriteReferences(raw, (n) => {
    if (n.sheet === undefined || !sameSheetName(n.sheet, oldName)) return n;
    return { ...n, sheet: newName };
  });
}

export function removeSheetFromFormula(raw: string, name: string): string {
  return rewriteReferences(raw, (n) => {
    if (n.sheet === undefined || !sameSheetName(n.sheet, name)) return n;
    return REF_ERROR;
  });
}

// ---------------------------------------------------------------- reference extraction (UI)

export interface FormulaReference {
  sheet?: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  /** Offsets in the formula text. */
  start: number;
  end: number;
}

/**
 * Extracts cell and range references from (possibly incomplete) formula text
 * using the tokenizer, e.g. for highlighting references while editing.
 */
export function extractReferences(text: string): FormulaReference[] {
  if (!text.startsWith('=')) return [];
  const tokens = tokenize(text.slice(1), { offset: 1 });
  const out: FormulaReference[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let t = tokens[i]!;
    let sheet: string | undefined;
    const start = t.start;
    if (t.type === 'sheet') {
      sheet = t.value;
      const nxt = tokens[i + 1];
      if (!nxt) break;
      i++;
      t = nxt;
    }
    if (t.type !== 'ident' && t.type !== 'number') continue;
    if (tokens[i + 1]?.type === 'lparen') continue;
    const colon = tokens[i + 1]?.type === 'colon' ? tokens[i + 2] : undefined;
    const cell = t.type === 'ident' ? parseCellRef(t.value) : null;
    if (cell) {
      const cell2 = colon && colon.type === 'ident' ? parseCellRef(colon.value) : null;
      if (cell2) {
        out.push({
          sheet,
          r1: Math.min(cell.row, cell2.row),
          c1: Math.min(cell.col, cell2.col),
          r2: Math.max(cell.row, cell2.row),
          c2: Math.max(cell.col, cell2.col),
          start,
          end: colon!.end,
        });
        i += 2;
      } else {
        out.push({ sheet, r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col, start, end: t.end });
      }
      continue;
    }
    const col = t.type === 'ident' ? parseColRef(t.value) : null;
    const col2 = col && colon && colon.type === 'ident' ? parseColRef(colon.value) : null;
    if (col && col2) {
      out.push({ sheet, r1: 0, c1: Math.min(col.col, col2.col), r2: MAX_ROWS - 1, c2: Math.max(col.col, col2.col), start, end: colon!.end });
      i += 2;
      continue;
    }
    const row = /^\$?\d+$/.test(t.value) ? parseRowRef(t.value) : null;
    const row2 = row && colon && /^\$?\d+$/.test(colon.value) ? parseRowRef(colon.value) : null;
    if (row && row2) {
      out.push({ sheet, r1: Math.min(row.row, row2.row), c1: 0, r2: Math.max(row.row, row2.row), c2: MAX_COLS - 1, start, end: colon!.end });
      i += 2;
    }
  }
  return out;
}
