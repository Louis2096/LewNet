import type { Node } from '../ast';
import { ERR, FormulaError, isMatrix, toBoolean, compareScalars, type Matrix, type Scalar, type Value } from '../values';
import { define, num, scalar } from './helpers';

function argValue(node: Node | undefined, ctx: { evalArg(n: Node): Value }, fallback: Value): Value {
  if (!node) return fallback;
  if (node.type === 'missing') return 0;
  return ctx.evalArg(node);
}

function elementAt(v: Value, r: number, c: number): Scalar {
  if (!isMatrix(v)) return v;
  const rows = v.length;
  const cols = v[0]?.length ?? 0;
  const rr = rows === 1 ? 0 : r;
  const cc = cols === 1 ? 0 : c;
  if (rr >= rows || cc >= cols) return ERR.NA;
  return v[rr]![cc] ?? null;
}

define({
  name: 'IF',
  category: 'logical',
  min: 1,
  max: 3,
  description: 'Gibt abhängig von einer Bedingung einen von zwei Werten zurück.',
  args: 'Prüfung; [Dann_Wert]; [Sonst_Wert]',
  lazy: (args, ctx) => {
    const condV = ctx.evaluate(args[0]!);
    if (isMatrix(condV)) {
      // Array form: evaluate both branches and pick element-wise.
      const thenV = argValue(args[1], ctx, true);
      const elseV = argValue(args[2], ctx, false);
      const out: Matrix = condV.map((row, r) =>
        row.map((c, ci) => {
          if (c instanceof FormulaError) return c;
          try {
            return toBoolean(c) ? elementAt(thenV, r, ci) : elementAt(elseV, r, ci);
          } catch (e) {
            return e instanceof FormulaError ? e : ERR.VALUE;
          }
        }),
      );
      return out;
    }
    const cond = toBoolean(condV);
    return cond ? argValue(args[1], ctx, true) : argValue(args[2], ctx, false);
  },
});

define({
  name: 'IFS',
  category: 'logical',
  min: 2,
  max: 254,
  description: 'Prüft mehrere Bedingungen und gibt den Wert der ersten erfüllten zurück.',
  args: 'Prüfung1; Wert1; [Prüfung2; Wert2]; …',
  lazy: (args, ctx) => {
    if (args.length % 2 !== 0) throw ERR.VALUE;
    for (let i = 0; i < args.length; i += 2) {
      const c = scalar(ctx.evaluate(args[i]!));
      if (toBoolean(c)) return argValue(args[i + 1], ctx, null);
    }
    throw ERR.NA;
  },
});

define({
  name: 'IFERROR',
  category: 'logical',
  min: 2,
  max: 2,
  description: 'Gibt einen Ersatzwert zurück, wenn ein Fehler auftritt.',
  args: 'Wert; Wert_falls_Fehler',
  lazy: (args, ctx) => {
    const v = ctx.evalArg(args[0]!);
    if (v instanceof FormulaError) return argValue(args[1], ctx, '');
    if (isMatrix(v) && v.length === 1 && v[0]!.length === 1 && v[0]![0] instanceof FormulaError) {
      return argValue(args[1], ctx, '');
    }
    return v;
  },
});

define({
  name: 'IFNA',
  category: 'logical',
  min: 2,
  max: 2,
  description: 'Gibt einen Ersatzwert zurück, wenn #NV auftritt.',
  args: 'Wert; Wert_falls_NV',
  lazy: (args, ctx) => {
    const v = ctx.evalArg(args[0]!);
    const s = isMatrix(v) && v.length === 1 && v[0]!.length === 1 ? v[0]![0] : v;
    if (s instanceof FormulaError && s.code === '#N/A') return argValue(args[1], ctx, '');
    return v;
  },
});

function logicalValues(args: Value[]): boolean[] {
  const out: boolean[] = [];
  for (const a of args) {
    if (isMatrix(a)) {
      for (const row of a) {
        for (const x of row) {
          if (x instanceof FormulaError) throw x;
          if (typeof x === 'boolean') out.push(x);
          else if (typeof x === 'number') out.push(x !== 0);
        }
      }
    } else if (a !== null) {
      out.push(toBoolean(a));
    }
  }
  if (out.length === 0) throw ERR.VALUE;
  return out;
}

define({
  name: 'AND',
  category: 'logical',
  min: 1,
  max: 255,
  description: 'WAHR, wenn alle Argumente WAHR sind.',
  args: 'Wahrheitswert1; [Wahrheitswert2]; …',
  impl: (a) => logicalValues(a).every(Boolean),
});

define({
  name: 'OR',
  category: 'logical',
  min: 1,
  max: 255,
  description: 'WAHR, wenn mindestens ein Argument WAHR ist.',
  args: 'Wahrheitswert1; [Wahrheitswert2]; …',
  impl: (a) => logicalValues(a).some(Boolean),
});

define({
  name: 'XOR',
  category: 'logical',
  min: 1,
  max: 255,
  description: 'Exklusives ODER.',
  args: 'Wahrheitswert1; [Wahrheitswert2]; …',
  impl: (a) => logicalValues(a).filter(Boolean).length % 2 === 1,
});

