import { makeCriteria } from '../criteria';
import { ERR, FormulaError, isMatrix, normalizeFloat, toNumber, type Matrix, type Scalar, type Value } from '../values';
import {
  checkFinite,
  collectNumbers,
  collectNumbersA,
  define,
  flatten,
  int,
  matrix,
  num,
  optNum,
  roundDownTo,
  roundTo,
  roundUpTo,
  scalar,
} from './helpers';

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

function mean(xs: number[]): number {
  if (xs.length === 0) throw ERR.DIV0;
  return sum(xs) / xs.length;
}

function variance(xs: number[], sample: boolean): number {
  const n = xs.length;
  if (n === 0 || (sample && n < 2)) throw ERR.DIV0;
  const m = mean(xs);
  const ss = xs.reduce((s, x) => s + (x - m) * (x - m), 0);
  return ss / (sample ? n - 1 : n);
}

function ratio(x: number, sig: number): number {
  return normalizeFloat(x / sig);
}

// ---------------------------------------------------------------- Math

define({
  name: 'SUM',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Addiert alle Zahlen.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => sum(collectNumbers(a)),
});

define({
  name: 'PRODUCT',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Multipliziert alle Zahlen.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a);
    return xs.length === 0 ? 0 : xs.reduce((p, x) => p * x, 1);
  },
});

define({
  name: 'SUMSQ',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Summe der Quadrate.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => sum(collectNumbers(a).map((x) => x * x)),
});

define({
  name: 'SUMPRODUCT',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Summe der Produkte entsprechender Array-Elemente.',
  args: 'Array1; [Array2]; …',
  impl: (a) => {
    const ms = a.map(matrix);
    const rows = ms[0]!.length;
    const cols = ms[0]![0]?.length ?? 0;
    for (const m of ms) if (m.length !== rows || (m[0]?.length ?? 0) !== cols) throw ERR.VALUE;
    let total = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let p = 1;
        for (const m of ms) {
          const v = m[r]![c] ?? null;
          if (v instanceof FormulaError) throw v;
          p *= typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0;
        }
        total += p;
      }
    }
    return total;
  },
});

define({ name: 'ABS', category: 'math', min: 1, max: 1, description: 'Absolutwert.', args: 'Zahl', impl: ([x]) => Math.abs(num(x!)) });
define({ name: 'SIGN', category: 'math', min: 1, max: 1, description: 'Vorzeichen (-1, 0, 1).', args: 'Zahl', impl: ([x]) => Math.sign(num(x!)) });
define({ name: 'INT', category: 'math', min: 1, max: 1, description: 'Rundet auf die nächstkleinere ganze Zahl ab.', args: 'Zahl', impl: ([x]) => Math.floor(normalizeFloat(num(x!))) });

define({
  name: 'TRUNC',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Schneidet Nachkommastellen ab.',
  args: 'Zahl; [Stellen]',
  impl: ([x, d]) => roundDownTo(num(x!), optNum(d, 0)),
});

define({
  name: 'ROUND',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Rundet auf die angegebene Anzahl Stellen.',
  args: 'Zahl; [Stellen]',
  impl: ([x, d]) => roundTo(num(x!), optNum(d, 0)),
});

define({
  name: 'ROUNDUP',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Rundet betragsmäßig auf.',
  args: 'Zahl; [Stellen]',
  impl: ([x, d]) => roundUpTo(num(x!), optNum(d, 0)),
});

define({
  name: 'ROUNDDOWN',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Rundet betragsmäßig ab.',
  args: 'Zahl; [Stellen]',
  impl: ([x, d]) => roundDownTo(num(x!), optNum(d, 0)),
});

define({
  name: 'MROUND',
  category: 'math',
  min: 2,
  max: 2,
  description: 'Rundet auf das nächste Vielfache.',
  args: 'Zahl; Vielfaches',
  impl: ([x, m]) => {
    const n = num(x!);
    const mult = num(m!);
    if (mult === 0) return 0;
    if (Math.sign(n) * Math.sign(mult) < 0) throw ERR.NUM;
    return roundTo(Math.round(ratio(n, mult)) * mult, 12);
  },
});

