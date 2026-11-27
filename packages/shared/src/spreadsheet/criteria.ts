import { compareScalars, FormulaError, normalizeFloat, parseNumericString, type Scalar } from './values';

/** Converts an Excel wildcard pattern (*, ?, ~ escape) into a case-insensitive RegExp. */
export function wildcardToRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1]!)) {
      re += escapeRe(pattern[i + 1]!);
      i++;
    } else if (ch === '*') re += '[\\s\\S]*';
    else if (ch === '?') re += '[\\s\\S]';
    else re += escapeRe(ch);
  }
  return new RegExp(`^${re}$`, 'i');
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasWildcards(s: string): boolean {
  return /(^|[^~])[*?]/.test(s);
}

export type Predicate = (v: Scalar) => boolean;

/** Builds a predicate for COUNTIF / SUMIF style criteria like ">5", "<>x", "a*", 10, TRUE. */
export function makeCriteria(criteria: Scalar): Predicate {
  if (criteria instanceof FormulaError) return (v) => v instanceof FormulaError && v.code === criteria.code;
  if (typeof criteria === 'number') {
    const c = normalizeFloat(criteria);
    return (v) => {
      if (typeof v === 'number') return normalizeFloat(v) === c;
      if (typeof v === 'string') {
        const n = parseNumericString(v);
        return n !== null && normalizeFloat(n) === c;
      }
      return false;
    };
  }
  if (typeof criteria === 'boolean') return (v) => v === criteria;
  if (criteria === null) return (v) => v === null || v === '';

  const text = criteria;
  let op = '=';
  let operand = text;
  const m = /^(<=|>=|<>|=|<|>)/.exec(text);
  if (m) {
    op = m[1]!;
    operand = text.slice(op.length);
  }

  const num = parseNumericString(operand);
  if (num !== null) {
    const c = normalizeFloat(num);
    return (v) => {
      let x: number | null = null;
      if (typeof v === 'number') x = normalizeFloat(v);
      else if (typeof v === 'string' && op === '=') {
        const p = parseNumericString(v);
        x = p === null ? null : normalizeFloat(p);
      }
      if (x === null) return op === '<>';
      switch (op) {
        case '=':
          return x === c;
        case '<>':
          return x !== c;
        case '<':
          return x < c;
        case '>':
          return x > c;
        case '<=':
          return x <= c;
        case '>=':
          return x >= c;
      }
      return false;
    };
  }

  const upper = operand.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE' || upper === 'WAHR' || upper === 'FALSCH') {
    const b = upper === 'TRUE' || upper === 'WAHR';
    if (op === '=') return (v) => v === b;
    if (op === '<>') return (v) => v !== b;
  }

  if (op === '=' || op === '<>') {
    let match: Predicate;
    if (operand === '') {
      match = (v) => v === null || v === '';
    } else if (hasWildcards(operand)) {
      const re = wildcardToRegExp(operand);
      match = (v) => typeof v === 'string' && re.test(v);
    } else {
      const lower = operand.replace(/~([*?~])/g, '$1').toLowerCase();
      match = (v) => typeof v === 'string' && v.toLowerCase() === lower;
    }
    if (op === '<>') return (v) => !match(v);
    // Plain "" criteria (no operator) matches empty cells; "=" with empty operand matches only empty
    return match;
  }

  // text comparison < > <= >=
  return (v) => {
    if (typeof v !== 'string') return false;
    const r = compareScalars(v, operand);
    switch (op) {
      case '<':
        return r < 0;
      case '>':
        return r > 0;
      case '<=':
        return r <= 0;
      case '>=':
        return r >= 0;
    }
    return false;
  };
}
