/**
 * Conversion between what a user types into a cell and the canonical raw value
 * stored in the document.
 *
 * Canonical raw rules:
 *  - ''                  -> empty
 *  - starts with '='     -> formula (canonical English syntax)
 *  - starts with "'"     -> text (apostrophe is not part of the value)
 *  - canonical number    -> number ("1234.5", "-3", "1e5")
 *  - TRUE / FALSE        -> boolean
 *  - error literal       -> error value (#N/A, ...)
 *  - everything else     -> text
 */
import { parseDateString, serialToHms, serialToYmd } from './dates';
import { isDateFormat, isTextFormat, type Locale } from './format';
import { canonicalizeFormula, localizeFormula } from './parser';
import { ERROR_CODES, FormulaError, type ErrorCode, type Scalar } from './values';

const CANONICAL_NUMBER_RE = /^-?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;

export function isFormulaRaw(raw: string | undefined | null): raw is `=${string}` {
  return !!raw && raw.length > 1 && raw.charCodeAt(0) === 61; /* '=' */
}

/** Interprets a canonical raw (non-formula) value. */
export function rawToLiteral(raw: string | undefined | null): Scalar {
  if (raw === undefined || raw === null || raw === '') return null;
  const first = raw.charCodeAt(0);
  if (first === 39 /* ' */) return raw.slice(1);
  if ((first >= 48 && first <= 57) || first === 45 || first === 46) {
    if (CANONICAL_NUMBER_RE.test(raw)) return Number(raw);
  }
  if (raw === 'TRUE') return true;
  if (raw === 'FALSE') return false;
  if (first === 35 /* # */ && (ERROR_CODES as readonly string[]).includes(raw)) return new FormulaError(raw as ErrorCode);
  return raw;
}

/** Canonical raw for a plain value (e.g. from imports or APIs). */
export function literalToRaw(value: Scalar): string {
  if (value === null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '#NUM!';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof FormulaError) return value.code;
  return textToRaw(value);
}

/** Ensures arbitrary text is stored as text (prefixing an apostrophe if needed). */
export function textToRaw(text: string): string {
  if (text === '') return '';
  if (text.startsWith('=') || text.startsWith("'")) return `'${text}`;
  const lit = rawToLiteral(text);
  return typeof lit === 'string' ? text : `'${text}`;
}

/** Parses a number written in the given locale ("1.234,56" in de, "1,234.56" in en). */
export function parseLocalizedNumber(text: string, locale: Locale): number | null {
  let t = text.trim().replace(/[  ]/g, ' ');
  if (t === '') return null;
  let sign = 1;
  if (t.startsWith('-') || t.startsWith('−')) {
    sign = -1;
    t = t.slice(1).trim();
  } else if (t.startsWith('+')) {
    t = t.slice(1).trim();
  }
  if (t === '') return null;
  let normalized: string | null = null;
  if (locale === 'de') {
    if (/^(\d+(,\d*)?|,\d+)([eE][+-]?\d+)?$/.test(t)) normalized = t.replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(t)) normalized = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}( \d{3})+(,\d*)?$/.test(t)) normalized = t.replace(/ /g, '').replace(',', '.');
    else if (/^\d+\.\d+$/.test(t)) normalized = t; // tolerate "3.5"
  } else {
    if (/^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) normalized = t;
    else if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) normalized = t.replace(/,/g, '');
    else if (/^\d{1,3}( \d{3})+(\.\d*)?$/.test(t)) normalized = t.replace(/ /g, '');
  }
  if (normalized === null) return null;
  if (normalized.endsWith('.')) normalized = normalized.slice(0, -1);
  const n = Number(normalized);
  return Number.isFinite(n) ? sign * n : null;
}

const CURRENCIES: Array<{ re: RegExp; format: string }> = [
  { re: /^(?:€|EUR)\s*(.+)$|^(.+?)\s*(?:€|EUR)$/i, format: '#,##0.00 "€"' },
  { re: /^(?:\$|USD)\s*(.+)$|^(.+?)\s*(?:\$|USD)$/i, format: '"$"#,##0.00' },
  { re: /^(?:£|GBP)\s*(.+)$|^(.+?)\s*(?:£|GBP)$/i, format: '"£"#,##0.00' },
  { re: /^CHF\s*(.+)$|^(.+?)\s*CHF$/i, format: '#,##0.00 "CHF"' },
];

export interface ParsedInput {
  /** Canonical raw value to store. */
  raw: string;
  /** Number format suggested by the input (e.g. "50 %" -> "0%"). */
  format?: string;
  /** Parse error message for formulas. */
  error?: string;
}

function decimalsIn(text: string, locale: Locale): number {
  const sep = locale === 'de' ? ',' : '.';
  const i = text.lastIndexOf(sep);
  if (i < 0) return 0;
  return text.length - i - 1 - (text.slice(i + 1).match(/\D/g)?.length ?? 0);
}