define({
  name: 'NOT',
  category: 'logical',
  min: 1,
  max: 1,
  description: 'Kehrt einen Wahrheitswert um.',
  args: 'Wahrheitswert',
  impl: ([a]) => !toBoolean(scalar(a!)),
});

define({ name: 'TRUE', category: 'logical', min: 0, max: 0, description: 'Wahrheitswert WAHR.', args: '', impl: () => true });
define({ name: 'FALSE', category: 'logical', min: 0, max: 0, description: 'Wahrheitswert FALSCH.', args: '', impl: () => false });

define({
  name: 'SWITCH',
  category: 'logical',
  min: 3,
  max: 254,
  description: 'Vergleicht einen Ausdruck mit einer Liste von Werten.',
  args: 'Ausdruck; Wert1; Ergebnis1; [Wert2; Ergebnis2]; …; [Standard]',
  lazy: (args, ctx) => {
    const expr = scalar(ctx.evaluate(args[0]!));
    if (expr instanceof FormulaError) return expr;
    const rest = args.slice(1);
    const hasDefault = rest.length % 2 === 1;
    const pairs = hasDefault ? rest.length - 1 : rest.length;
    for (let i = 0; i < pairs; i += 2) {
      const v = scalar(ctx.evaluate(rest[i]!));
      if (v instanceof FormulaError) return v;
      if (compareScalars(expr, v) === 0 && typeof expr === typeof v) return argValue(rest[i + 1], ctx, null);
    }
    if (hasDefault) return argValue(rest[rest.length - 1], ctx, null);
    throw ERR.NA;
  },
});

// ---------------------------------------------------------------- Information

const isFn = (name: string, description: string, test: (v: Scalar) => boolean) =>
  define({
    name,
    category: 'info',
    min: 1,
    max: 1,
    description,
    args: 'Wert',
    impl: ([a]) => {
      const v = scalar(a!);
      return test(v);
    },
  });

isFn('ISBLANK', 'WAHR, wenn die Zelle leer ist.', (v) => v === null);
isFn('ISNUMBER', 'WAHR, wenn der Wert eine Zahl ist.', (v) => typeof v === 'number');
isFn('ISTEXT', 'WAHR, wenn der Wert Text ist.', (v) => typeof v === 'string');
isFn('ISNONTEXT', 'WAHR, wenn der Wert kein Text ist.', (v) => typeof v !== 'string');
isFn('ISLOGICAL', 'WAHR, wenn der Wert ein Wahrheitswert ist.', (v) => typeof v === 'boolean');
isFn('ISERROR', 'WAHR, wenn der Wert ein Fehler ist.', (v) => v instanceof FormulaError);
isFn('ISERR', 'WAHR, wenn der Wert ein Fehler außer #NV ist.', (v) => v instanceof FormulaError && v.code !== '#N/A');
isFn('ISNA', 'WAHR, wenn der Wert #NV ist.', (v) => v instanceof FormulaError && v.code === '#N/A');

define({
  name: 'ISEVEN',
  category: 'info',
  min: 1,
  max: 1,
  description: 'WAHR, wenn die Zahl gerade ist.',
  args: 'Zahl',
  impl: ([a]) => Math.trunc(num(a!)) % 2 === 0,
});

define({
  name: 'ISODD',
  category: 'info',
  min: 1,
  max: 1,
  description: 'WAHR, wenn die Zahl ungerade ist.',
  args: 'Zahl',
  impl: ([a]) => Math.abs(Math.trunc(num(a!))) % 2 === 1,
});

define({
  name: 'ISFORMULA',
  category: 'info',
  min: 1,
  max: 1,
  description: 'WAHR, wenn die Zelle eine Formel enthält.',
  args: 'Bezug',
  lazy: (args, ctx) => {
    const info = ctx.refInfo(args[0]!);
    if (!info) throw ERR.VALUE;
    return ctx.env.isFormula ? ctx.env.isFormula(info.sheetId, info.r1, info.c1) : false;
  },
});

define({ name: 'NA', category: 'info', min: 0, max: 0, description: 'Gibt den Fehlerwert #NV zurück.', args: '', impl: () => ERR.NA });

define({
  name: 'TYPE',
  category: 'info',
  min: 1,
  max: 1,
  description: 'Typ eines Werts (1 Zahl, 2 Text, 4 Wahrheitswert, 16 Fehler, 64 Array).',
  args: 'Wert',
  impl: ([a]) => {
    if (isMatrix(a!) && !(a!.length === 1 && a![0]!.length === 1)) return 64;
    const v = scalar(a!);
    if (typeof v === 'number' || v === null) return 1;
    if (typeof v === 'string') return 2;
    if (typeof v === 'boolean') return 4;
    return 16;
  },
});

define({
  name: 'ERROR.TYPE',
  category: 'info',
  min: 1,
  max: 1,
  description: 'Nummer des Fehlertyps.',
  args: 'Fehlerwert',
  impl: ([a]) => {
    const v = scalar(a!);
    if (!(v instanceof FormulaError)) throw ERR.NA;
    const codes = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'];
    const i = codes.indexOf(v.code);
    return i >= 0 ? i + 1 : 8;
  },
});

