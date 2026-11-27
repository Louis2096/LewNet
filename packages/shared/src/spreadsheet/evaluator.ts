import { MAX_COLS, MAX_ROWS } from './address';
import type { BinaryOp, Node } from './ast';
import { registry } from './functions/index';
import type { EvalEnv, FnContext } from './types';
import {
  compareScalars,
  ERR,
  FormulaError,
  isMatrix,
  toNumber,
  toText,
  type Matrix,
  type Scalar,
  type Value,
} from './values';

const ERROR_SINGLETONS: Record<string, FormulaError> = {};
function errorValue(code: FormulaError['code']): FormulaError {
  return (ERROR_SINGLETONS[code] ??= new FormulaError(code));
}

function checkNumber(n: number): number | FormulaError {
  if (!Number.isFinite(n)) return ERR.NUM;
  return n === 0 ? 0 : n; // normalize -0
}

function binaryScalar(op: BinaryOp, a: Scalar, b: Scalar): Scalar {
  try {
    switch (op) {
      case '+':
        return checkNumber(toNumber(a) + toNumber(b));
      case '-':
        return checkNumber(toNumber(a) - toNumber(b));
      case '*':
        return checkNumber(toNumber(a) * toNumber(b));
      case '/': {
        const x = toNumber(a);
        const y = toNumber(b);
        if (y === 0) return ERR.DIV0;
        return checkNumber(x / y);
      }
      case '^': {
        const x = toNumber(a);
        const y = toNumber(b);
        if (x === 0 && y === 0) return ERR.NUM;
        if (x === 0 && y < 0) return ERR.DIV0;
        return checkNumber(Math.pow(x, y));
      }
      case '&':
        return toText(a) + toText(b);
      case '=':
        return compareScalars(a, b) === 0;
      case '<>':
        return compareScalars(a, b) !== 0;
      case '<':
        return compareScalars(a, b) < 0;
      case '>':
        return compareScalars(a, b) > 0;
      case '<=':
        return compareScalars(a, b) <= 0;
      case '>=':
        return compareScalars(a, b) >= 0;
    }
  } catch (e) {
    if (e instanceof FormulaError) return e;
    throw e;
  }
  return ERR.VALUE;
}

function broadcast(a: Value, b: Value, f: (x: Scalar, y: Scalar) => Scalar): Value {
  if (!isMatrix(a) && !isMatrix(b)) return f(a, b);
  const A: Matrix = isMatrix(a) ? a : [[a]];
  const B: Matrix = isMatrix(b) ? b : [[b]];
  const rows = Math.max(A.length, B.length);
  const cols = Math.max(A[0]?.length ?? 0, B[0]?.length ?? 0);
  const get = (m: Matrix, r: number, c: number): Scalar => {
    const rr = m.length === 1 ? 0 : r;
    const cc = (m[0]?.length ?? 0) === 1 ? 0 : c;
    if (rr >= m.length || cc >= (m[0]?.length ?? 0)) return ERR.NA;
    return m[rr]![cc] ?? null;
  };
  const out: Matrix = [];
  for (let r = 0; r < rows; r++) {
    const row: Scalar[] = [];
    for (let c = 0; c < cols; c++) row.push(f(get(A, r, c), get(B, r, c)));
    out.push(row);
  }
  return out;
}

function mapValue(v: Value, f: (x: Scalar) => Scalar): Value {
  if (isMatrix(v)) return v.map((row) => row.map(f));
  return f(v);
}

function safe(f: (x: Scalar) => Scalar): (x: Scalar) => Scalar {
  return (x) => {
    try {
      return f(x);
    } catch (e) {
      if (e instanceof FormulaError) return e;
      throw e;
    }
  };
}

const negate = safe((x) => checkNumber(-toNumber(x)));
const plus = safe((x) => (typeof x === 'string' ? x : toNumber(x)));
const percent = safe((x) => checkNumber(toNumber(x) / 100));

