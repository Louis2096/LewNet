import { parseCellRef, parseColRef, parseRowRef, MAX_COLS, MAX_ROWS } from './address';
import type { BinaryOp, Node, RangeEnd } from './ast';
import { printFormula, printNode } from './ast';
import { germanFunctionName, resolveFunctionName } from './functionNames';
import { tokenize, type Token } from './tokenizer';
import type { ErrorCode } from './values';

export class ParseError extends Error {
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.name = 'ParseError';
    this.position = position;
  }
}

export interface ParseOptions {
  /** 'en' (canonical): '.' decimals, ',' or ';' separators. 'de': ',' decimals, ';' separators. */
  style?: 'en' | 'de';
}

// Excel operator precedence (higher binds tighter).
const BINARY_BP: Record<string, number> = {
  '=': 10,
  '<>': 10,
  '<': 10,
  '>': 10,
  '<=': 10,
  '>=': 10,
  '&': 20,
  '+': 30,
  '-': 30,
  '*': 40,
  '/': 40,
  '^': 50,
};
const UNARY_BP = 60;
const PERCENT_BP = 70;

class Parser {
  private pos = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly length: number,
  ) {}

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private fail(message: string, token?: Token): never {
    throw new ParseError(message, token ? token.start : this.length);
  }

  parse(): Node {
    if (this.tokens.length === 0) this.fail('Leere Formel');
    const node = this.expression(0);
    const rest = this.peek();
    if (rest) this.fail(`Unerwartetes Zeichen „${rest.value}“`, rest);
    return node;
  }

  private expression(minBP: number): Node {
    let left = this.prefix();
    for (;;) {
      const t = this.peek();
      if (!t) break;
      if (t.type === 'percent') {
        if (PERCENT_BP <= minBP) break;
        this.next();
        left = { type: 'percent', arg: left };
        continue;
      }
      if (t.type === 'op') {
        const bp = BINARY_BP[t.value];
        if (bp === undefined || bp <= minBP) break;
        this.next();
        const right = this.expression(bp);
        left = { type: 'binary', op: t.value as BinaryOp, left, right };
        continue;
      }
      break;
    }
    return left;
  }

  private prefix(): Node {
    const t = this.next();
    if (!t) this.fail('Unerwartetes Ende der Formel');
    switch (t.type) {
      case 'op':
        if (t.value === '-' || t.value === '+') {
          const arg = this.expression(UNARY_BP);
          return { type: 'unary', op: t.value, arg };
        }
        return this.fail(`Unerwarteter Operator „${t.value}“`, t);
      case 'number': {
        const range = this.tryReference(undefined, t);
        if (range) return range;
        const value = Number(t.value);
        if (!Number.isFinite(value)) this.fail('Ungültige Zahl', t);
        return { type: 'num', value };
      }
      case 'string':
        if (t.unterminated) this.fail('Fehlendes schließendes Anführungszeichen', t);
        return { type: 'str', value: t.value };
      case 'error':
        return { type: 'err', code: t.value as ErrorCode };
      case 'lparen': {
        const expr = this.expression(0);
        const close = this.next();
        if (!close || close.type !== 'rparen') this.fail('Fehlende schließende Klammer', close);
        return { type: 'paren', expr };
      }
      case 'lbrace':
        return this.arrayLiteral();
      case 'sheet': {
        const refTok = this.next();
        if (!refTok) this.fail('Bezug nach Tabellenname erwartet');
        const ref = this.tryReference(t.value, refTok);
        if (!ref) this.fail('Ungültiger Bezug', refTok);
        return ref;
      }
      case 'ident': {
        const after = this.peek();
        if (after && after.type === 'lparen') return this.call(t);
        const ref = this.tryReference(undefined, t);
        if (ref) return ref;
        const name = resolveFunctionName(t.value);
        if (name === 'TRUE') return { type: 'bool', value: true };
        if (name === 'FALSE') return { type: 'bool', value: false };
        return { type: 'name', name: t.value.toUpperCase() };
      }
      default:
        return this.fail(`Unerwartetes Zeichen „${t.value}“`, t);
    }
  }

  /** Parses a cell reference, cell range, column range or row range starting at `first`. */
  private tryReference(sheet: string | undefined, first: Token): Node | null {
    const colonNext = this.peek()?.type === 'colon';
    if (first.type === 'ident') {
      const cell = parseCellRef(first.value);
      if (cell) {
        if (colonNext) {
          const second = this.peek(1);
          const cell2 = second && second.type === 'ident' ? parseCellRef(second.value) : null;
          if (!cell2) this.fail('Ungültiger Bereich', second ?? first);
          this.pos += 2;
          return normalizeRange({ type: 'range', sheet, kind: 'cells', start: cell, end: cell2 });
        }
        return { type: 'ref', sheet, ref: cell };
      }
      const col = parseColRef(first.value);
      if (col && colonNext) {
        const second = this.peek(1);
        const col2 = second && second.type === 'ident' ? parseColRef(second.value) : null;
        if (col2) {
          this.pos += 2;
          return normalizeRange({
            type: 'range',
            sheet,
            kind: 'cols',
            start: { row: 0, col: col.col, rowAbs: false, colAbs: col.abs },
            end: { row: MAX_ROWS - 1, col: col2.col, rowAbs: false, colAbs: col2.abs },
          });
        }
      }
    }
    if ((first.type === 'number' || first.type === 'ident') && colonNext) {
      const row = /^\$?\d+$/.test(first.value) ? parseRowRef(first.value) : null;
      if (row) {
        const second = this.peek(1);
        const row2 =
          second && (second.type === 'number' || second.type === 'ident') && /^\$?\d+$/.test(second.value)
            ? parseRowRef(second.value)
            : null;
        if (!row2) this.fail('Ungültiger Zeilenbereich', second ?? first);
        this.pos += 2;
        return normalizeRange({
          type: 'range',
          sheet,
          kind: 'rows',
          start: { row: row.row, col: 0, rowAbs: row.abs, colAbs: false },
          end: { row: row2.row, col: MAX_COLS - 1, rowAbs: row2.abs, colAbs: false },
        });
      }
    }
    return null;
  }

  private call(nameTok: Token): Node {
    this.next(); // '('
    const args: Node[] = [];
    const name = resolveFunctionName(nameTok.value);
    if (this.peek()?.type === 'rparen') {
      this.next();
      return { type: 'call', name, args };
    }
    for (;;) {
      const p = this.peek();
      if (!p) this.fail(`Fehlende schließende Klammer bei ${name}`);
      if (p.type === 'sep' || p.type === 'semicolon' || p.type === 'rparen') {
        args.push({ type: 'missing' });
      } else {
        args.push(this.expression(0));
      }
      const t = this.next();
      if (!t) this.fail(`Fehlende schließende Klammer bei ${name}`);
      if (t.type === 'rparen') break;
      if (t.type === 'sep' || t.type === 'semicolon') continue;
      this.fail(`„,“ oder „)“ erwartet, gefunden „${t.value}“`, t);
    }
    return { type: 'call', name, args };
  }

  private arrayConstant(): Node {
    const t = this.next();
    if (!t) this.fail('Unerwartetes Ende im Array');
    if (t.type === 'op' && (t.value === '-' || t.value === '+')) {
      const n = this.next();
      if (!n || n.type !== 'number') this.fail('Zahl erwartet', n);
      const v = Number(n.value);
      return { type: 'num', value: t.value === '-' ? -v : v };
    }
    if (t.type === 'number') return { type: 'num', value: Number(t.value) };
    if (t.type === 'string') return { type: 'str', value: t.value };
    if (t.type === 'error') return { type: 'err', code: t.value as ErrorCode };
    if (t.type === 'ident') {
      const name = resolveFunctionName(t.value);
      if (name === 'TRUE') return { type: 'bool', value: true };
      if (name === 'FALSE') return { type: 'bool', value: false };
    }
    return this.fail('Nur Konstanten sind in Arrays erlaubt', t);
  }

  private arrayLiteral(): Node {
    const rows: Node[][] = [[]];
    for (;;) {
      rows[rows.length - 1]!.push(this.arrayConstant());
      const t = this.next();
      if (!t) this.fail('Fehlende schließende geschweifte Klammer');
      if (t.type === 'rbrace') break;
      if (t.type === 'sep') continue;
      if (t.type === 'semicolon') {
        rows.push([]);
        continue;
      }
      this.fail('Ungültiges Array', t);
    }
    const width = rows[0]!.length;
    if (rows.some((r) => r.length !== width)) this.fail('Alle Zeilen eines Arrays müssen gleich lang sein');
    return { type: 'array', rows };
  }
}