define({
  name: 'MOD',
  category: 'math',
  min: 2,
  max: 2,
  description: 'Rest einer Division (Vorzeichen des Divisors).',
  args: 'Zahl; Divisor',
  impl: ([a, b]) => {
    const n = num(a!);
    const d = num(b!);
    if (d === 0) throw ERR.DIV0;
    return normalizeFloat(n - d * Math.floor(ratio(n, d)));
  },
});

define({
  name: 'QUOTIENT',
  category: 'math',
  min: 2,
  max: 2,
  description: 'Ganzzahliger Anteil einer Division.',
  args: 'Zähler; Nenner',
  impl: ([a, b]) => {
    const d = num(b!);
    if (d === 0) throw ERR.DIV0;
    return Math.trunc(ratio(num(a!), d));
  },
});

define({
  name: 'POWER',
  category: 'math',
  min: 2,
  max: 2,
  description: 'Potenz.',
  args: 'Zahl; Potenz',
  impl: ([a, b]) => {
    const x = num(a!);
    const y = num(b!);
    if (x === 0 && y === 0) throw ERR.NUM;
    if (x === 0 && y < 0) throw ERR.DIV0;
    return checkFinite(Math.pow(x, y));
  },
});

define({
  name: 'SQRT',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Quadratwurzel.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    if (x < 0) throw ERR.NUM;
    return Math.sqrt(x);
  },
});

define({ name: 'EXP', category: 'math', min: 1, max: 1, description: 'e hoch Zahl.', args: 'Zahl', impl: ([a]) => checkFinite(Math.exp(num(a!))) });

define({
  name: 'LN',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Natürlicher Logarithmus.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    if (x <= 0) throw ERR.NUM;
    return Math.log(x);
  },
});

define({
  name: 'LOG',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Logarithmus zur angegebenen Basis (Standard 10).',
  args: 'Zahl; [Basis]',
  impl: ([a, b]) => {
    const x = num(a!);
    const base = optNum(b, 10);
    if (x <= 0 || base <= 0) throw ERR.NUM;
    if (base === 1) throw ERR.DIV0;
    return normalizeFloat(Math.log(x) / Math.log(base));
  },
});

define({
  name: 'LOG10',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Logarithmus zur Basis 10.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    if (x <= 0) throw ERR.NUM;
    return Math.log10(x);
  },
});

define({ name: 'PI', category: 'math', min: 0, max: 0, description: 'Die Zahl Pi.', args: '', impl: () => Math.PI });

define({
  name: 'RAND',
  category: 'math',
  min: 0,
  max: 0,
  volatile: true,
  description: 'Zufallszahl zwischen 0 und 1.',
  args: '',
  impl: (_a, ctx) => ctx.env.random(),
});

define({
  name: 'RANDBETWEEN',
  category: 'math',
  min: 2,
  max: 2,
  volatile: true,
  description: 'Ganzzahlige Zufallszahl im Bereich.',
  args: 'Untere_Zahl; Obere_Zahl',
  impl: ([a, b], ctx) => {
    const lo = Math.ceil(num(a!));
    const hi = Math.floor(num(b!));
    if (lo > hi) throw ERR.NUM;
    return lo + Math.floor(ctx.env.random() * (hi - lo + 1));
  },
});

define({
  name: 'CEILING',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Rundet auf das nächste Vielfache auf.',
  args: 'Zahl; [Schritt]',
  impl: ([a, b]) => {
    const x = num(a!);
    const sig = optNum(b, 1);
    if (sig === 0) return 0;
    if (x > 0 && sig < 0) throw ERR.NUM;
    if (x < 0 && sig < 0) return -Math.ceil(ratio(-x, -sig)) * -sig;
    return Math.ceil(ratio(x, sig)) * sig;
  },
});

