/**
 * Value model of the formula engine.
 *
 * A cell value is a `Scalar`. Ranges and array results are `Matrix` (row-major 2D array).
 * Errors are represented by `FormulaError` instances. Inside function implementations
 * errors may be thrown; the evaluator converts them back into values.
 */

export type ErrorCode =
  | '#NULL!'
  | '#DIV/0!'
  | '#VALUE!'
  | '#REF!'
  | '#NAME?'
  | '#NUM!'
  | '#N/A'
  | '#CIRC!'
  | '#ERROR!'
  | '#CALC!'
  | '#SPILL!';

export const ERROR_CODES: readonly ErrorCode[] = [
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#CIRC!',
  '#ERROR!',
  '#CALC!',
  '#SPILL!',
];

export class FormulaError {
  readonly code: ErrorCode;
  readonly message?: string;
  constructor(code: ErrorCode, message?: string) {
    this.code = code;
    this.message = message;
  }
  toString(): string {
    return this.code;
  }
}

export const ERR = {
  NULL: new FormulaError('#NULL!'),
  DIV0: new FormulaError('#DIV/0!'),
  VALUE: new FormulaError('#VALUE!'),
  REF: new FormulaError('#REF!'),
  NAME: new FormulaError('#NAME?'),
  NUM: new FormulaError('#NUM!'),
  NA: new FormulaError('#N/A'),
  CIRC: new FormulaError('#CIRC!', 'Zirkelbezug'),
  ERROR: new FormulaError('#ERROR!'),
} as const;

export type Scalar = number | string | boolean | null | FormulaError;
export type Matrix = Scalar[][];
export type Value = Scalar | Matrix;

export function isError(v: unknown): v is FormulaError {
  return v instanceof FormulaError;
}

export function isMatrix(v: Value): v is Matrix {
  return Array.isArray(v);
}

/** Returns the top-left element of a matrix, or the value itself. */
export function topLeft(v: Value): Scalar {
  if (Array.isArray(v)) {
    const row = v[0];
    if (!row || row.length === 0) return null;
    return row[0] ?? null;
  }
  return v;
}

const NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

/** Excel serial number for a UTC date (days since 1899-12-30). */
export function serialFromYmd(y: number, m: number, d: number): number {
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

let textLocale: 'de' | 'en' = 'en';

/**
 * Sets the locale used for implicit number <-> text conversions inside formulas
 * (e.g. ="Summe: "&1.5 gives "Summe: 1,5" in German). Set by the engine per workbook.
 */
export function setTextLocale(locale: 'de' | 'en'): void {
  textLocale = locale;
}

export function getTextLocale(): 'de' | 'en' {
  return textLocale;
}

const DE_NUMBER_RE = /^[+-]?\d+(,\d+)?$/;

/** Parses a numeric string (canonical notation, plus decimal comma in German locale). Returns null if not numeric. */
export function parseNumericString(s: string): number | null {
  const t = s.trim();
  if (t === '') return null;
  if (NUMBER_RE.test(t)) return Number(t);
  if (textLocale === 'de' && DE_NUMBER_RE.test(t)) return Number(t.replace(',', '.'));
  if (t.endsWith('%')) {
    const inner = t.slice(0, -1).trim();
    if (NUMBER_RE.test(inner)) return Number(inner) / 100;
  }
  const iso = ISO_DATE_RE.exec(t);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return serialFromYmd(y, m, d);
  }
  return null;
}

/** Excel-like conversion of a number to text (max. 15 significant digits, locale decimal separator). */
export function numberToText(n: number): string {
  const s = numberToCanonicalText(n);
  return textLocale === 'de' ? s.replace('.', ',') : s;
}

/** Number to text with '.' as decimal separator. */
export function numberToCanonicalText(n: number): string {
  if (!Number.isFinite(n)) return '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  let s = n.toPrecision(15);
  if (s.includes('e')) {
    let [mant, exp] = s.split('e');
    if (mant!.includes('.')) mant = mant!.replace(/0+$/, '').replace(/\.$/, '');
    const e = Number(exp);
    return `${mant}E${e >= 0 ? '+' : '-'}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** Coerces a scalar to a number (throws FormulaError on failure). */
export function toNumber(v: Scalar): number {
  if (typeof v === 'number') return v;
  if (v === null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof FormulaError) throw v;
  const n = parseNumericString(v);
  if (n === null) throw ERR.VALUE;
  return n;
}

/** Coerces a scalar to text (throws FormulaError for errors). */
export function toText(v: Scalar): string {
  if (typeof v === 'string') return v;
  if (v === null) return '';
  if (typeof v === 'number') return numberToText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  throw v;
}

/** Coerces a scalar to boolean (throws FormulaError on failure). */
export function toBoolean(v: Scalar): boolean {
  if (typeof v === 'boolean') return v;
  if (v === null) return false;
  if (typeof v === 'number') return v !== 0;
  if (v instanceof FormulaError) throw v;
  const u = v.trim().toUpperCase();
  if (u === 'TRUE' || u === 'WAHR') return true;
  if (u === 'FALSE' || u === 'FALSCH') return false;
  throw ERR.VALUE;
}

function typeRank(v: number | string | boolean): number {
  return typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
}

/** Rounds to 15 significant digits to hide binary floating point noise in comparisons. */
export function normalizeFloat(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  return Number(n.toPrecision(15));
}

/**
 * Excel comparison semantics: numbers < text < booleans, text is compared
 * case-insensitively, empty cells adapt to the other operand's type.
 * Errors must be handled by the caller.
 */
export function compareScalars(a: Scalar, b: Scalar): number {
  let x = a;
  let y = b;
  if (x instanceof FormulaError) throw x;
  if (y instanceof FormulaError) throw y;
  if (x === null) x = typeof y === 'string' ? '' : typeof y === 'boolean' ? false : 0;
  if (y === null) y = typeof x === 'string' ? '' : typeof x === 'boolean' ? false : 0;
  const ra = typeRank(x as number | string | boolean);
  const rb = typeRank(y as number | string | boolean);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (typeof x === 'number' && typeof y === 'number') {
    const nx = normalizeFloat(x);
    const ny = normalizeFloat(y);
    return nx === ny ? 0 : nx < ny ? -1 : 1;
  }
  if (typeof x === 'string' && typeof y === 'string') {
    const lx = x.toLowerCase();
    const ly = y.toLowerCase();
    return lx === ly ? 0 : lx < ly ? -1 : 1;
  }
  const bx = x ? 1 : 0;
  const by = y ? 1 : 0;
  return bx === by ? 0 : bx < by ? -1 : 1;
}

export function isBlank(v: Scalar): boolean {
  return v === null;
}
