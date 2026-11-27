import { wildcardToRegExp } from '../criteria';
import { parseDateString } from '../dates';
import { formatText, LOCALES } from '../format';
import { parseLocalizedNumber } from '../input';
import { ERR, FormulaError, isMatrix, parseNumericString, toText, type Value } from '../values';
import { bool, define, flatten, int, num, optBool, optNum, roundTo, scalar, str } from './helpers';

const MAX_TEXT = 32767;

function checkLen(s: string): string {
  if (s.length > MAX_TEXT) throw ERR.VALUE;
  return s;
}

define({
  name: 'CONCAT',
  category: 'text',
  min: 1,
  max: 255,
  description: 'Verkettet Texte (auch Bereiche).',
  args: 'Text1; [Text2]; …',
  impl: (a) => checkLen(a.flatMap(flatten).map(toText).join('')),
});

define({
  name: 'CONCATENATE',
  category: 'text',
  min: 1,
  max: 255,
  description: 'Verkettet Texte.',
  args: 'Text1; [Text2]; …',
  impl: (a) => checkLen(a.map((v) => str(v)).join('')),
});

define({
  name: 'TEXTJOIN',
  category: 'text',
  min: 3,
  max: 255,
  description: 'Verkettet Texte mit Trennzeichen.',
  args: 'Trennzeichen; Leere_ignorieren; Text1; …',
  impl: ([d, ignore, ...rest]) => {
    const delim = str(d!);
    const skipEmpty = bool(ignore!);
    const parts = rest.flatMap(flatten).map(toText).filter((s) => !skipEmpty || s !== '');
    return checkLen(parts.join(delim));
  },
});

define({
  name: 'LEFT',
  category: 'text',
  min: 1,
  max: 2,
  description: 'Erste Zeichen eines Texts.',
  args: 'Text; [Anzahl]',
  impl: ([t, n]) => {
    const count = optNum(n, 1);
    if (count < 0) throw ERR.VALUE;
    return Array.from(str(t!)).slice(0, Math.trunc(count)).join('');
  },
});

define({
  name: 'RIGHT',
  category: 'text',
  min: 1,
  max: 2,
  description: 'Letzte Zeichen eines Texts.',
  args: 'Text; [Anzahl]',
  impl: ([t, n]) => {
    const count = Math.trunc(optNum(n, 1));
    if (count < 0) throw ERR.VALUE;
    const chars = Array.from(str(t!));
    return count === 0 ? '' : chars.slice(Math.max(0, chars.length - count)).join('');
  },
});

define({
  name: 'MID',
  category: 'text',
  min: 3,
  max: 3,
  description: 'Teil eines Texts ab einer Position.',
  args: 'Text; Erstes_Zeichen; Anzahl',
  impl: ([t, s, n]) => {
    const start = Math.trunc(num(s!));
    const count = Math.trunc(num(n!));
    if (start < 1 || count < 0) throw ERR.VALUE;
    return Array.from(str(t!)).slice(start - 1, start - 1 + count).join('');
  },
});

define({ name: 'LEN', category: 'text', min: 1, max: 1, description: 'Anzahl der Zeichen.', args: 'Text', impl: ([t]) => Array.from(str(t!)).length });
define({ name: 'UPPER', category: 'text', min: 1, max: 1, description: 'Großbuchstaben.', args: 'Text', impl: ([t]) => str(t!).toUpperCase() });
define({ name: 'LOWER', category: 'text', min: 1, max: 1, description: 'Kleinbuchstaben.', args: 'Text', impl: ([t]) => str(t!).toLowerCase() });

define({
  name: 'PROPER',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Erster Buchstabe jedes Worts groß.',
  args: 'Text',
  impl: ([t]) => str(t!).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_m, pre: string, ch: string) => pre + ch.toUpperCase()),
});

define({
  name: 'TRIM',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Entfernt überflüssige Leerzeichen.',
  args: 'Text',
  impl: ([t]) => str(t!).replace(/ +/g, ' ').trim(),
});

define({
  name: 'CLEAN',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Entfernt nicht druckbare Zeichen.',
  args: 'Text',
  // eslint-disable-next-line no-control-regex
  impl: ([t]) => str(t!).replace(/[\u0000-\u001f]/g, ''),
});

