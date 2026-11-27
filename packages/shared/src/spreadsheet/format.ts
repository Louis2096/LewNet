/**
 * Excel number format codes (subset) and locale-aware value formatting.
 * Format codes are stored in Excel's invariant notation ('.' decimal, ',' thousands)
 * and rendered with the separators of the given locale.
 */
import { serialToHms, serialToYmd, serialWeekday } from './dates';
import { FormulaError, type Scalar } from './values';

export type Locale = 'de' | 'en';

interface LocaleInfo {
  decimal: string;
  group: string;
  days: string[];
  daysShort: string[];
  months: string[];
  monthsShort: string[];
  trueText: string;
  falseText: string;
}

export const LOCALES: Record<Locale, LocaleInfo> = {
  de: {
    decimal: ',',
    group: '.',
    days: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
    daysShort: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
    months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    monthsShort: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
    trueText: 'WAHR',
    falseText: 'FALSCH',
  },
  en: {
    decimal: '.',
    group: ',',
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    daysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    trueText: 'TRUE',
    falseText: 'FALSE',
  },
};

export interface FormatResult {
  text: string;
  color?: string;
  /** Default horizontal alignment derived from the value type. */
  align: 'left' | 'right' | 'center';
}

const COLORS: Record<string, string> = {
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  green: '#008000',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
  schwarz: '#000000',
  blau: '#0000ff',
  grün: '#008000',
  rot: '#ff0000',
  weiss: '#ffffff',
  weiß: '#ffffff',
  gelb: '#ffff00',
};

type DateTok = 'yyyy' | 'yy' | 'm' | 'mm' | 'mmm' | 'mmmm' | 'mmmmm' | 'd' | 'dd' | 'ddd' | 'dddd' | 'h' | 'hh' | 'M' | 'MM' | 's' | 'ss' | 'ampm' | 'ap' | 'H' | 'HM' | 'HS' | 'frac';

type FmtToken =
  | { t: 'lit'; v: string }
  | { t: 'num' }
  | { t: 'date'; v: DateTok; n?: number }
  | { t: 'text' };

interface Section {
  kind: 'number' | 'date' | 'text' | 'general';
  tokens: FmtToken[];
  color?: string;
  condition?: { op: string; value: number };
  // number formatting details
  intPattern: string;
  fracPattern: string;
  grouping: boolean;
  percent: number;
  scale: number;
  exponent?: { sign: '+' | '-'; digits: number };
  hasNumber: boolean;
}

interface CompiledFormat {
  sections: Section[];
  isDate: boolean;
  isText: boolean;
  isGeneral: boolean;
}

const cache = new Map<string, CompiledFormat>();

