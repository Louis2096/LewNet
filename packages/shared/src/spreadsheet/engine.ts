/**
 * Calculation engine: keeps parsed formulas, a dependency graph and computed
 * values for a WorkbookData document. Recalculation is incremental: only
 * dependents of changed cells are recomputed. Evaluation order is derived
 * from the static dependency graph using an iterative DFS (no deep recursion),
 * circular references produce #CIRC!.
 */
import { cellKey, MAX_COLS, MAX_ROWS, parseCellKey } from './address';
import { walk, type Node } from './ast';
import type { SheetData, WorkbookData } from './document';
import { evaluate, isVolatile } from './evaluator';
import type { Locale } from './format';
import { isFormulaRaw, rawToLiteral } from './input';
import { ParseError, parseFormula } from './parser';
import type { EvalEnv } from './types';
import { ERR, FormulaError, isMatrix, setTextLocale, type Matrix, type Scalar, type Value } from './values';

const CLEAN = 0;
const DIRTY = 1;
const VISITING = 2;

interface RangeDep {
  sheetId: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  /** global key of the dependent formula */
  key: string;
}

interface FormulaCell {
  key: string;
  sheetId: string;
  row: number;
  col: number;
  raw: string;
  ast: Node | null;
  parseError?: string;
  cellDeps: string[];
  rangeDeps: RangeDep[];
  volatile: boolean;
  state: number;
  cycle: boolean;
  value: Scalar;
}

export interface EngineOptions {
  locale?: Locale;
  now?: () => Date;
  random?: () => number;
}

export function globalKey(sheetId: string, row: number, col: number): string {
  return `${sheetId}!${row}:${col}`;
}

function parseGlobalKey(key: string): [string, number, number] {
  const i = key.lastIndexOf('!');
  const [r, c] = parseCellKey(key.slice(i + 1));
  return [key.slice(0, i), r, c];
}