/**
 * Converts user input to a canonical raw value. `currentFormat` is the format
 * of the target cell (used to keep text cells as text and avoid overriding formats).
 */
export function parseUserInput(text: string, locale: Locale = 'de', currentFormat?: string): ParsedInput {
  if (text === '') return { raw: '' };
  if (text.startsWith('=') && text.length > 1) {
    const r = canonicalizeFormula(text, locale);
    return { raw: r.formula, error: r.error?.message };
  }
  if (text.startsWith("'")) return { raw: text };
  if (isTextFormat(currentFormat)) return { raw: textToRaw(text) };

  const trimmed = text.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE' || upper === 'WAHR') return { raw: 'TRUE' };
  if (upper === 'FALSE' || upper === 'FALSCH') return { raw: 'FALSE' };
  if ((ERROR_CODES as readonly string[]).includes(upper)) return { raw: upper };

  const keepFormat = !!currentFormat && currentFormat !== '' && !/^general$/i.test(currentFormat);

  // plain numbers
  const n = parseLocalizedNumber(trimmed, locale);
  if (n !== null) return { raw: String(n) };

  // percentages
  if (/%$/.test(trimmed)) {
    const p = parseLocalizedNumber(trimmed.slice(0, -1), locale);
    if (p !== null) {
      const dec = Math.min(2, decimalsIn(trimmed.slice(0, -1).trim(), locale));
      return { raw: String(Number((p / 100).toPrecision(15))), format: keepFormat ? undefined : dec > 0 ? `0.${'0'.repeat(dec)}%` : '0%' };
    }
  }

  // currencies
  for (const c of CURRENCIES) {
    const m = c.re.exec(trimmed);
    if (!m) continue;
    const inner = (m[1] ?? m[2] ?? '').trim();
    const v = parseLocalizedNumber(inner, locale);
    if (v !== null) return { raw: String(v), format: keepFormat ? undefined : c.format };
  }

  // dates and times
  const d = parseDateString(trimmed);
  if (d) {
    let format: string | undefined;
    if (!isDateFormat(currentFormat)) {
      if (!d.hasDate) format = /:\d{2}:\d{2}$/.test(trimmed) ? 'hh:mm:ss' : 'hh:mm';
      else if (d.hasTime) format = locale === 'de' ? 'dd.mm.yyyy hh:mm' : 'yyyy-mm-dd hh:mm';
      else format = locale === 'de' ? 'dd.mm.yyyy' : 'yyyy-mm-dd';
    }
    return { raw: String(Number(d.serial.toPrecision(15))), format };
  }

  return { raw: textToRaw(text) };
}

/**
 * Text shown in the cell editor for a raw value (inverse of parseUserInput):
 * numbers use the locale's decimal separator, dates are shown as dates and
 * formulas use the locale's notation (German: =SUMME(A1;2,5)).
 */
export function rawToEditText(raw: string | undefined, locale: Locale = 'de', format?: string): string {
  if (!raw) return '';
  if (isFormulaRaw(raw)) return localizeFormula(raw, locale);
  const lit = rawToLiteral(raw);
  if (typeof lit === 'number') {
    if (isDateFormat(format) && lit >= 0) {
      const { y, m, d } = serialToYmd(lit);
      const { h, mi, s } = serialToHms(lit);
      const hasTime = lit % 1 !== 0;
      const datePart = locale === 'de' ? `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}` : `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (lit < 1) return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}${s ? `:${String(s).padStart(2, '0')}` : ''}`;
      return hasTime ? `${datePart} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}${s ? `:${String(s).padStart(2, '0')}` : ''}` : datePart;
    }
    if (format && /%/.test(format) && !isDateFormat(format)) {
      const pct = Number((lit * 100).toPrecision(15));
      return `${String(pct).replace('.', locale === 'de' ? ',' : '.')}%`;
    }
    const s = Math.abs(lit) >= 1e15 || (lit !== 0 && Math.abs(lit) < 1e-9) ? String(lit) : String(Number(lit.toPrecision(15)));
    return locale === 'de' ? s.replace('.', ',') : s;
  }
  if (typeof lit === 'boolean') return locale === 'de' ? (lit ? 'WAHR' : 'FALSCH') : lit ? 'TRUE' : 'FALSE';
  if (raw.startsWith("'")) {
    // keep the apostrophe if the text would otherwise be interpreted differently
    const inner = raw.slice(1);
    const reparsed = parseUserInput(inner, locale);
    const staysText =
      reparsed.format === undefined &&
      typeof rawToLiteral(reparsed.raw) === 'string' &&
      !inner.startsWith('=') &&
      !inner.startsWith("'");
    return staysText ? inner : raw;
  }
  return raw;
}