function splitSections(code: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '"') inQuote = !inQuote;
    if (ch === '\\' && !inQuote && i + 1 < code.length) {
      cur += ch + code[++i];
      continue;
    }
    if (ch === ';' && !inQuote) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function compileSection(src: string): Section {
  const sec: Section = {
    kind: 'number',
    tokens: [],
    intPattern: '',
    fracPattern: '',
    grouping: false,
    percent: 0,
    scale: 0,
    hasNumber: false,
  };
  const tokens = sec.tokens;
  let numState: 'none' | 'int' | 'frac' | 'done' = 'none';
  let isDate = false;
  let isText = false;
  const lit = (v: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last.t === 'lit') last.v += v;
    else tokens.push({ t: 'lit', v });
  };
  const endNumber = () => {
    if (numState === 'int' || numState === 'frac') numState = 'done';
  };

  if (/^\s*(general|standard)\s*$/i.test(src)) {
    sec.kind = 'general';
    return sec;
  }

  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    const lower = ch.toLowerCase();
    if (ch === '"') {
      endNumber();
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== '"') s += src[j++];
      lit(s);
      i = j + 1;
      continue;
    }
    if (ch === '\\') {
      endNumber();
      lit(src[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (ch === '_') {
      endNumber();
      lit(' ');
      i += 2;
      continue;
    }
    if (ch === '*') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      const close = src.indexOf(']', i);
      const inner = close > i ? src.slice(i + 1, close) : '';
      i = close > i ? close + 1 : src.length;
      const low = inner.toLowerCase();
      if (COLORS[low]) {
        sec.color = COLORS[low];
      } else if (/^color\d+$/i.test(inner)) {
        // unsupported palette colors are ignored
      } else if (/^(<=|>=|<>|<|>|=)-?\d+(\.\d+)?$/.test(inner)) {
        const m = /^(<=|>=|<>|<|>|=)(.*)$/.exec(inner)!;
        sec.condition = { op: m[1]!, value: Number(m[2]) };
      } else if (inner.startsWith('$')) {
        const sym = inner.slice(1).split('-')[0] ?? '';
        if (sym) {
          endNumber();
          lit(sym);
        }
      } else if (/^h+$/i.test(inner)) {
        isDate = true;
        tokens.push({ t: 'date', v: 'H', n: inner.length });
      } else if (/^m+$/i.test(inner)) {
        isDate = true;
        tokens.push({ t: 'date', v: 'HM', n: inner.length });
      } else if (/^s+$/i.test(inner)) {
        isDate = true;
        tokens.push({ t: 'date', v: 'HS', n: inner.length });
      }
      continue;
    }
    if (ch === '@') {
      endNumber();
      isText = true;
      tokens.push({ t: 'text' });
      i++;
      continue;
    }
    if (src.slice(i, i + 5).toUpperCase() === 'AM/PM') {
      isDate = true;
      tokens.push({ t: 'date', v: 'ampm' });
      i += 5;
      continue;
    }
    if (src.slice(i, i + 3).toUpperCase() === 'A/P') {
      isDate = true;
      tokens.push({ t: 'date', v: 'ap' });
      i += 3;
      continue;
    }
    if ('ymdhsjt'.includes(lower) && numState === 'none') {
      endNumber();
      let j = i;
      while (j < src.length && src[j]!.toLowerCase() === lower) j++;
      const count = j - i;
      i = j;
      isDate = true;
      const letter = lower === 'j' ? 'y' : lower === 't' ? 'd' : lower;
      if (letter === 'y') tokens.push({ t: 'date', v: count <= 2 ? 'yy' : 'yyyy' });
      else if (letter === 'm') tokens.push({ t: 'date', v: (['m', 'mm', 'mmm', 'mmmm', 'mmmmm'] as const)[Math.min(count, 5) - 1]! });
      else if (letter === 'd') tokens.push({ t: 'date', v: (['d', 'dd', 'ddd', 'dddd'] as const)[Math.min(count, 4) - 1]! });
      else if (letter === 'h') tokens.push({ t: 'date', v: count >= 2 ? 'hh' : 'h' });
      else if (letter === 's') {
        tokens.push({ t: 'date', v: count >= 2 ? 'ss' : 's' });
        // fractional seconds: ss.0 / ss.00
        if (src[i] === '.' && src[i + 1] === '0') {
          let k = i + 1;
          while (src[k] === '0') k++;
          tokens.push({ t: 'date', v: 'frac', n: k - i - 1 });
          i = k;
        }
      }
      continue;
    }
    if (!isDate && ('0#?'.includes(ch) || ch === '.' || (ch === ',' && numState !== 'none'))) {
      if (numState === 'done') {
        lit(ch);
        i++;
        continue;
      }
      if (numState === 'none') {
        numState = 'int';
        tokens.push({ t: 'num' });
        sec.hasNumber = true;
      }
      if (ch === '.') {
        if (numState === 'int') numState = 'frac';
        else lit('.');
      } else if (ch === ',') {
        if (numState === 'int') {
          // comma followed by a placeholder => grouping, trailing commas => scaling
          const nextIsDigit = /[0#?]/.test(src[i + 1] ?? '');
          if (nextIsDigit) sec.grouping = true;
          else sec.scale++;
        } else if (numState === 'frac') {
          sec.scale++;
        }
      } else if (numState === 'int') sec.intPattern += ch;
      else if (numState === 'frac') sec.fracPattern += ch;
      i++;
      continue;
    }
    if ((ch === 'E' || ch === 'e') && (src[i + 1] === '+' || src[i + 1] === '-') && (numState === 'int' || numState === 'frac')) {
      const sign = src[i + 1] as '+' | '-';
      let j = i + 2;
      let digits = 0;
      while (j < src.length && '0#'.includes(src[j]!)) {
        digits++;
        j++;
      }
      sec.exponent = { sign, digits: Math.max(1, digits) };
      numState = 'done';
      i = j;
      continue;
    }
    if (ch === '%') {
      sec.percent++;
      endNumber();
      lit('%');
      i++;
      continue;
    }
    // any other character is a literal
    endNumber();
    lit(ch);
    i++;
  }

  // disambiguate m (month) vs M (minutes)
  const dateToks = tokens.filter((t): t is Extract<FmtToken, { t: 'date' }> => t.t === 'date');
  for (let k = 0; k < dateToks.length; k++) {
    const tok = dateToks[k]!;
    if (tok.v !== 'm' && tok.v !== 'mm') continue;
    const prev = dateToks[k - 1];
    const next = dateToks[k + 1];
    if ((prev && (prev.v === 'h' || prev.v === 'hh' || prev.v === 'H')) || (next && (next.v === 's' || next.v === 'ss'))) {
      tok.v = tok.v === 'm' ? 'M' : 'MM';
    }
  }

  if (isDate) sec.kind = 'date';
  else if (sec.hasNumber) sec.kind = 'number';
  else if (isText) sec.kind = 'text';
  return sec;
}

function compile(code: string): CompiledFormat {
  let c = cache.get(code);
  if (c) return c;
  const sections = splitSections(code).map(compileSection);
  c = {
    sections,
    isDate: sections[0]!.kind === 'date',
    isText: sections.length === 1 && sections[0]!.kind === 'text',
    isGeneral: sections.length === 1 && sections[0]!.kind === 'general',
  };
  if (cache.size > 500) cache.clear();
  cache.set(code, c);
  return c;
}

export function isDateFormat(code: string | undefined): boolean {
  if (!code) return false;
  return compile(code).isDate;
}

export function isTextFormat(code: string | undefined): boolean {
  return !!code && compile(code).isText;
}

function groupDigits(int: string, sep: string): string {
  let out = '';
  for (let i = 0; i < int.length; i++) {
    if (i > 0 && (int.length - i) % 3 === 0) out += sep;
    out += int[i];
  }
  return out;
}

function toFixedSafe(n: number, digits: number): string {
  if (Math.abs(n) >= 1e21) return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: digits });
  // toFixed has float artifacts (1.005.toFixed(2) = "1.00"); correct via exponent shifting
  const shifted = Number(`${Math.round(Number(`${Math.abs(n)}e${digits}`))}e-${digits}`);
  const v = Number.isFinite(shifted) ? shifted : Math.abs(n);
  return v.toFixed(digits);
}