define({
  name: 'CEILING.MATH',
  category: 'math',
  min: 1,
  max: 3,
  description: 'Rundet auf das nächste Vielfache auf.',
  args: 'Zahl; [Schritt]; [Modus]',
  impl: ([a, b, c]) => {
    const x = num(a!);
    const sig = Math.abs(optNum(b, 1));
    const mode = optNum(c, 0);
    if (sig === 0) return 0;
    if (x < 0 && mode !== 0) return -Math.ceil(ratio(-x, sig)) * sig;
    return Math.ceil(ratio(x, sig)) * sig;
  },
});

define({
  name: 'FLOOR',
  category: 'math',
  min: 1,
  max: 2,
  description: 'Rundet auf das nächste Vielfache ab.',
  args: 'Zahl; [Schritt]',
  impl: ([a, b]) => {
    const x = num(a!);
    const sig = optNum(b, 1);
    if (sig === 0) throw ERR.DIV0;
    if (x > 0 && sig < 0) throw ERR.NUM;
    if (x < 0 && sig < 0) return -Math.floor(ratio(-x, -sig)) * -sig;
    return Math.floor(ratio(x, sig)) * sig;
  },
});

define({
  name: 'FLOOR.MATH',
  category: 'math',
  min: 1,
  max: 3,
  description: 'Rundet auf das nächste Vielfache ab.',
  args: 'Zahl; [Schritt]; [Modus]',
  impl: ([a, b, c]) => {
    const x = num(a!);
    const sig = Math.abs(optNum(b, 1));
    const mode = optNum(c, 0);
    if (sig === 0) return 0;
    if (x < 0 && mode !== 0) return -Math.floor(ratio(-x, sig)) * sig;
    return Math.floor(ratio(x, sig)) * sig;
  },
});

define({
  name: 'FACT',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Fakultät.',
  args: 'Zahl',
  impl: ([a]) => {
    const n = Math.trunc(num(a!));
    if (n < 0 || n > 170) throw ERR.NUM;
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  },
});

function gcd2(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

define({
  name: 'GCD',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Größter gemeinsamer Teiler.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a).map(Math.trunc);
    if (xs.some((x) => x < 0)) throw ERR.NUM;
    return xs.reduce((g, x) => gcd2(g, x), 0);
  },
});

define({
  name: 'LCM',
  category: 'math',
  min: 1,
  max: 255,
  description: 'Kleinstes gemeinsames Vielfaches.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a).map(Math.trunc);
    if (xs.some((x) => x < 0)) throw ERR.NUM;
    if (xs.some((x) => x === 0)) return 0;
    return xs.reduce((l, x) => (l * x) / gcd2(l, x), 1);
  },
});

define({
  name: 'EVEN',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Rundet auf die nächste gerade Zahl auf.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    const s = x < 0 ? -1 : 1;
    let v = Math.ceil(Math.abs(x));
    if (v % 2 === 1) v++;
    return s * v;
  },
});

define({
  name: 'ODD',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Rundet auf die nächste ungerade Zahl auf.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    const s = x < 0 ? -1 : 1;
    let v = Math.ceil(Math.abs(x));
    if (v % 2 === 0) v++;
    return s * v;
  },
});

define({ name: 'DEGREES', category: 'math', min: 1, max: 1, description: 'Bogenmaß in Grad.', args: 'Winkel', impl: ([a]) => (num(a!) * 180) / Math.PI });
define({ name: 'RADIANS', category: 'math', min: 1, max: 1, description: 'Grad in Bogenmaß.', args: 'Winkel', impl: ([a]) => (num(a!) * Math.PI) / 180 });
define({ name: 'SIN', category: 'math', min: 1, max: 1, description: 'Sinus.', args: 'Zahl', impl: ([a]) => Math.sin(num(a!)) });
define({ name: 'COS', category: 'math', min: 1, max: 1, description: 'Kosinus.', args: 'Zahl', impl: ([a]) => Math.cos(num(a!)) });
define({ name: 'TAN', category: 'math', min: 1, max: 1, description: 'Tangens.', args: 'Zahl', impl: ([a]) => Math.tan(num(a!)) });
define({ name: 'SINH', category: 'math', min: 1, max: 1, description: 'Sinus hyperbolicus.', args: 'Zahl', impl: ([a]) => checkFinite(Math.sinh(num(a!))) });
define({ name: 'COSH', category: 'math', min: 1, max: 1, description: 'Kosinus hyperbolicus.', args: 'Zahl', impl: ([a]) => checkFinite(Math.cosh(num(a!))) });
define({ name: 'TANH', category: 'math', min: 1, max: 1, description: 'Tangens hyperbolicus.', args: 'Zahl', impl: ([a]) => Math.tanh(num(a!)) });

