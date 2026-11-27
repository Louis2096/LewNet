import { colName, quoteSheetName } from '../address';
import { hasWildcards, wildcardToRegExp } from '../criteria';
import { compareScalars, ERR, FormulaError, isMatrix, type Matrix, type Scalar, type Value } from '../values';
import { define, int, matrix, num, optBool, optNum, scalar, str, vector } from './helpers';

function sameType(a: Scalar, b: Scalar): boolean {
  return a !== null && b !== null && typeof a === typeof b && !(a instanceof FormulaError) && !(b instanceof FormulaError);
}

function exactIndex(lookup: Scalar, vec: Scalar[], wildcard: boolean, reverse = false): number {
  const re = wildcard && typeof lookup === 'string' && hasWildcards(lookup) ? wildcardToRegExp(lookup) : null;
  const n = vec.length;
  for (let k = 0; k < n; k++) {
    const i = reverse ? n - 1 - k : k;
    const v = vec[i] ?? null;
    if (re) {
      if (typeof v === 'string' && re.test(v)) return i;
    } else if (sameType(v, lookup) && compareScalars(v, lookup) === 0) {
      return i;
    }
  }
  return -1;
}

/** Largest value <= lookup in ascending sorted data (VLOOKUP TRUE / MATCH 1). */
function approxAscIndex(lookup: Scalar, vec: Scalar[]): number {
  let candidate = -1;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? null;
    if (!sameType(v, lookup)) continue;
    if (compareScalars(v, lookup) <= 0) candidate = i;
    else break;
  }
  return candidate;
}

/** Smallest value >= lookup in descending sorted data (MATCH -1). */
function approxDescIndex(lookup: Scalar, vec: Scalar[]): number {
  let candidate = -1;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? null;
    if (!sameType(v, lookup)) continue;
    if (compareScalars(v, lookup) >= 0) candidate = i;
    else break;
  }
  return candidate;
}

/** XLOOKUP/XMATCH style search without sort assumptions. */
function xIndex(lookup: Scalar, vec: Scalar[], matchMode: number, searchMode: number): number {
  const reverse = searchMode === -1 || searchMode === -2;
  if (matchMode === 0 || matchMode === 2) return exactIndex(lookup, vec, matchMode === 2, reverse);
  const exact = exactIndex(lookup, vec, false, reverse);
  if (exact >= 0) return exact;
  let best = -1;
  for (let k = 0; k < vec.length; k++) {
    const i = reverse ? vec.length - 1 - k : k;
    const v = vec[i] ?? null;
    if (!sameType(v, lookup)) continue;
    const c = compareScalars(v, lookup);
    if (matchMode === -1 && c < 0 && (best < 0 || compareScalars(v, vec[best]!) > 0)) best = i;
    if (matchMode === 1 && c > 0 && (best < 0 || compareScalars(v, vec[best]!) < 0)) best = i;
  }
  return best;
}

function lookupScalar(v: Value): Scalar {
  const s = scalar(v);
  if (s instanceof FormulaError) throw s;
  return s;
}

define({
  name: 'VLOOKUP',
  category: 'lookup',
  min: 3,
  max: 4,
  description: 'Sucht in der ersten Spalte und gibt einen Wert aus der angegebenen Spalte zurück.',
  args: 'Suchkriterium; Matrix; Spaltenindex; [Bereich_Verweis]',
  impl: ([l, t, c, approx]) => {
    const lookup = lookupScalar(l!);
    const table = matrix(t!);
    const col = int(c!);
    if (col < 1) throw ERR.VALUE;
    if (col > (table[0]?.length ?? 0)) throw ERR.REF;
    const first = table.map((r) => r[0] ?? null);
    const i = optBool(approx, true) ? approxAscIndex(lookup, first) : exactIndex(lookup, first, true);
    if (i < 0) throw ERR.NA;
    return table[i]![col - 1] ?? null;
  },
});

define({
  name: 'HLOOKUP',
  category: 'lookup',
  min: 3,
  max: 4,
  description: 'Sucht in der ersten Zeile und gibt einen Wert aus der angegebenen Zeile zurück.',
  args: 'Suchkriterium; Matrix; Zeilenindex; [Bereich_Verweis]',
  impl: ([l, t, r, approx]) => {
    const lookup = lookupScalar(l!);
    const table = matrix(t!);
    const row = int(r!);
    if (row < 1) throw ERR.VALUE;
    if (row > table.length) throw ERR.REF;
    const first = table[0] ?? [];
    const i = optBool(approx, true) ? approxAscIndex(lookup, first) : exactIndex(lookup, first, true);
    if (i < 0) throw ERR.NA;
    return table[row - 1]![i] ?? null;
  },
});

