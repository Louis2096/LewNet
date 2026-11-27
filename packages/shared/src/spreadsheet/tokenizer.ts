import { ERROR_CODES } from './values';

export type TokenType =
  | 'number'
  | 'string'
  | 'error'
  | 'ident'
  | 'sheet'
  | 'op'
  | 'percent'
  | 'lparen'
  | 'rparen'
  | 'sep'
  | 'semicolon'
  | 'colon'
  | 'lbrace'
  | 'rbrace'
  | 'ws'
  | 'unknown';

export interface Token {
  type: TokenType;
  /** Normalized token text (e.g. unescaped string / sheet name). */
  value: string;
  /** Start offset in the source text. */
  start: number;
  /** End offset (exclusive) in the source text. */
  end: number;
  /** True for strings / sheet names without closing quote. */
  unterminated?: boolean;
}

export interface TokenizeOptions {
  /** Decimal separator inside formulas. '.' (default, canonical) or ',' (German style). */
  decimalSep?: '.' | ',';
  /** Offset added to token positions (e.g. 1 to skip a leading '='). */
  offset?: number;
}

const IDENT_START = /[\p{L}_$\\]/u;
const IDENT_PART = /[\p{L}\p{N}_.$]/u;
const ERRORS_BY_LENGTH = [...ERROR_CODES].sort((a, b) => b.length - a.length);

export function tokenize(src: string, options: TokenizeOptions = {}): Token[] {
  const dec = options.decimalSep ?? '.';
  const off = options.offset ?? 0;
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;
  const push = (type: TokenType, value: string, start: number, end: number, extra?: Partial<Token>) => {
    tokens.push({ type, value, start: start + off, end: end + off, ...extra });
  };

  while (i < n) {
    const ch = src[i]!;
    const start = i;

    // whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ' ') {
      while (i < n && /[\s ]/.test(src[i]!)) i++;
      push('ws', src.slice(start, i), start, i);
      continue;
    }

    // string literal
    if (ch === '"') {
      i++;
      let value = '';
      let closed = false;
      while (i < n) {
        const c = src[i]!;
        if (c === '"') {
          if (src[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        value += c;
        i++;
      }
      push('string', value, start, i, closed ? undefined : { unterminated: true });
      continue;
    }

    // quoted sheet name: 'My Sheet'!
    if (ch === "'") {
      i++;
      let value = '';
      let closed = false;
      while (i < n) {
        const c = src[i]!;
        if (c === "'") {
          if (src[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        value += c;
        i++;
      }
      if (closed && src[i] === '!') {
        i++;
        push('sheet', value, start, i);
      } else {
        push('unknown', src.slice(start, i), start, i, { unterminated: !closed });
      }
      continue;
    }

    // error literal
    if (ch === '#') {
      const rest = src.slice(i).toUpperCase();
      const code = ERRORS_BY_LENGTH.find((c) => rest.startsWith(c));
      if (code) {
        i += code.length;
        push('error', code, start, i);
      } else {
        i++;
        push('unknown', '#', start, i);
      }
      continue;
    }

    // number
    const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
    if (isDigit(ch) || (ch === dec && isDigit(src[i + 1]))) {
      let text = '';
      while (isDigit(src[i])) text += src[i++];
      if (src[i] === dec && (isDigit(src[i + 1]) || text.length > 0)) {
        // In German style "1,5" is a decimal number, but "1, 5" (or ",") is a separator.
        if (dec === '.' || isDigit(src[i + 1])) {
          text += '.';
          i++;
          while (isDigit(src[i])) text += src[i++];
        }
      }
      if ((src[i] === 'e' || src[i] === 'E') && (isDigit(src[i + 1]) || ((src[i + 1] === '+' || src[i + 1] === '-') && isDigit(src[i + 2])))) {
        text += 'e';
        i++;
        if (src[i] === '+' || src[i] === '-') text += src[i++];
        while (isDigit(src[i])) text += src[i++];
      }
      // A number directly followed by letters is not a number (e.g. "1A" is invalid);
      // let the parser complain via an unknown token.
      push('number', text, start, i);
      continue;
    }

    // identifier / cell reference / function name / unquoted sheet name
    if (IDENT_START.test(ch)) {
      i++;
      while (i < n && IDENT_PART.test(src[i]!)) i++;
      const word = src.slice(start, i);
      if (src[i] === '!') {
        i++;
        push('sheet', word, start, i);
      } else {
        push('ident', word, start, i);
      }
      continue;
    }

    switch (ch) {
      case '+':
      case '-':
      case '*':
      case '/':
      case '^':
      case '&':
      case '=':
        i++;
        push('op', ch, start, i);
        continue;
      case '<':
        if (src[i + 1] === '=' || src[i + 1] === '>') {
          i += 2;
          push('op', src.slice(start, i), start, i);
        } else {
          i++;
          push('op', '<', start, i);
        }
        continue;
      case '>':
        if (src[i + 1] === '=') {
          i += 2;
          push('op', '>=', start, i);
        } else {
          i++;
          push('op', '>', start, i);
        }
        continue;
      case '%':
        i++;
        push('percent', '%', start, i);
        continue;
      case '(':
        i++;
        push('lparen', '(', start, i);
        continue;
      case ')':
        i++;
        push('rparen', ')', start, i);
        continue;
      case ',':
        i++;
        push('sep', ',', start, i);
        continue;
      case ';':
        i++;
        push('semicolon', ';', start, i);
        continue;
      case ':':
        i++;
        push('colon', ':', start, i);
        continue;
      case '{':
        i++;
        push('lbrace', '{', start, i);
        continue;
      case '}':
        i++;
        push('rbrace', '}', start, i);
        continue;
      default:
        i++;
        push('unknown', ch, start, i);
    }
  }
  return tokens;
}