define({
  name: 'ASIN',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Arkussinus.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    if (x < -1 || x > 1) throw ERR.NUM;
    return Math.asin(x);
  },
});

define({
  name: 'ACOS',
  category: 'math',
  min: 1,
  max: 1,
  description: 'Arkuskosinus.',
  args: 'Zahl',
  impl: ([a]) => {
    const x = num(a!);
    if (x < -1 || x > 1) throw ERR.NUM;
    return Math.acos(x);
  },
});

define({ name: 'ATAN', category: 'math', min: 1, max: 1, description: 'Arkustangens.', args: 'Zahl', impl: ([a]) => Math.atan(num(a!)) });

define({
  name: 'ATAN2',
  category: 'math',
  min: 2,
  max: 2,
  description: 'Arkustangens aus x- und y-Koordinate.',
  args: 'x; y',
  impl: ([a, b]) => {
    const x = num(a!);
    const y = num(b!);
    if (x === 0 && y === 0) throw ERR.DIV0;
    return Math.atan2(y, x);
  },
});

// ---------------------------------------------------------------- Statistics

define({
  name: 'AVERAGE',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Arithmetisches Mittel.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => mean(collectNumbers(a)),
});

define({
  name: 'AVERAGEA',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Mittelwert (Text = 0, WAHR = 1).',
  args: 'Wert1; [Wert2]; …',
  impl: (a) => mean(collectNumbersA(a)),
});

define({
  name: 'COUNT',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Zählt Zellen mit Zahlen.',
  args: 'Wert1; [Wert2]; …',
  impl: (a) => {
    let n = 0;
    for (const v of a) {
      if (isMatrix(v)) {
        for (const row of v) for (const x of row) if (typeof x === 'number') n++;
      } else if (typeof v === 'number' || typeof v === 'boolean') n++;
      else if (typeof v === 'string') {
        try {
          toNumber(v);
          n++;
        } catch {
          /* not numeric */
        }
      }
    }
    return n;
  },
});

define({
  name: 'COUNTA',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Zählt nicht leere Zellen.',
  args: 'Wert1; [Wert2]; …',
  impl: (a, ctx) => {
    let n = 0;
    a.forEach((v, i) => {
      if (isMatrix(v)) {
        for (const row of v) for (const x of row) if (x !== null) n++;
      } else if (ctx.node.args[i]?.type !== 'missing') n++;
    });
    return n;
  },
});

define({
  name: 'COUNTBLANK',
  category: 'stat',
  min: 1,
  max: 1,
  description: 'Zählt leere Zellen.',
  args: 'Bereich',
  impl: ([a]) => flatten(a!).filter((x) => x === null || x === '').length,
});

define({
  name: 'MIN',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Kleinster Wert.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a);
    return xs.length === 0 ? 0 : Math.min(...xs);
  },
});

define({
  name: 'MAX',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Größter Wert.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a);
    return xs.length === 0 ? 0 : Math.max(...xs);
  },
});

define({
  name: 'MINA',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Kleinster Wert (Text = 0, WAHR = 1).',
  args: 'Wert1; [Wert2]; …',
  impl: (a) => {
    const xs = collectNumbersA(a);
    return xs.length === 0 ? 0 : Math.min(...xs);
  },
});