function renderNumber(sec: Section, value: number, loc: LocaleInfo): string {
  let v = value;
  if (sec.percent) v *= Math.pow(100, sec.percent);
  if (sec.scale) v /= Math.pow(1000, sec.scale);
  const fracLen = sec.fracPattern.length;
  const minInt = (sec.intPattern.match(/0/g) ?? []).length;
  const minFrac = sec.fracPattern.replace(/[#?]+$/, '').length;

  if (sec.exponent) {
    let exp = v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v)));
    const intDigits = Math.max(1, sec.intPattern.length);
    if (intDigits > 1) exp = Math.floor(exp / intDigits) * intDigits;
    let mant = v / Math.pow(10, exp);
    let mantStr = toFixedSafe(mant, fracLen);
    if (Number(mantStr) >= Math.pow(10, intDigits)) {
      exp += intDigits;
      mant = v / Math.pow(10, exp);
      mantStr = toFixedSafe(mant, fracLen);
    }
    let [ip, fp = ''] = mantStr.split('.');
    fp = trimFrac(fp, minFrac, sec.fracPattern);
    const expStr = String(Math.abs(exp)).padStart(sec.exponent.digits, '0');
    const sign = exp < 0 ? '-' : sec.exponent.sign === '+' ? '+' : '';
    return `${ip}${fp || fracLen ? loc.decimal + fp : ''}E${sign}${expStr}`;
  }

  const fixed = toFixedSafe(v, fracLen);
  let [ip, fp = ''] = fixed.split('.');
  if (ip === '0' && minInt === 0) ip = '';
  if (ip!.length < minInt) ip = ip!.padStart(minInt, '0');
  if (sec.intPattern.includes('?') && ip!.length < sec.intPattern.length) ip = ip!.padStart(sec.intPattern.length, ' ');
  if (sec.grouping) ip = groupDigits(ip!, loc.group);
  fp = trimFrac(fp, minFrac, sec.fracPattern);
  if (sec.fracPattern.length === 0) return ip!;
  // Like Excel, the decimal separator stays even if all optional digits were trimmed ("0.#" -> "1.")
  return `${ip}${loc.decimal}${fp}`;
}