define({
  name: 'LOOKUP',
  category: 'lookup',
  min: 2,
  max: 3,
  description: 'Sucht einen Wert in einem sortierten Vektor.',
  args: 'Suchkriterium; Suchvektor; [Ergebnisvektor]',
  impl: ([l, lv, rv]) => {
    const lookup = lookupScalar(l!);
    const lookVec = vector(lv!);
    const i = approxAscIndex(lookup, lookVec);
    if (i < 0) throw ERR.NA;
    const res = rv !== undefined ? vector(rv) : lookVec;
    return res[i] ?? ERR.NA;
  },
});

define({
  name: 'MATCH',
  category: 'lookup',
  min: 2,
  max: 3,
  description: 'Position eines Werts in einem Bereich (1 = kleiner gleich, 0 = genau, -1 = größer gleich).',
  args: 'Suchkriterium; Suchmatrix; [Vergleichstyp]',
  impl: ([l, a, t]) => {
    const lookup = lookupScalar(l!);
    const vec = vector(a!);
    const type = Math.trunc(optNum(t, 1));
    const i = type === 0 ? exactIndex(lookup, vec, true) : type > 0 ? approxAscIndex(lookup, vec) : approxDescIndex(lookup, vec);
    if (i < 0) throw ERR.NA;
    return i + 1;
  },
});

define({
  name: 'XMATCH',
  category: 'lookup',
  min: 2,
  max: 4,
  description: 'Position eines Werts (0 = genau, -1 = genau oder kleiner, 1 = genau oder größer, 2 = Platzhalter).',
  args: 'Suchkriterium; Suchmatrix; [Vergleichsmodus]; [Suchmodus]',
  impl: ([l, a, m, s]) => {
    const i = xIndex(lookupScalar(l!), vector(a!), Math.trunc(optNum(m, 0)), Math.trunc(optNum(s, 1)));
    if (i < 0) throw ERR.NA;
    return i + 1;
  },
});

define({
  name: 'XLOOKUP',
  category: 'lookup',
  min: 3,
  max: 6,
  description: 'Sucht einen Wert und gibt das entsprechende Element zurück.',
  args: 'Suchkriterium; Suchmatrix; Rückgabematrix; [Wenn_nicht_gefunden]; [Vergleichsmodus]; [Suchmodus]',
  impl: ([l, la, ra, nf, m, s]) => {
    const lookup = lookupScalar(l!);
    const lookArr = matrix(la!);
    const retArr = matrix(ra!);
    const vertical = lookArr.length > 1 || (lookArr[0]?.length ?? 0) === 1;
    const vec = vector(la!);
    const i = xIndex(lookup, vec, Math.trunc(optNum(m, 0)), Math.trunc(optNum(s, 1)));
    if (i < 0) {
      if (nf !== undefined) return nf;
      throw ERR.NA;
    }
    if (vertical) {
      if (retArr.length !== vec.length) throw ERR.VALUE;
      const row = retArr[i]!;
      return row.length === 1 ? (row[0] ?? null) : [row];
    }
    if ((retArr[0]?.length ?? 0) !== vec.length) throw ERR.VALUE;
    const col = retArr.map((r) => [r[i] ?? null]);
    return col.length === 1 ? (col[0]![0] ?? null) : col;
  },
});

define({
  name: 'INDEX',
  category: 'lookup',
  min: 2,
  max: 3,
  description: 'Wert an einer Position in einem Bereich.',
  args: 'Matrix; Zeile; [Spalte]',
  impl: ([a, r, c]) => {
    const m = matrix(a!);
    const rows = m.length;
    const cols = m[0]?.length ?? 0;
    let row = int(r!);
    let col = c === undefined ? 0 : int(c);
    if (c === undefined && rows === 1) {
      // single row: the index addresses the column
      col = row;
      row = 1;
    } else if (c === undefined && cols === 1) {
      col = 1;
    }
    if (row < 0 || col < 0 || row > rows || col > cols) throw ERR.REF;
    if (row === 0 && col === 0) return m;
    if (row === 0) return m.map((rr) => [rr[col - 1] ?? null]);
    if (col === 0) return [m[row - 1]!.slice()];
    return m[row - 1]![col - 1] ?? null;
  },
});