define({
  name: 'SUBSTITUTE',
  category: 'text',
  min: 3,
  max: 4,
  description: 'Ersetzt Text durch neuen Text.',
  args: 'Text; Alter_Text; Neuer_Text; [Instanz]',
  impl: ([t, o, n, inst]) => {
    const text = str(t!);
    const old = str(o!);
    const repl = str(n!);
    if (old === '') return text;
    if (inst === undefined) return checkLen(text.split(old).join(repl));
    const k = Math.trunc(num(inst));
    if (k < 1) throw ERR.VALUE;
    let idx = -1;
    for (let i = 0; i < k; i++) {
      idx = text.indexOf(old, idx + 1);
      if (idx < 0) return text;
    }
    return checkLen(text.slice(0, idx) + repl + text.slice(idx + old.length));
  },
});

define({
  name: 'REPLACE',
  category: 'text',
  min: 4,
  max: 4,
  description: 'Ersetzt Zeichen ab einer Position.',
  args: 'Alter_Text; Erstes_Zeichen; Anzahl; Neuer_Text',
  impl: ([t, s, n, r]) => {
    const chars = Array.from(str(t!));
    const start = Math.trunc(num(s!));
    const count = Math.trunc(num(n!));
    if (start < 1 || count < 0) throw ERR.VALUE;
    chars.splice(start - 1, count, str(r!));
    return checkLen(chars.join(''));
  },
});

define({
  name: 'FIND',
  category: 'text',
  min: 2,
  max: 3,
  description: 'Position eines Texts (Groß-/Kleinschreibung beachten).',
  args: 'Suchtext; Text; [Erstes_Zeichen]',
  impl: ([f, w, s]) => {
    const find = str(f!);
    const within = str(w!);
    const start = Math.trunc(optNum(s, 1));
    if (start < 1 || start > within.length + 1) throw ERR.VALUE;
    const i = within.indexOf(find, start - 1);
    if (i < 0) throw ERR.VALUE;
    return i + 1;
  },
});

define({
  name: 'SEARCH',
  category: 'text',
  min: 2,
  max: 3,
  description: 'Position eines Texts (ohne Groß-/Kleinschreibung, Platzhalter erlaubt).',
  args: 'Suchtext; Text; [Erstes_Zeichen]',
  impl: ([f, w, s]) => {
    const find = str(f!);
    const within = str(w!);
    const start = Math.trunc(optNum(s, 1));
    if (start < 1 || start > within.length + 1) throw ERR.VALUE;
    const re = wildcardToRegExp(find);
    const source = re.source.slice(1, -1); // strip ^ $
    const m = new RegExp(source, 'i').exec(within.slice(start - 1));
    if (!m) throw ERR.VALUE;
    return m.index + start;
  },
});

define({
  name: 'REPT',
  category: 'text',
  min: 2,
  max: 2,
  description: 'Wiederholt einen Text.',
  args: 'Text; Anzahl',
  impl: ([t, n]) => {
    const count = Math.trunc(num(n!));
    if (count < 0) throw ERR.VALUE;
    const s = str(t!);
    if (s.length * count > MAX_TEXT) throw ERR.VALUE;
    return s.repeat(count);
  },
});

define({
  name: 'TEXT',
  category: 'text',
  min: 2,
  max: 2,
  description: 'Formatiert eine Zahl als Text.',
  args: 'Wert; Format',
  impl: ([v, f], ctx) => {
    const value = scalar(v!);
    if (value instanceof FormulaError) throw value;
    let x = value;
    if (typeof x === 'string') {
      const n = parseNumericString(x) ?? parseLocalizedNumber(x, ctx.env.locale) ?? parseDateString(x)?.serial;
      if (n !== undefined && n !== null) x = n;
    }
    return formatText(x, str(f!), ctx.env.locale);
  },
});

define({
  name: 'FIXED',
  category: 'text',
  min: 1,
  max: 3,
  description: 'Formatiert eine Zahl mit festen Dezimalstellen.',
  args: 'Zahl; [Dezimalstellen]; [Keine_Punkte]',
  impl: ([n, d, nc], ctx) => {
    const decimals = Math.trunc(optNum(d, 2));
    const noGroup = optBool(nc, false);
    const v = roundTo(num(n!), decimals);
    const loc = LOCALES[ctx.env.locale];
    const fixed = Math.abs(v).toFixed(Math.max(0, decimals));
    let [ip, fp] = fixed.split('.');
    if (!noGroup) ip = ip!.replace(/\B(?=(\d{3})+(?!\d))/g, loc.group);
    return `${v < 0 ? '-' : ''}${ip}${fp ? loc.decimal + fp : ''}`;
  },
});

define({
  name: 'VALUE',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Wandelt Text in eine Zahl um.',
  args: 'Text',
  impl: ([t], ctx) => {
    const v = scalar(t!);
    if (typeof v === 'number') return v;
    if (v instanceof FormulaError) throw v;
    const s = toText(v).trim();
    const n = parseNumericString(s) ?? parseLocalizedNumber(s, ctx.env.locale);
    if (n !== null) return n;
    const d = parseDateString(s);
    if (d) return d.serial;
    throw ERR.VALUE;
  },
});