function normalizeRange(node: Extract<Node, { type: 'range' }>): Node {
  const s = node.start;
  const e = node.end;
  let start: RangeEnd = { ...s };
  let end: RangeEnd = { ...e };
  if (s.row > e.row) {
    start = { ...start, row: e.row, rowAbs: e.rowAbs };
    end = { ...end, row: s.row, rowAbs: s.rowAbs };
  }
  if (s.col > e.col) {
    start = { ...start, col: e.col, colAbs: e.colAbs };
    end = { ...end, col: s.col, colAbs: s.colAbs };
  }
  return { ...node, start, end };
}

/** Parses a formula. A leading '=' is optional. Throws ParseError. */
export function parseFormula(text: string, options: ParseOptions = {}): Node {
  let body = text;
  let offset = 0;
  if (body.startsWith('=')) {
    body = body.slice(1);
    offset = 1;
  }
  const tokens = tokenize(body, { decimalSep: options.style === 'de' ? ',' : '.', offset }).filter(
    (t) => t.type !== 'ws',
  );
  return new Parser(tokens, text.length).parse();
}

export interface CanonicalizeResult {
  /** Canonical formula text (starting with '='), or the input if it could not be parsed. */
  formula: string;
  ast?: Node;
  error?: ParseError;
}

/**
 * Converts user input into canonical formula text (English function names,
 * ',' separators, '.' decimals). In German locale the German notation is tried
 * first (like German Excel: "1,5" is a decimal number, ';' separates arguments);
 * formulas that only parse in English notation (e.g. "=ROUND(A1,2)") still work.
 */