define({
  name: 'MAXA',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Größter Wert (Text = 0, WAHR = 1).',
  args: 'Wert1; [Wert2]; …',
  impl: (a) => {
    const xs = collectNumbersA(a);
    return xs.length === 0 ? 0 : Math.max(...xs);
  },
});

define({
  name: 'MEDIAN',
  category: 'stat',
  min: 1,
  max: 255,
  description: 'Median.',
  args: 'Zahl1; [Zahl2]; …',
  impl: (a) => {
    const xs = collectNumbers(a).sort((x, y) => x - y);
    if (xs.length === 0) throw ERR.NUM;
    const mid = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
  },
});

function mode(a: Value[]): number {
  const xs = collectNumbers(a);
  const counts = new Map<number, number>();
  let best: number | undefined;
  let bestCount = 1;
  for (const x of xs) {
    const c = (counts.get(x) ?? 0) + 1;
    counts.set(x, c);
    if (c > bestCount) {
      bestCount = c;
      best = x;
    }
  }
  if (best === undefined) throw ERR.NA;
  return best;
}

for (const name of ['MODE', 'MODE.SNGL']) {
  define({ name, category: 'stat', min: 1, max: 255, description: 'Häufigster Wert.', args: 'Zahl1; [Zahl2]; …', impl: mode });
}

for (const [name, sample] of [
  ['STDEV', true],
  ['STDEV.S', true],
  ['STDEVP', false],
  ['STDEV.P', false],
] as const) {
  define({
    name,
    category: 'stat',
    min: 1,
    max: 255,
    description: sample ? 'Standardabweichung (Stichprobe).' : 'Standardabweichung (Grundgesamtheit).',
    args: 'Zahl1; [Zahl2]; …',
    impl: (a) => Math.sqrt(variance(collectNumbers(a), sample)),
  });
}

for (const [name, sample] of [
  ['VAR', true],
  ['VAR.S', true],
  ['VARP', false],
  ['VAR.P', false],
] as const) {
  define({
    name,
    category: 'stat',
    min: 1,
    max: 255,
    description: sample ? 'Varianz (Stichprobe).' : 'Varianz (Grundgesamtheit).',
    args: 'Zahl1; [Zahl2]; …',
    impl: (a) => variance(collectNumbers(a), sample),
  });
}

define({
  name: 'LARGE',
  category: 'stat',
  min: 2,
  max: 2,
  description: 'k-größter Wert.',
  args: 'Array; k',
  impl: ([a, k]) => {
    const xs = collectNumbers([a!]).sort((x, y) => y - x);
    const i = Math.ceil(num(k!));
    if (i < 1 || i > xs.length) throw ERR.NUM;
    return xs[i - 1]!;
  },
});

define({
  name: 'SMALL',
  category: 'stat',
  min: 2,
  max: 2,
  description: 'k-kleinster Wert.',
  args: 'Array; k',
  impl: ([a, k]) => {
    const xs = collectNumbers([a!]).sort((x, y) => x - y);
    const i = Math.ceil(num(k!));
    if (i < 1 || i > xs.length) throw ERR.NUM;
    return xs[i - 1]!;
  },
});

for (const name of ['RANK', 'RANK.EQ']) {
  define({
    name,
    category: 'stat',
    min: 2,
    max: 3,
    description: 'Rang einer Zahl in einer Liste.',
    args: 'Zahl; Bezug; [Reihenfolge]',
    impl: ([x, ref, order]) => {
      const v = num(x!);
      const xs = collectNumbers([ref!]);
      const asc = optNum(order, 0) !== 0;
      if (!xs.includes(v)) throw ERR.NA;
      return 1 + xs.filter((y) => (asc ? y < v : y > v)).length;
    },
  });
}