export interface RefInfo {
  sheetId: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

function resolveSheetId(sheet: string | undefined, env: EvalEnv): string | undefined {
  if (sheet === undefined) return env.sheetId;
  return env.resolveSheet(sheet);
}

export function refInfo(node: Node, env: EvalEnv): RefInfo | null {
  if (node.type === 'paren') return refInfo(node.expr, env);
  if (node.type === 'ref') {
    const sheetId = resolveSheetId(node.sheet, env);
    if (!sheetId) return null;
    return { sheetId, r1: node.ref.row, c1: node.ref.col, r2: node.ref.row, c2: node.ref.col };
  }
  if (node.type === 'range') {
    const sheetId = resolveSheetId(node.sheet, env);
    if (!sheetId) return null;
    let { row: r1, col: c1 } = node.start;
    let { row: r2, col: c2 } = node.end;
    if (node.kind !== 'cells') {
      const used = env.getUsedBounds(sheetId);
      if (node.kind === 'cols') {
        r1 = 0;
        r2 = Math.max(0, Math.min(MAX_ROWS, used.rows) - 1);
      } else {
        c1 = 0;
        c2 = Math.max(0, Math.min(MAX_COLS, used.cols) - 1);
      }
    }
    return { sheetId, r1, c1, r2, c2 };
  }
  return null;
}

function evalNode(node: Node, env: EvalEnv, asArg: boolean): Value {
  switch (node.type) {
    case 'num':
      return node.value;
    case 'str':
      return node.value;
    case 'bool':
      return node.value;
    case 'err':
      return errorValue(node.code);
    case 'missing':
      return null;
    case 'ref': {
      const sheetId = resolveSheetId(node.sheet, env);
      if (!sheetId) return ERR.REF;
      const v = env.getValue(sheetId, node.ref.row, node.ref.col);
      return asArg ? [[v]] : v;
    }
    case 'range': {
      const info = refInfo(node, env);
      if (!info) return ERR.REF;
      return env.getRange(info.sheetId, info.r1, info.c1, info.r2, info.c2);
    }
    case 'paren':
      return evalNode(node.expr, env, asArg);
    case 'unary': {
      const v = evalNode(node.arg, env, false);
      return mapValue(v, node.op === '-' ? negate : plus);
    }
    case 'percent':
      return mapValue(evalNode(node.arg, env, false), percent);
    case 'binary': {
      const l = evalNode(node.left, env, false);
      const r = evalNode(node.right, env, false);
      return broadcast(l, r, (x, y) => binaryScalar(node.op, x, y));
    }
    case 'call':
      return callFunction(node, env);
    case 'name':
      return new FormulaError('#NAME?', `Unbekannter Name: ${node.name}`);
    case 'array':
      return node.rows.map((row) =>
        row.map((n) => {
          const v = evalNode(n, env, false);
          return isMatrix(v) ? (v[0]?.[0] ?? null) : v;
        }),
      );
  }
}

function normalizeResult(v: Value): Value {
  if (typeof v === 'number') return checkNumber(v);
  if (isMatrix(v)) return v.map((row) => row.map((x) => (typeof x === 'number' ? checkNumber(x) : x)));
  return v;
}

let depth = 0;
const MAX_DEPTH = 400;

function callFunction(node: Extract<Node, { type: 'call' }>, env: EvalEnv): Value {
  const def = registry.get(node.name);
  if (!def) return new FormulaError('#NAME?', `Unbekannte Funktion: ${node.name}`);
  const n = node.args.length;
  if (n < def.min || n > def.max) {
    return new FormulaError('#VALUE!', `Falsche Anzahl an Argumenten für ${node.name}`);
  }
  if (depth > MAX_DEPTH) return new FormulaError('#ERROR!', 'Formel zu tief verschachtelt');
  const ctx: FnContext = {
    env,
    node,
    evalArg: (a) => evalNode(a, env, true),
    evaluate: (a) => evalNode(a, env, false),
    refInfo: (a) => refInfo(a, env),
  };
  depth++;
  try {
    if (def.lazy) return normalizeResult(def.lazy(node.args, ctx));
    const args = node.args.map((a) => evalNode(a, env, true));
    return normalizeResult(def.impl!(args, ctx));
  } catch (e) {
    if (e instanceof FormulaError) return e;
    if (e instanceof RangeError) return new FormulaError('#ERROR!', 'Berechnung zu komplex');
    throw e;
  } finally {
    depth--;
  }
}

/** Evaluates an AST. Never throws for formula errors; they are returned as values. */
export function evaluate(node: Node, env: EvalEnv): Value {
  return evalNode(node, env, false);
}

export function isVolatile(node: Node): boolean {
  let v = false;
  const visit = (n: Node) => {
    if (v) return;
    if (n.type === 'call') {
      if (registry.get(n.name)?.volatile) v = true;
      n.args.forEach(visit);
    } else if (n.type === 'binary') {
      visit(n.left);
      visit(n.right);
    } else if (n.type === 'unary' || n.type === 'percent') visit(n.arg);
    else if (n.type === 'paren') visit(n.expr);
  };
  visit(node);
  return v;
}