export function canonicalizeFormula(text: string, locale: 'de' | 'en' = 'de'): CanonicalizeResult {
  const attempts: Array<'en' | 'de'> = locale === 'de' ? ['de', 'en'] : ['en'];
  let firstError: ParseError | undefined;
  for (const style of attempts) {
    try {
      const ast = parseFormula(text, { style });
      return { formula: printFormula(ast), ast };
    } catch (e) {
      if (e instanceof ParseError) {
        firstError ??= e;
        continue;
      }
      throw e;
    }
  }
  return { formula: text, error: firstError };
}

function printGerman(node: Node): string {
  switch (node.type) {
    case 'num':
      return printNode(node).replace('.', ',');
    case 'bool':
      return node.value ? 'WAHR' : 'FALSCH';
    case 'unary':
      return node.op + printGerman(node.arg);
    case 'percent':
      return `${printGerman(node.arg)}%`;
    case 'binary':
      return printGerman(node.left) + node.op + printGerman(node.right);
    case 'call':
      return `${germanFunctionName(node.name) ?? node.name}(${node.args.map(printGerman).join(';')})`;
    case 'paren':
      return `(${printGerman(node.expr)})`;
    case 'array':
      // ", " (with space) keeps column separators apart from decimal commas
      return `{${node.rows.map((r) => r.map(printGerman).join(', ')).join(';')}}`;
    default:
      return printNode(node);
  }
}

/**
 * Formats a canonical formula for display and editing in the given locale – the
 * inverse of canonicalizeFormula. German: German function names, ';' between
 * arguments, decimal commas, WAHR/FALSCH. Unparsable formulas are returned unchanged.
 */
export function localizeFormula(formula: string, locale: 'de' | 'en' = 'de'): string {
  if (locale !== 'de' || !formula.startsWith('=')) return formula;
  try {
    return `=${printGerman(parseFormula(formula, { style: 'en' }))}`;
  } catch {
    return formula;
  }
}