function lowerBound(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function toCellValue(v: Value): Scalar {
  if (isMatrix(v)) {
    const x = v[0]?.[0];
    return x === undefined || x === null ? 0 : x;
  }
  return v === null ? 0 : v;
}

class CellEnv implements EvalEnv {
  constructor(
    private readonly engine: CalcEngine,
    public sheetId: string,
    public row: number,
    public col: number,
  ) {}
  get locale(): Locale {
    return this.engine.locale;
  }
  resolveSheet(name: string): string | undefined {
    return this.engine.sheetIdByName(name);
  }
  getValue(sheetId: string, row: number, col: number): Scalar {
    return this.engine.getValue(sheetId, row, col);
  }
  getRange(sheetId: string, r1: number, c1: number, r2: number, c2: number): Matrix {
    return this.engine.getRange(sheetId, r1, c1, r2, c2);
  }
  getUsedBounds(sheetId: string): { rows: number; cols: number } {
    return this.engine.usedBounds(sheetId);
  }
  isFormula(sheetId: string, row: number, col: number): boolean {
    return this.engine.isFormula(sheetId, row, col);
  }
  now(): Date {
    return this.engine.now();
  }
  random(): number {
    return this.engine.random();
  }
}

export class CalcEngine {
  locale: Locale;
  readonly now: () => Date;
  readonly random: () => number;
  private doc: WorkbookData;
  private sheets = new Map<string, SheetData>();
  private sheetNames = new Map<string, string>();
  private formulas = new Map<string, FormulaCell>();
  private cellDependents = new Map<string, Set<string>>();
  private rangeDependents = new Map<string, RangeDep[]>();
  /** sheetId -> col -> sorted formula rows */
  private formulaIndex = new Map<string, Map<number, number[]>>();
  private volatileKeys = new Set<string>();
  private bounds = new Map<string, { rows: number; cols: number }>();

  constructor(doc: WorkbookData, options: EngineOptions = {}) {
    this.doc = doc;
    this.locale = options.locale ?? doc.locale ?? 'de';
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.rebuild();
  }

  /** Replaces the document and recalculates everything. */
  setDocument(doc: WorkbookData): void {
    this.doc = doc;
    this.rebuild();
  }

  sheetIdByName(name: string): string | undefined {
    return this.sheetNames.get(name.toLowerCase());
  }

  isFormula(sheetId: string, row: number, col: number): boolean {
    return this.formulas.has(globalKey(sheetId, row, col));
  }

  usedBounds(sheetId: string): { rows: number; cols: number } {
    let b = this.bounds.get(sheetId);
    if (!b) {
      b = { rows: 0, cols: 0 };
      const sheet = this.sheets.get(sheetId);
      if (sheet) {
        for (const [key, cell] of Object.entries(sheet.cells)) {
          if (cell.v === undefined) continue;
          const [r, c] = parseCellKey(key);
          if (r + 1 > b.rows) b.rows = r + 1;
          if (c + 1 > b.cols) b.cols = c + 1;
        }
      }
      this.bounds.set(sheetId, b);
    }
    return b;
  }

  /** Full rebuild of the dependency graph and all values. */
  rebuild(): void {
    this.sheets.clear();
    this.sheetNames.clear();
    this.formulas.clear();
    this.cellDependents.clear();
    this.rangeDependents.clear();
    this.formulaIndex.clear();
    this.volatileKeys.clear();
    this.bounds.clear();
    for (const sheet of this.doc.sheets) {
      this.sheets.set(sheet.id, sheet);
      this.sheetNames.set(sheet.name.toLowerCase(), sheet.id);
    }
    const all: FormulaCell[] = [];
    for (const sheet of this.doc.sheets) {
      const entries = Object.entries(sheet.cells)
        .filter(([, cell]) => isFormulaRaw(cell.v))
        .map(([key, cell]) => {
          const [r, c] = parseCellKey(key);
          return { r, c, raw: cell.v as string };
        })
        .sort((a, b) => a.c - b.c || a.r - b.r);
      for (const e of entries) all.push(this.register(sheet.id, e.r, e.c, e.raw));
    }
    for (const f of all) f.state = DIRTY;
    for (const f of all) this.compute(f);
  }

  /**
   * Updates the given cells (whose raw values changed in the document) and
   * recalculates their dependents. Returns the global keys of recomputed formulas.
   */
  update(changed: Map<string, Iterable<string>>): string[] {
    const roots: string[] = [];
    for (const [sheetId, keys] of changed) {
      this.bounds.delete(sheetId);
      for (const key of keys) roots.push(`${sheetId}!${key}`);
    }
    if (roots.length > 20_000) {
      this.rebuild();
      return [];
    }
    for (const gk of roots) {
      const [sheetId, r, c] = parseGlobalKey(gk);
      const sheet = this.sheets.get(sheetId);
      const raw = sheet?.cells[cellKey(r, c)]?.v;
      const existing = this.formulas.get(gk);
      if (isFormulaRaw(raw)) {
        if (!existing || existing.raw !== raw) this.register(sheetId, r, c, raw);
      } else if (existing) {
        this.unregister(gk);
      }
    }
    return this.recalculate([...roots, ...this.volatileKeys]);
  }

  /** Recalculates volatile formulas (NOW, TODAY, RAND, …) and their dependents. */
  recalcVolatile(): string[] {
    if (this.volatileKeys.size === 0) return [];
    return this.recalculate([...this.volatileKeys]);
  }

  private recalculate(roots: string[]): string[] {
    const order = this.markDirty(roots);
    for (const f of order) this.compute(f);
    return order.map((f) => f.key);
  }

  getValue(sheetId: string, row: number, col: number): Scalar {
    const f = this.formulas.get(globalKey(sheetId, row, col));
    if (f) {
      if (f.state === VISITING) return ERR.CIRC;
      if (f.state === DIRTY) this.compute(f);
      return f.value;
    }
    const sheet = this.sheets.get(sheetId);
    if (!sheet) return ERR.REF;
    return rawToLiteral(sheet.cells[cellKey(row, col)]?.v);
  }

  getRange(sheetId: string, r1: number, c1: number, r2: number, c2: number): Matrix {
    if (!this.sheets.has(sheetId)) return [[ERR.REF]];
    const rows = Math.min(r2, MAX_ROWS - 1) - r1 + 1;
    const cols = Math.min(c2, MAX_COLS - 1) - c1 + 1;
    if (rows * cols > 5_000_000) return [[new FormulaError('#NUM!', 'Bereich zu groß')]];
    const out: Matrix = new Array(Math.max(rows, 0));
    for (let r = 0; r < rows; r++) {
      const row: Scalar[] = new Array(cols);
      for (let c = 0; c < cols; c++) row[c] = this.getValue(sheetId, r1 + r, c1 + c);
      out[r] = row;
    }
    return out;
  }

  /** Parse error or error message of the computed value, for tooltips. */
  getErrorMessage(sheetId: string, row: number, col: number): string | undefined {
    const f = this.formulas.get(globalKey(sheetId, row, col));
    if (!f) return undefined;
    if (f.parseError) return f.parseError;
    if (f.cycle) return 'Zirkelbezug';
    return f.value instanceof FormulaError ? f.value.message : undefined;
  }

  /** Evaluates a formula in the context of a cell without storing it. */
  evaluateFormula(formula: string, sheetId: string, row = 0, col = 0): Scalar {
    setTextLocale(this.locale);
    try {
      const ast = parseFormula(formula);
      return toCellValue(evaluate(ast, new CellEnv(this, sheetId, row, col)));
    } catch (e) {
      if (e instanceof ParseError) return new FormulaError('#ERROR!', e.message);
      throw e;
    }
  }

  // ---------------------------------------------------------------- graph maintenance

  private register(sheetId: string, row: number, col: number, raw: string): FormulaCell {
    const key = globalKey(sheetId, row, col);
    this.unregister(key);
    const f: FormulaCell = {
      key,
      sheetId,
      row,
      col,
      raw,
      ast: null,
      cellDeps: [],
      rangeDeps: [],
      volatile: false,
      state: DIRTY,
      cycle: false,
      value: null,
    };
    try {
      f.ast = parseFormula(raw);
    } catch (e) {
      f.parseError = e instanceof Error ? e.message : String(e);
    }
    if (f.ast) {
      const seen = new Set<string>();
      walk(f.ast, (n) => {
        if (n.type === 'ref') {
          const sid = n.sheet === undefined ? sheetId : this.sheetIdByName(n.sheet);
          if (!sid) return;
          const dep = globalKey(sid, n.ref.row, n.ref.col);
          if (!seen.has(dep)) {
            seen.add(dep);
            f.cellDeps.push(dep);
          }
        } else if (n.type === 'range') {
          const sid = n.sheet === undefined ? sheetId : this.sheetIdByName(n.sheet);
          if (!sid) return;
          const rd: RangeDep = {
            sheetId: sid,
            r1: n.kind === 'cols' ? 0 : n.start.row,
            r2: n.kind === 'cols' ? MAX_ROWS - 1 : n.end.row,
            c1: n.kind === 'rows' ? 0 : n.start.col,
            c2: n.kind === 'rows' ? MAX_COLS - 1 : n.end.col,
            key,
          };
          f.rangeDeps.push(rd);
        }
      });
      f.volatile = isVolatile(f.ast);
    }
    this.formulas.set(key, f);
    for (const dep of f.cellDeps) {
      let set = this.cellDependents.get(dep);
      if (!set) this.cellDependents.set(dep, (set = new Set()));
      set.add(key);
    }
    for (const rd of f.rangeDeps) {
      let list = this.rangeDependents.get(rd.sheetId);
      if (!list) this.rangeDependents.set(rd.sheetId, (list = []));
      list.push(rd);
    }
    if (f.volatile) this.volatileKeys.add(key);
    let cols = this.formulaIndex.get(sheetId);
    if (!cols) this.formulaIndex.set(sheetId, (cols = new Map()));
    let rows = cols.get(col);
    if (!rows) cols.set(col, (rows = []));
    const pos = lowerBound(rows, row);
    if (rows[pos] !== row) rows.splice(pos, 0, row);
    return f;
  }

  private unregister(key: string): void {
    const f = this.formulas.get(key);
    if (!f) return;
    this.formulas.delete(key);
    for (const dep of f.cellDeps) {
      const set = this.cellDependents.get(dep);
      if (set) {
        set.delete(key);
        if (set.size === 0) this.cellDependents.delete(dep);
      }
    }
    for (const rd of f.rangeDeps) {
      const list = this.rangeDependents.get(rd.sheetId);
      if (list) {
        const i = list.indexOf(rd);
        if (i >= 0) list.splice(i, 1);
      }
    }
    this.volatileKeys.delete(key);
    const rows = this.formulaIndex.get(f.sheetId)?.get(f.col);
    if (rows) {
      const pos = lowerBound(rows, f.row);
      if (rows[pos] === f.row) rows.splice(pos, 1);
    }
  }

  /** Marks all transitive dependents of the given cells dirty (BFS order). */
  private markDirty(roots: string[]): FormulaCell[] {
    const order: FormulaCell[] = [];
    const visited = new Set<string>();
    const queue: string[] = [];
    for (const r of roots) {
      if (!visited.has(r)) {
        visited.add(r);
        queue.push(r);
      }
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const k = queue[qi]!;
      const f = this.formulas.get(k);
      if (f) {
        f.state = DIRTY;
        f.cycle = false;
        order.push(f);
      }
      const deps = this.cellDependents.get(k);
      if (deps) {
        for (const d of deps) {
          if (!visited.has(d)) {
            visited.add(d);
            queue.push(d);
          }
        }
      }
      const [sheetId, r, c] = parseGlobalKey(k);
      const ranges = this.rangeDependents.get(sheetId);
      if (ranges) {
        for (const rd of ranges) {
          if (r >= rd.r1 && r <= rd.r2 && c >= rd.c1 && c <= rd.c2 && !visited.has(rd.key)) {
            visited.add(rd.key);
            queue.push(rd.key);
          }
        }
      }
    }
    return order;
  }

  private forEachPrecedent(f: FormulaCell, cb: (p: FormulaCell) => void): void {
    for (const k of f.cellDeps) {
      const p = this.formulas.get(k);
      if (p) cb(p);
    }
    for (const rd of f.rangeDeps) {
      const cols = this.formulaIndex.get(rd.sheetId);
      if (!cols) continue;
      for (const [col, rows] of cols) {
        if (col < rd.c1 || col > rd.c2) continue;
        for (let i = lowerBound(rows, rd.r1); i < rows.length && rows[i]! <= rd.r2; i++) {
          const p = this.formulas.get(globalKey(rd.sheetId, rows[i]!, col));
          if (p) cb(p);
        }
      }
    }
  }

  private compute(start: FormulaCell): void {
    if (start.state === CLEAN) return;
    setTextLocale(this.locale);
    const stack: FormulaCell[] = [start];
    while (stack.length) {
      const f = stack[stack.length - 1]!;
      if (f.state === CLEAN) {
        stack.pop();
        continue;
      }
      if (f.state === DIRTY) {
        f.state = VISITING;
        this.forEachPrecedent(f, (p) => {
          if (p.state === DIRTY) stack.push(p);
          else if (p.state === VISITING) {
            // cycle: mark every visiting cell on the stack from p upwards
            const from = stack.lastIndexOf(p);
            for (let i = Math.max(0, from); i < stack.length; i++) {
              if (stack[i]!.state === VISITING) stack[i]!.cycle = true;
            }
            p.cycle = true;
          }
        });
        continue;
      }
      // VISITING: all precedents are done
      stack.pop();
      if (f.cycle) {
        f.value = ERR.CIRC;
      } else if (!f.ast) {
        f.value = new FormulaError('#ERROR!', f.parseError);
      } else {
        f.value = toCellValue(evaluate(f.ast, new CellEnv(this, f.sheetId, f.row, f.col)));
      }
      f.state = CLEAN;
    }
  }
}
