import type { FunctionDef } from '../types';
import {
  ERR,
  FormulaError,
  isMatrix,
  parseNumericString,
  toBoolean,
  toNumber,
  toText,
  type Matrix,
  type Scalar,
  type Value,
} from '../values';

export const registry = new Map<string, FunctionDef>();

export function define(def: FunctionDef): void {
  registry.set(def.name, def);
}

/** Converts a value to a scalar. 1x1 matrices are unwrapped; larger ranges are an error. */
export function scalar(v: Value): Scalar {
  if (isMatrix(v)) {
    if (v.length === 1 && v[0]!.length === 1) return v[0]![0] ?? null;
    if (v.length === 0) return null;
    throw ERR.VALUE;
  }
  return v;
}

export function num(v: Value): number {
  return toNumber(scalar(v));
}

/** Optional numeric argument: absent -> default, present but empty -> 0 (Excel semantics). */
export function optNum(v: Value | undefined, def: number): number {
  if (v === undefined) return def;
  return toNumber(scalar(v));
}

export function int(v: Value): number {
  return Math.trunc(num(v));
}

export function str(v: Value): string {
  return toText(scalar(v));
}

export function bool(v: Value): boolean {
  return toBoolean(scalar(v));
}

/** Optional boolean argument: absent -> default, present but empty -> FALSE (Excel semantics). */
export function optBool(v: Value | undefined, def: boolean): boolean {
  if (v === undefined) return def;
  return toBoolean(scalar(v));
}

export function matrix(v: Value): Matrix {
  return isMatrix(v) ? v : [[v]];
}

export function flatten(v: Value): Scalar[] {
  if (!isMatrix(v)) return [v];
  const out: Scalar[] = [];
  for (const row of v) for (const x of row) out.push(x);
  return out;
}

/** Throws the first error contained in a value. */
export function throwIfError(v: Value): void {
  if (v instanceof FormulaError) throw v;
  if (isMatrix(v)) for (const row of v) for (const x of row) if (x instanceof FormulaError) throw x;
}

/**
 * Aggregate semantics (SUM, AVERAGE, MIN, ...): inside ranges only numbers count,
 * direct arguments are coerced (TRUE -> 1, "3" -> 3). Errors propagate.
 */
export function collectNumbers(args: Value[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    if (isMatrix(a)) {
      for (const row of a) {
        for (const x of row) {
          if (typeof x === 'number') out.push(x);
          else if (x instanceof FormulaError) throw x;
        }
      }
    } else if (a !== null) {
      out.push(toNumber(a));
    }
  }
  return out;
}

/** Like collectNumbers but text and booleans inside ranges count as 0 / 1 (AVERAGEA etc.). */
export function collectNumbersA(args: Value[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    if (isMatrix(a)) {
      for (const row of a) {
        for (const x of row) {
          if (typeof x === 'number') out.push(x);
          else if (typeof x === 'boolean') out.push(x ? 1 : 0);
          else if (typeof x === 'string') out.push(0);
          else if (x instanceof FormulaError) throw x;
        }
      }
    } else if (a !== null) {
      out.push(toNumber(a));
    }
  }
  return out;
}

export function checkFinite(n: number): number {
  if (!Number.isFinite(n)) throw ERR.NUM;
  return n;
}

/** Excel-compatible rounding (half away from zero), robust against binary float artifacts. */
export function roundTo(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x;
  const d = Math.trunc(digits);
  if (d > 15) return x;
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  if (d >= 0) {
    const f = Math.pow(10, d);
    const shifted = Number((abs * f).toPrecision(15));
    return sign * (Math.round(shifted) / f);
  }
  const f = Math.pow(10, -d);
  return sign * Math.round(Number((abs / f).toPrecision(15))) * f;
}

export function roundUpTo(x: number, digits: number): number {
  const d = Math.trunc(digits);
  const f = Math.pow(10, d);
  const sign = x < 0 ? -1 : 1;
  const v = Number((Math.abs(x) * f).toPrecision(15));
  return (sign * Math.ceil(v)) / f;
}

export function roundDownTo(x: number, digits: number): number {
  const d = Math.trunc(digits);
  const f = Math.pow(10, d);
  const sign = x < 0 ? -1 : 1;
  const v = Number((Math.abs(x) * f).toPrecision(15));
  return (sign * Math.floor(v)) / f;
}

/** Numbers from a range for lookups: keeps all scalars in order. */
export function vector(v: Value): Scalar[] {
  const m = matrix(v);
  if (m.length === 1) return m[0]!.slice();
  if (m.every((r) => r.length === 1)) return m.map((r) => r[0] ?? null);
  throw ERR.VALUE;
}

export function isNumericText(s: string): boolean {
  return parseNumericString(s) !== null;
}