define({ name: 'EXACT', category: 'text', min: 2, max: 2, description: 'Prüft, ob zwei Texte identisch sind.', args: 'Text1; Text2', impl: ([a, b]) => str(a!) === str(b!) });

define({
  name: 'CHAR',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Zeichen zu einem Code.',
  args: 'Zahl',
  impl: ([n]) => {
    const c = int(n!);
    if (c < 1 || c > 255) throw ERR.VALUE;
    return String.fromCharCode(c);
  },
});

define({
  name: 'CODE',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Code des ersten Zeichens.',
  args: 'Text',
  impl: ([t]) => {
    const s = str(t!);
    if (s === '') throw ERR.VALUE;
    return s.charCodeAt(0);
  },
});

define({
  name: 'UNICHAR',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Unicode-Zeichen zu einem Code.',
  args: 'Zahl',
  impl: ([n]) => {
    const c = int(n!);
    if (c < 1 || c > 0x10ffff) throw ERR.VALUE;
    return String.fromCodePoint(c);
  },
});

define({
  name: 'UNICODE',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Unicode-Wert des ersten Zeichens.',
  args: 'Text',
  impl: ([t]) => {
    const s = str(t!);
    if (s === '') throw ERR.VALUE;
    return s.codePointAt(0)!;
  },
});

define({
  name: 'T',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Gibt Text zurück, sonst leeren Text.',
  args: 'Wert',
  impl: ([v]) => {
    const s = scalar(v!);
    if (s instanceof FormulaError) throw s;
    return typeof s === 'string' ? s : '';
  },
});

define({
  name: 'N',
  category: 'text',
  min: 1,
  max: 1,
  description: 'Wandelt einen Wert in eine Zahl um.',
  args: 'Wert',
  impl: ([v]) => {
    const s = scalar(v!);
    if (s instanceof FormulaError) throw s;
    if (typeof s === 'number') return s;
    if (typeof s === 'boolean') return s ? 1 : 0;
    return 0;
  },
});

function textSplit(
  args: Value[],
  after: boolean,
): string | FormulaError {
  const [t, d, inst, mode, matchEnd, notFound] = args;
  const text = str(t!);
  const delims = isMatrix(d!) ? flatten(d!).map(toText) : [str(d!)];
  let n = Math.trunc(optNum(inst, 1));
  const insensitive = optNum(mode, 0) === 1;
  const endMatch = optNum(matchEnd, 0) === 1;
  if (n === 0) throw ERR.VALUE;
  const hay = insensitive ? text.toLowerCase() : text;
  const needles = delims.map((x) => (insensitive ? x.toLowerCase() : x));
  // collect all match positions
  const positions: Array<{ index: number; length: number }> = [];
  for (let i = 0; i < hay.length; i++) {
    for (const nd of needles) {
      if (nd !== '' && hay.startsWith(nd, i)) {
        positions.push({ index: i, length: nd.length });
        i += nd.length - 1;
        break;
      }
    }
  }
  if (endMatch) {
    if (n > 0) positions.push({ index: text.length, length: 0 });
    else positions.unshift({ index: 0, length: 0 });
  }
  if (n < 0) n = positions.length + n + 1;
  const pos = positions[n - 1];
  if (!pos || n < 1) {
    if (notFound !== undefined) return str(notFound);
    return ERR.NA;
  }
  return after ? text.slice(pos.index + pos.length) : text.slice(0, pos.index);
}

define({
  name: 'TEXTBEFORE',
  category: 'text',
  min: 2,
  max: 6,
  description: 'Text vor einem Trennzeichen.',
  args: 'Text; Trennzeichen; [Instanz]; [Groß_Klein]; [Ende]; [Falls_nicht_gefunden]',
  impl: (a) => textSplit(a, false),
});

define({
  name: 'TEXTAFTER',
  category: 'text',
  min: 2,
  max: 6,
  description: 'Text nach einem Trennzeichen.',
  args: 'Text; Trennzeichen; [Instanz]; [Groß_Klein]; [Ende]; [Falls_nicht_gefunden]',
  impl: (a) => textSplit(a, true),
});

define({
  name: 'HYPERLINK',
  category: 'text',
  min: 1,
  max: 2,
  description: 'Erstellt einen Link (zeigt den Anzeigenamen).',
  args: 'Adresse; [Anzeigename]',
  impl: ([url, label]) => (label !== undefined ? str(label) : str(url!)),
});