function percentileInc(xs: number[], k: number): number {
  if (xs.length === 0 || k < 0 || k > 1) throw ERR.NUM;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * k;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

for (const name of ['PERCENTILE', 'PERCENTILE.INC']) {
  define({
    name,
    category: 'stat',
    min: 2,
    max: 2,
    description: 'k-Quantil (inklusive).',
    args: 'Array; k',
    impl: ([a, k]) => percentileInc(collectNumbers([a!]), num(k!)),
  });
}

for (const name of ['QUARTILE', 'QUARTILE.INC']) {
  define({
    name,
    category: 'stat',
    min: 2,
    max: 2,
    description: 'Quartil (0–4).',
    args: 'Array; Quartil',
    impl: ([a, q]) => {
      const quart = Math.trunc(num(q!));
      if (quart < 0 || quart > 4) throw ERR.NUM;
      return percentileInc(collectNumbers([a!]), quart / 4);
    },
  });
}

// ---------------------------------------------------------------- Conditional aggregates

function sameShape(a: Matrix, b: Matrix): boolean {
  return a.length === b.length && (a[0]?.length ?? 0) === (b[0]?.length ?? 0);
}

/** Returns a mask of cells that satisfy all criteria pairs. */
function criteriaMask(pairs: Array<[Value, Value]>, shapeOf?: Matrix): boolean[][] {
  const first = matrix(pairs[0]![0]);
  const shape = shapeOf ?? first;
  const mask: boolean[][] = shape.map((row) => row.map(() => true));
  for (const [rangeV, critV] of pairs) {
    const range = matrix(rangeV);
    if (!sameShape(range, shape)) throw ERR.VALUE;
    const pred = makeCriteria(scalar(critV));
    for (let r = 0; r < range.length; r++) {
      for (let c = 0; c < range[r]!.length; c++) {
        if (mask[r]![c] && !pred(range[r]![c] ?? null)) mask[r]![c] = false;
      }
    }
  }
  return mask;
}

function maskedNumbers(values: Matrix, mask: boolean[][]): number[] {
  const out: number[] = [];
  for (let r = 0; r < mask.length; r++) {
    for (let c = 0; c < mask[r]!.length; c++) {
      if (!mask[r]![c]) continue;
      const v = values[r]?.[c] ?? null;
      if (typeof v === 'number') out.push(v);
      else if (v instanceof FormulaError) throw v;
    }
  }
  return out;
}

function pairsFrom(args: Value[], start: number): Array<[Value, Value]> {
  const pairs: Array<[Value, Value]> = [];
  for (let i = start; i < args.length; i += 2) {
    if (args[i + 1] === undefined) throw ERR.VALUE;
    pairs.push([args[i]!, args[i + 1]!]);
  }
  return pairs;
}

define({
  name: 'COUNTIF',
  category: 'stat',
  min: 2,
  max: 2,
  description: 'Zählt Zellen, die ein Kriterium erfüllen.',
  args: 'Bereich; Kriterium',
  impl: ([range, crit]) => {
    const pred = makeCriteria(scalar(crit!));
    return flatten(range!).filter((v) => pred(v)).length;
  },
});

define({
  name: 'COUNTIFS',
  category: 'stat',
  min: 2,
  max: 254,
  description: 'Zählt Zellen, die mehrere Kriterien erfüllen.',
  args: 'Bereich1; Kriterium1; [Bereich2; Kriterium2]; …',
  impl: (a) => {
    const mask = criteriaMask(pairsFrom(a, 0));
    return mask.reduce((n, row) => n + row.filter(Boolean).length, 0);
  },
});

function sumRangeFor(range: Matrix, sumRangeV: Value | undefined): Matrix {
  if (sumRangeV === undefined) return range;
  const sr = matrix(sumRangeV);
  return range.map((row, r) => row.map((_, c) => sr[r]?.[c] ?? null));
}

define({
  name: 'SUMIF',
  category: 'stat',
  min: 2,
  max: 3,
  description: 'Summiert Zellen, die ein Kriterium erfüllen.',
  args: 'Bereich; Kriterium; [Summe_Bereich]',
  impl: ([rangeV, crit, sumV]) => {
    const range = matrix(rangeV!);
    const mask = criteriaMask([[range, crit!]]);
    return sum(maskedNumbers(sumRangeFor(range, sumV), mask));
  },
});

define({
  name: 'SUMIFS',
  category: 'stat',
  min: 3,
  max: 255,
  description: 'Summiert Zellen, die mehrere Kriterien erfüllen.',
  args: 'Summe_Bereich; Kriterien_Bereich1; Kriterium1; …',
  impl: (a) => {
    const values = matrix(a[0]!);
    return sum(maskedNumbers(values, criteriaMask(pairsFrom(a, 1), values)));
  },
});

define({
  name: 'AVERAGEIF',
  category: 'stat',
  min: 2,
  max: 3,
  description: 'Mittelwert der Zellen, die ein Kriterium erfüllen.',
  args: 'Bereich; Kriterium; [Mittelwert_Bereich]',
  impl: ([rangeV, crit, avgV]) => {
    const range = matrix(rangeV!);
    const mask = criteriaMask([[range, crit!]]);
    return mean(maskedNumbers(sumRangeFor(range, avgV), mask));
  },
});

define({
  name: 'AVERAGEIFS',
  category: 'stat',
  min: 3,
  max: 255,
  description: 'Mittelwert der Zellen, die mehrere Kriterien erfüllen.',
  args: 'Mittelwert_Bereich; Kriterien_Bereich1; Kriterium1; …',
  impl: (a) => {
    const values = matrix(a[0]!);
    return mean(maskedNumbers(values, criteriaMask(pairsFrom(a, 1), values)));
  },
});

define({
  name: 'MAXIFS',
  category: 'stat',
  min: 3,
  max: 255,
  description: 'Maximum der Zellen, die Kriterien erfüllen.',
  args: 'Max_Bereich; Kriterien_Bereich1; Kriterium1; …',
  impl: (a) => {
    const values = matrix(a[0]!);
    const xs = maskedNumbers(values, criteriaMask(pairsFrom(a, 1), values));
    return xs.length ? Math.max(...xs) : 0;
  },
});

define({
  name: 'MINIFS',
  category: 'stat',
  min: 3,
  max: 255,
  description: 'Minimum der Zellen, die Kriterien erfüllen.',
  args: 'Min_Bereich; Kriterien_Bereich1; Kriterium1; …',
  impl: (a) => {
    const values = matrix(a[0]!);
    const xs = maskedNumbers(values, criteriaMask(pairsFrom(a, 1), values));
    return xs.length ? Math.min(...xs) : 0;
  },
});

const SUBTOTAL_FNS: Record<number, (xs: number[], args: Value[]) => Scalar> = {
  1: (xs) => mean(xs),
  2: (xs) => xs.length,
  3: (_xs, args) => args.reduce<number>((n, v) => n + flatten(v).filter((x) => x !== null).length, 0),
  4: (xs) => (xs.length ? Math.max(...xs) : 0),
  5: (xs) => (xs.length ? Math.min(...xs) : 0),
  6: (xs) => (xs.length ? xs.reduce((p, x) => p * x, 1) : 0),
  7: (xs) => Math.sqrt(variance(xs, true)),
  8: (xs) => Math.sqrt(variance(xs, false)),
  9: (xs) => sum(xs),
  10: (xs) => variance(xs, true),
  11: (xs) => variance(xs, false),
};

define({
  name: 'SUBTOTAL',
  category: 'math',
  min: 2,
  max: 255,
  description: 'Teilergebnis (1=MITTELWERT, 2=ANZAHL, 9=SUMME, …).',
  args: 'Funktion; Bezug1; [Bezug2]; …',
  impl: ([fnV, ...refs]) => {
    let fn = int(fnV!);
    if (fn > 100) fn -= 100;
    const impl = SUBTOTAL_FNS[fn];
    if (!impl) throw ERR.VALUE;
    return impl(collectNumbers(refs), refs);
  },
});