define({
  name: 'CHOOSE',
  category: 'lookup',
  min: 2,
  max: 255,
  description: 'Wählt einen Wert aus einer Liste.',
  args: 'Index; Wert1; [Wert2]; …',
  lazy: (args, ctx) => {
    const idx = Math.trunc(num(ctx.evaluate(args[0]!)));
    if (idx < 1 || idx >= args.length) throw ERR.VALUE;
    const node = args[idx]!;
    return node.type === 'missing' ? 0 : ctx.evalArg(node);
  },
});

define({
  name: 'ROW',
  category: 'lookup',
  min: 0,
  max: 1,
  description: 'Zeilennummer eines Bezugs.',
  args: '[Bezug]',
  lazy: (args, ctx) => {
    if (args.length === 0 || args[0]!.type === 'missing') return ctx.env.row + 1;
    const info = ctx.refInfo(args[0]!);
    if (!info) throw ERR.VALUE;
    return info.r1 + 1;
  },
});

define({
  name: 'COLUMN',
  category: 'lookup',
  min: 0,
  max: 1,
  description: 'Spaltennummer eines Bezugs.',
  args: '[Bezug]',
  lazy: (args, ctx) => {
    if (args.length === 0 || args[0]!.type === 'missing') return ctx.env.col + 1;
    const info = ctx.refInfo(args[0]!);
    if (!info) throw ERR.VALUE;
    return info.c1 + 1;
  },
});

define({
  name: 'ROWS',
  category: 'lookup',
  min: 1,
  max: 1,
  description: 'Anzahl der Zeilen eines Bereichs.',
  args: 'Matrix',
  lazy: (args, ctx) => {
    const info = ctx.refInfo(args[0]!);
    if (info) return info.r2 - info.r1 + 1;
    const v = ctx.evalArg(args[0]!);
    return isMatrix(v) ? v.length : 1;
  },
});

define({
  name: 'COLUMNS',
  category: 'lookup',
  min: 1,
  max: 1,
  description: 'Anzahl der Spalten eines Bereichs.',
  args: 'Matrix',
  lazy: (args, ctx) => {
    const info = ctx.refInfo(args[0]!);
    if (info) return info.c2 - info.c1 + 1;
    const v = ctx.evalArg(args[0]!);
    return isMatrix(v) ? (v[0]?.length ?? 0) : 1;
  },
});

define({
  name: 'TRANSPOSE',
  category: 'lookup',
  min: 1,
  max: 1,
  description: 'Vertauscht Zeilen und Spalten.',
  args: 'Matrix',
  impl: ([a]) => {
    const m = matrix(a!);
    const rows = m.length;
    const cols = m[0]?.length ?? 0;
    const out: Matrix = [];
    for (let c = 0; c < cols; c++) {
      const row: Scalar[] = [];
      for (let r = 0; r < rows; r++) row.push(m[r]![c] ?? null);
      out.push(row);
    }
    return out;
  },
});

define({
  name: 'ADDRESS',
  category: 'lookup',
  min: 2,
  max: 5,
  description: 'Erstellt einen Zellbezug als Text.',
  args: 'Zeile; Spalte; [Abs]; [A1]; [Tabellenname]',
  impl: ([r, c, abs, a1, sheet]) => {
    const row = int(r!);
    const col = int(c!);
    if (row < 1 || col < 1) throw ERR.VALUE;
    const mode = Math.trunc(optNum(abs, 1));
    const useA1 = optBool(a1, true);
    const prefix = sheet !== undefined ? `${quoteSheetName(str(sheet))}!` : '';
    if (!useA1) {
      const rp = mode === 1 || mode === 2 ? `R${row}` : `R[${row}]`;
      const cp = mode === 1 || mode === 3 ? `C${col}` : `C[${col}]`;
      return prefix + rp + cp;
    }
    const colAbs = mode === 1 || mode === 3 ? '$' : '';
    const rowAbs = mode === 1 || mode === 2 ? '$' : '';
    return `${prefix}${colAbs}${colName(col - 1)}${rowAbs}${row}`;
  },
});

