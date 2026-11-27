import type { Node } from './ast';
import type { Matrix, Scalar, Value } from './values';

/** Environment the evaluator uses to resolve references. */
export interface EvalEnv {
  /** Sheet id of the cell being evaluated. */
  sheetId: string;
  row: number;
  col: number;
  /** Resolves a sheet name (case-insensitive) to its id. */
  resolveSheet(name: string): string | undefined;
  getValue(sheetId: string, row: number, col: number): Scalar;
  getRange(sheetId: string, r1: number, c1: number, r2: number, c2: number): Matrix;
  /** Used extent of a sheet: number of rows/cols that may contain data. */
  getUsedBounds(sheetId: string): { rows: number; cols: number };
  isFormula?(sheetId: string, row: number, col: number): boolean;
  now(): Date;
  random(): number;
  locale: 'de' | 'en';
}

export interface FnContext {
  env: EvalEnv;
  node: Extract<Node, { type: 'call' }>;
  /** Evaluates a node; references become matrices (so functions can see ranges). */
  evalArg(node: Node): Value;
  /** Evaluates a node to a value; single cell references become scalars. */
  evaluate(node: Node): Value;
  /** Resolves a reference node to its sheet + coordinates (for ROW/COLUMN etc.). */
  refInfo(node: Node): { sheetId: string; r1: number; c1: number; r2: number; c2: number } | null;
}

export type FunctionCategory = 'math' | 'stat' | 'logical' | 'text' | 'date' | 'lookup' | 'info' | 'finance';

export interface FunctionDef {
  name: string;
  category: FunctionCategory;
  min: number;
  max: number;
  /** Short German description and argument signature for the UI. */
  description: string;
  args: string;
  volatile?: boolean;
  /** Eager implementation: arguments already evaluated via evalArg. */
  impl?: (args: Value[], ctx: FnContext) => Value;
  /** Lazy implementation: receives the argument nodes. */
  lazy?: (args: Node[], ctx: FnContext) => Value;
}