function trimFrac(fp: string, minFrac: number, pattern: string): string {
  let out = fp;
  // remove optional trailing zeros ('#' placeholders)
  while (out.length > minFrac && out.endsWith('0')) out = out.slice(0, -1);
  // '?' placeholders become spaces
  if (pattern.includes('?') && out.length < pattern.length) out = out.padEnd(pattern.length, ' ');
  return out;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function renderDate(sec: Section, serial: number, loc: LocaleInfo): string {
  const { y, m, d } = serialToYmd(serial);
  const hms = serialToHms(serial);
  const hasAmPm = sec.tokens.some((t) => t.t === 'date' && (t.v === 'ampm' || t.v === 'ap'));
  const hasFrac = sec.tokens.some((t) => t.t === 'date' && t.v === 'frac');
  let { s } = hms;
  let { h, mi } = hms;
  if (!hasFrac && hms.ms >= 500) {
    s++;
    if (s === 60) {
      s = 0;
      mi++;
      if (mi === 60) {
        mi = 0;
        h = (h + 1) % 24;
      }
    }
  }
  const wd = serialWeekday(serial);
  let out = '';
  for (const tok of sec.tokens) {
    if (tok.t === 'lit') {
      out += tok.v;
      continue;
    }
    if (tok.t !== 'date') continue;
    switch (tok.v) {
      case 'yyyy':
        out += String(y).padStart(4, '0');
        break;
      case 'yy':
        out += pad2(y % 100);
        break;
      case 'm':
        out += String(m);
        break;
      case 'mm':
        out += pad2(m);
        break;
      case 'mmm':
        out += loc.monthsShort[m - 1];
        break;
      case 'mmmm':
        out += loc.months[m - 1];
        break;
      case 'mmmmm':
        out += loc.months[m - 1]!.charAt(0);
        break;
      case 'd':
        out += String(d);
        break;
      case 'dd':
        out += pad2(d);
        break;
      case 'ddd':
        out += loc.daysShort[wd];
        break;
      case 'dddd':
        out += loc.days[wd];
        break;
      case 'h':
        out += String(hasAmPm ? h % 12 || 12 : h);
        break;
      case 'hh':
        out += pad2(hasAmPm ? h % 12 || 12 : h);
        break;
      case 'M':
        out += String(mi);
        break;
      case 'MM':
        out += pad2(mi);
        break;
      case 's':
        out += String(s);
        break;
      case 'ss':
        out += pad2(s);
        break;
      case 'frac': {
        const digits = tok.n ?? 1;
        out += loc.decimal + String(Math.floor((hms.ms / 1000) * Math.pow(10, digits))).padStart(digits, '0');
        break;
      }
      case 'ampm':
        out += h < 12 ? 'AM' : 'PM';
        break;
      case 'ap':
        out += h < 12 ? 'A' : 'P';
        break;
      case 'H':
        out += String(Math.floor(serial * 24)).padStart(tok.n ?? 1, '0');
        break;
      case 'HM':
        out += String(Math.floor(serial * 1440)).padStart(tok.n ?? 1, '0');
        break;
      case 'HS':
        out += String(Math.floor(serial * 86400)).padStart(tok.n ?? 1, '0');
        break;
    }
  }
  return out;
}

/** Formats a number with "General" semantics (max. 10 significant digits). */
export function formatGeneral(n: number, locale: Locale = 'de'): string {
  const loc = LOCALES[locale];
  if (!Number.isFinite(n)) return '#NUM!';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  let s: string;
  if (abs >= 1e11 || abs < 1e-9) {
    if (Number.isInteger(n) && abs < 1e15) {
      s = String(n);
    } else {
      s = n.toExponential(5);
      let [mant, exp] = s.split('e');
      mant = mant!.replace(/\.?0+$/, '');
      const e = Number(exp);
      s = `${mant}E${e < 0 ? '-' : '+'}${pad2(Math.abs(e))}`;
    }
  } else if (Number.isInteger(n)) {
    s = String(n);
  } else {
    const intDigits = Math.max(1, Math.floor(Math.log10(abs)) + 1);
    const decimals = Math.max(0, 10 - intDigits);
    s = toFixedSafe(n, Math.min(decimals, 20));
    if (n < 0 && !s.startsWith('-')) s = `-${s}`;
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
  }
  return s.replace('.', loc.decimal);
}

function pickSection(fmt: CompiledFormat, v: number): { sec: Section; useAbs: boolean } {
  const secs = fmt.sections;
  if (secs.some((s) => s.condition)) {
    for (const s of secs) {
      if (!s.condition) continue;
      const c = s.condition;
      const ok =
        (c.op === '<' && v < c.value) ||
        (c.op === '>' && v > c.value) ||
        (c.op === '<=' && v <= c.value) ||
        (c.op === '>=' && v >= c.value) ||
        (c.op === '=' && v === c.value) ||
        (c.op === '<>' && v !== c.value);
      if (ok) return { sec: s, useAbs: false };
    }
    const fallback = secs.find((s) => !s.condition) ?? secs[0]!;
    return { sec: fallback, useAbs: false };
  }
  const numeric = secs.filter((s) => s.kind !== 'text' || secs.length < 4);
  if (numeric.length >= 3 && v === 0) return { sec: numeric[2]!, useAbs: false };
  if (numeric.length >= 2 && v < 0) return { sec: numeric[1]!, useAbs: true };
  return { sec: numeric[0]!, useAbs: false };
}

function renderSection(sec: Section, v: number, loc: LocaleInfo, locale: Locale, negativeSign: boolean): string {
  if (sec.kind === 'general') return formatGeneral(v, locale);
  if (sec.kind === 'date') {
    if (v < 0) return formatGeneral(v, locale);
    return renderDate(sec, v, loc);
  }
  let out = '';
  const numText = sec.hasNumber ? renderNumber(sec, Math.abs(v), loc) : '';
  const isZeroText = !/[1-9]/.test(numText);
  for (const tok of sec.tokens) {
    if (tok.t === 'lit') out += tok.v;
    else if (tok.t === 'num') out += numText;
    else if (tok.t === 'text') out += formatGeneral(v, locale);
  }
  if (negativeSign && v < 0 && !isZeroText) out = `-${out}`;
  return out;
}

/** Formats a cell value for display. */
export function formatValue(value: Scalar, format: string | undefined, locale: Locale = 'de'): FormatResult {
  const loc = LOCALES[locale];
  if (value === null) return { text: '', align: 'left' };
  if (value instanceof FormulaError) return { text: value.code, align: 'center' };
  if (typeof value === 'boolean') return { text: value ? loc.trueText : loc.falseText, align: 'center' };
  if (typeof value === 'string') {
    if (format) {
      const fmt = compile(format);
      const textSec = fmt.sections.length >= 4 ? fmt.sections[3] : fmt.sections.find((s) => s.kind === 'text');
      if (textSec) {
        let out = '';
        for (const tok of textSec.tokens) {
          if (tok.t === 'lit') out += tok.v;
          else if (tok.t === 'text') out += value;
        }
        return { text: out, color: textSec.color, align: 'left' };
      }
    }
    return { text: value, align: 'left' };
  }
  if (!format) return { text: formatGeneral(value, locale), align: 'right' };
  const fmt = compile(format);
  if (fmt.isGeneral) return { text: formatGeneral(value, locale), align: 'right' };
  if (fmt.isText) return { text: formatGeneral(value, locale), align: 'left' };
  const { sec, useAbs } = pickSection(fmt, value);
  const v = useAbs ? Math.abs(value) : value;
  const text = renderSection(sec, v, loc, locale, !useAbs && fmt.sections.length < 2);
  return { text, color: sec.color, align: 'right' };
}

/** Text conversion as done by the TEXT() function. */
export function formatText(value: Scalar, format: string, locale: Locale = 'de'): string {
  return formatValue(value, format, locale).text;
}

export interface FormatPreset {
  id: string;
  label: string;
  code: string;
}

export const NUMBER_FORMAT_PRESETS: FormatPreset[] = [
  { id: 'general', label: 'Standard', code: '' },
  { id: 'number', label: 'Zahl (2 Dezimalstellen)', code: '#,##0.00' },
  { id: 'integer', label: 'Ganzzahl', code: '#,##0' },
  { id: 'currency', label: 'Währung (€)', code: '#,##0.00 "€"' },
  { id: 'currency_usd', label: 'Währung ($)', code: '"$"#,##0.00' },
  { id: 'accounting', label: 'Buchhaltung (€, negativ rot)', code: '#,##0.00 "€";[Red]-#,##0.00 "€"' },
  { id: 'percent', label: 'Prozent', code: '0%' },
  { id: 'percent2', label: 'Prozent (2 Dezimalstellen)', code: '0.00%' },
  { id: 'date', label: 'Datum', code: 'dd.mm.yyyy' },
  { id: 'date_long', label: 'Datum (lang)', code: 'dddd, d. mmmm yyyy' },
  { id: 'date_iso', label: 'Datum (ISO)', code: 'yyyy-mm-dd' },
  { id: 'time', label: 'Uhrzeit', code: 'hh:mm' },
  { id: 'time_seconds', label: 'Uhrzeit mit Sekunden', code: 'hh:mm:ss' },
  { id: 'datetime', label: 'Datum und Uhrzeit', code: 'dd.mm.yyyy hh:mm' },
  { id: 'duration', label: 'Dauer (Stunden)', code: '[h]:mm' },
  { id: 'scientific', label: 'Wissenschaftlich', code: '0.00E+00' },
  { id: 'text', label: 'Text', code: '@' },
];

/** Increases/decreases the number of decimal places of a format code. */
export function adjustDecimals(code: string | undefined, delta: number, sample?: number): string {
  let base = code ?? '';
  if (!base || /^general$/i.test(base)) {
    let decimals = 0;
    if (sample !== undefined && Number.isFinite(sample) && !Number.isInteger(sample)) {
      const s = formatGeneral(sample, 'en');
      decimals = s.includes('.') ? s.split('.')[1]!.length : 0;
    }
    base = decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
  }
  if (isDateFormat(base)) return base;
  return splitSections(base)
    .map((section) => {
      // find the first numeric placeholder run and adjust its fractional part
      const m = /([0#?,]*[0#?])(\.([0#?]*))?/.exec(section);
      if (!m) return section;
      const intPart = m[1]!;
      const frac = m[3] ?? '';
      let newFrac = frac;
      if (delta > 0) newFrac = frac + '0'.repeat(delta);
      else newFrac = frac.slice(0, Math.max(0, frac.length + delta));
      const replacement = newFrac.length ? `${intPart}.${newFrac}` : intPart;
      return section.slice(0, m.index) + replacement + section.slice(m.index + m[0].length);
    })
    .join(';');
}
