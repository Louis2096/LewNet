import { colName, formatCellRef, quoteSheetName, type CellRef } from './address';
import type { ErrorCode } from './values';

export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

export interface RangeEnd {
  row: number;
  col: number;
  rowAbs: boolean;
  colAbs: boolean;
}

export type Node =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'bool'; value: boolean }
  | { type: 'err'; code: ErrorCode }
  | { type: 'ref'; sheet?: string; ref: CellRef }
  /**
   * kind 'cells': A1:B2, 'cols': A:B (rows ignored), 'rows': 1:3 (cols ignored)
   */
  | { type: 'range'; sheet?: string; kind: 'cells' | 'cols' | 'rows'; start: RangeEnd; end: RangeEnd }
  | { type: 'unary'; op: '-' | '+'; arg: Node }
  | { type: 'percent'; arg: Node }
  | { type: 'binary'; op: BinaryOp; left: Node; right: Node }
  | { type: 'call'; name: string; args: Node[] }
  | { type: 'name'; name: string }
  | { type: 'paren'; expr: Node }
  | { type: 'array'; rows: Node[][] }
  | { type: 'missing' };

export type NodeOf<T extends Node['type']> = Extract<Node, { type: T }>;

function formatNumber(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  const s = String(n);
  return s.replace('e', 'E');
}

function sheetPrefix(sheet: string | undefined): string {
  return sheet === undefined ? '' : `${quoteSheetName(sheet)}!`;
}

/** Prints an AST back to canonical formula text (without the leading '='). */
export function printNode(node: Node): string {
  switch (node.type) {
    case 'num':
      return formatNumber(node.value);
    case 'str':
      return `"${node.value.replace(/"/g, '""')}"`;
    case 'bool':
      return node.value ? 'TRUE' : 'FALSE';
    case 'err':
      return node.code;
    case 'ref':
      return sheetPrefix(node.sheet) + formatCellRef(node.ref);
    case 'range': {
      const p = sheetPrefix(node.sheet);
      if (node.kind === 'cols') {
        return `${p}${node.start.colAbs ? '$' : ''}${colName(node.start.col)}:${node.end.colAbs ? '$' : ''}${colName(node.end.col)}`;
      }
      if (node.kind === 'rows') {
        return `${p}${node.start.rowAbs ? '$' : ''}${node.start.row + 1}:${node.end.rowAbs ? '$' : ''}${node.end.row + 1}`;
      }
      return `${p}${formatCellRef(node.start)}:${formatCellRef(node.end)}`;
    }
    case 'unary':
      return node.op + printNode(node.arg);
    case 'percent':
      return `${printNode(node.arg)}%`;
    case 'binary':
      return printNode(node.left) + node.op + printNode(node.right);
    case 'call':
      return `${node.name}(${node.args.map(printNode).join(',')})`;
    case 'name':
      return node.name;
    case 'paren':
      return `(${printNode(node.expr)})`;
    case 'array':
      return `{${node.rows.map((r) => r.map(printNode).join(',')).join(';')}}`;
    case 'missing':
      return '';
  }
}

export function printFormula(node: Node): string {
  return `=${printNode(node)}`;
}

/** Depth-first visit of all nodes. */
export function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  switch (node.type) {
    case 'unary':
    case 'percent':
      walk(node.arg, visit);
      break;
    case 'binary':
      walk(node.left, visit);
      walk(node.right, visit);
      break;
    case 'call':
      node.args.forEach((a) => walk(a, visit));
      break;
    case 'paren':
      walk(node.expr, visit);
      break;
    case 'array':
      node.rows.forEach((r) => r.forEach((a) => walk(a, visit)));
      break;
    default:
      break;
  }
}

/**
 * Rebuilds the tree bottom-up. `fn` may return a replacement for a node
 * (after its children have been mapped) or the node itself.
 */
export function mapNode(node: Node, fn: (n: Node) => Node): Node {
  let mapped: Node;
  switch (node.type) {
    case 'unary':
      mapped = { ...node, arg: mapNode(node.arg, fn) };
      break;
    case 'percent':
      mapped = { ...node, arg: mapNode(node.arg, fn) };
      break;
    case 'binary':
      mapped = { ...node, left: mapNode(node.left, fn), right: mapNode(node.right, fn) };
      break;
    case 'call':
      mapped = { ...node, args: node.args.map((a) => mapNode(a, fn)) };
      break;
    case 'paren':
      mapped = { ...node, expr: mapNode(node.expr, fn) };
      break;
    case 'array':
      mapped = { ...node, rows: node.rows.map((r) => r.map((a) => mapNode(a, fn))) };
      break;
    default:
      mapped = node;
  }
  return fn(mapped);
}
