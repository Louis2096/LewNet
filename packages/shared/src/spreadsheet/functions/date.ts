import {
  addMonths,
  dateToSerialLocal,
  daysInMonth,
  isLeapYear,
  isoWeekNumber,
  parseDateString,
  serialToHms,
  serialToYmd,
  serialWeekday,
  timeToFraction,
  ymdToSerial,
} from '../dates';
import { ERR, FormulaError, toNumber, type Scalar, type Value } from '../values';
import { define, flatten, num, optNum, scalar } from './helpers';

/** Converts a value (serial number or date text) into a serial number. */
function serial(v: Value): number {
  const s = scalar(v);
  if (typeof s === 'string') {
    const d = parseDateString(s);
    if (d) return d.serial;
  }
  const n = toNumber(s);
  if (n < 0) throw ERR.NUM;
  return n;
}

function holidaysSet(v: Value | undefined): Set<number> {
  const set = new Set<number>();
  if (v === undefined) return set;
  for (const x of flatten(v)) {
    if (x === null) continue;
    if (x instanceof FormulaError) throw x;
    set.add(Math.floor(serial(x as Scalar)));
  }
  return set;
}

const isWeekend = (s: number) => {
  const wd = serialWeekday(s);
  return wd === 0 || wd === 6;
};

define({
  name: 'TODAY',
  category: 'date',
  min: 0,
  max: 0,
  volatile: true,
  description: 'Heutiges Datum.',
  args: '',
  impl: (_a, ctx) => Math.floor(dateToSerialLocal(ctx.env.now())),
});

define({
  name: 'NOW',
  category: 'date',
  min: 0,
  max: 0,
  volatile: true,
  description: 'Aktuelles Datum und Uhrzeit.',
  args: '',
  impl: (_a, ctx) => dateToSerialLocal(ctx.env.now()),
});

define({
  name: 'DATE',
  category: 'date',
  min: 3,
  max: 3,
  description: 'Erstellt ein Datum aus Jahr, Monat und Tag.',
  args: 'Jahr; Monat; Tag',
  impl: ([y, m, d]) => {
    let year = Math.trunc(num(y!));
    if (year >= 0 && year < 1900) year += 1900;
    if (year < 0 || year > 9999) throw ERR.NUM;
    const s = ymdToSerial(year, Math.trunc(num(m!)), Math.trunc(num(d!)));
    if (s < 0) throw ERR.NUM;
    return s;
  },
});

define({
  name: 'TIME',
  category: 'date',
  min: 3,
  max: 3,
  description: 'Erstellt eine Uhrzeit aus Stunde, Minute und Sekunde.',
  args: 'Stunde; Minute; Sekunde',
  impl: ([h, m, s]) => {
    const t = timeToFraction(Math.trunc(num(h!)), Math.trunc(num(m!)), Math.trunc(num(s!)));
    if (t < 0) throw ERR.NUM;
    return t - Math.floor(t);
  },
});

define({ name: 'YEAR', category: 'date', min: 1, max: 1, description: 'Jahr eines Datums.', args: 'Datum', impl: ([d]) => serialToYmd(serial(d!)).y });
define({ name: 'MONTH', category: 'date', min: 1, max: 1, description: 'Monat eines Datums.', args: 'Datum', impl: ([d]) => serialToYmd(serial(d!)).m });
define({ name: 'DAY', category: 'date', min: 1, max: 1, description: 'Tag eines Datums.', args: 'Datum', impl: ([d]) => serialToYmd(serial(d!)).d });
define({ name: 'HOUR', category: 'date', min: 1, max: 1, description: 'Stunde einer Uhrzeit.', args: 'Zeit', impl: ([d]) => serialToHms(serial(d!)).h });
define({ name: 'MINUTE', category: 'date', min: 1, max: 1, description: 'Minute einer Uhrzeit.', args: 'Zeit', impl: ([d]) => serialToHms(serial(d!)).mi });
define({ name: 'SECOND', category: 'date', min: 1, max: 1, description: 'Sekunde einer Uhrzeit.', args: 'Zeit', impl: ([d]) => serialToHms(serial(d!)).s });

define({
  name: 'WEEKDAY',
  category: 'date',
  min: 1,
  max: 2,
  description: 'Wochentag als Zahl (Typ 1: So=1, Typ 2: Mo=1).',
  args: 'Datum; [Typ]',
  impl: ([d, t]) => {
    const wd = serialWeekday(serial(d!)); // 0 = Sunday
    const type = Math.trunc(optNum(t, 1));
    switch (type) {
      case 1:
      case 17:
        return wd + 1;
      case 2:
      case 11:
        return ((wd + 6) % 7) + 1;
      case 3:
        return (wd + 6) % 7;
      case 12:
      case 13:
      case 14:
      case 15:
      case 16: {
        const start = type - 10; // 12 -> Tuesday (2)
        return ((wd - start + 7) % 7) + 1;
      }
      default:
        throw ERR.NUM;
    }
  },
});

define({
  name: 'WEEKNUM',
  category: 'date',
  min: 1,
  max: 2,
  description: 'Kalenderwoche (Typ 1: Woche beginnt Sonntag, 2: Montag, 21: ISO).',
  args: 'Datum; [Typ]',
  impl: ([d, t]) => {
    const s = Math.floor(serial(d!));
    const type = Math.trunc(optNum(t, 1));
    if (type === 21) return isoWeekNumber(s);
    let startDay: number; // 0 = Sunday
    if (type === 1 || type === 17) startDay = 0;
    else if (type === 2 || type === 11) startDay = 1;
    else if (type >= 12 && type <= 16) startDay = type - 10;
    else throw ERR.NUM;
    const { y } = serialToYmd(s);
    const jan1 = ymdToSerial(y, 1, 1);
    const offset = (serialWeekday(jan1) - startDay + 7) % 7;
    return Math.floor((s - jan1 + offset) / 7) + 1;
  },
});

define({
  name: 'ISOWEEKNUM',
  category: 'date',
  min: 1,
  max: 1,
  description: 'ISO-Kalenderwoche.',
  args: 'Datum',
  impl: ([d]) => isoWeekNumber(Math.floor(serial(d!))),
});

define({
  name: 'EDATE',
  category: 'date',
  min: 2,
  max: 2,
  description: 'Datum um Monate verschoben.',
  args: 'Ausgangsdatum; Monate',
  impl: ([d, m]) => addMonths(Math.floor(serial(d!)), Math.trunc(num(m!))),
});

define({
  name: 'EOMONTH',
  category: 'date',
  min: 2,
  max: 2,
  description: 'Letzter Tag des Monats (verschoben um Monate).',
  args: 'Ausgangsdatum; Monate',
  impl: ([d, m]) => {
    const { y, m: mo } = serialToYmd(Math.floor(serial(d!)));
    const total = y * 12 + (mo - 1) + Math.trunc(num(m!));
    const ny = Math.floor(total / 12);
    const nm = (total % 12 + 12) % 12 + 1;
    return ymdToSerial(ny, nm, daysInMonth(ny, nm));
  },
});

define({
  name: 'DATEDIF',
  category: 'date',
  min: 3,
  max: 3,
  description: 'Differenz zweier Daten ("Y", "M", "D", "MD", "YM", "YD").',
  args: 'Ausgangsdatum; Enddatum; Einheit',
  impl: ([a, b, u]) => {
    const s1 = Math.floor(serial(a!));
    const s2 = Math.floor(serial(b!));
    if (s1 > s2) throw ERR.NUM;
    const unit = String(scalar(u!) ?? '').toUpperCase();
    const d1 = serialToYmd(s1);
    const d2 = serialToYmd(s2);
    let months = (d2.y - d1.y) * 12 + (d2.m - d1.m);
    if (d2.d < d1.d) months--;
    switch (unit) {
      case 'Y':
        return Math.floor(months / 12);
      case 'M':
        return months;
      case 'D':
        return s2 - s1;
      case 'MD': {
        let diff = d2.d - d1.d;
        if (diff < 0) {
          const pm = d2.m === 1 ? 12 : d2.m - 1;
          const py = d2.m === 1 ? d2.y - 1 : d2.y;
          diff += daysInMonth(py, pm);
        }
        return diff;
      }
      case 'YM':
        return ((months % 12) + 12) % 12;
      case 'YD': {
        let start = ymdToSerial(d2.y, d1.m, Math.min(d1.d, daysInMonth(d2.y, d1.m)));
        if (start > s2) start = ymdToSerial(d2.y - 1, d1.m, Math.min(d1.d, daysInMonth(d2.y - 1, d1.m)));
        return s2 - start;
      }
      default:
        throw ERR.NUM;
    }
  },
});

define({
  name: 'DAYS',
  category: 'date',
  min: 2,
  max: 2,
  description: 'Anzahl Tage zwischen zwei Daten.',
  args: 'Enddatum; Ausgangsdatum',
  impl: ([e, s]) => Math.floor(serial(e!)) - Math.floor(serial(s!)),
});

define({
  name: 'NETWORKDAYS',
  category: 'date',
  min: 2,
  max: 3,
  description: 'Arbeitstage (Mo–Fr) zwischen zwei Daten.',
  args: 'Ausgangsdatum; Enddatum; [Freie_Tage]',
  impl: ([a, b, h]) => {
    let s1 = Math.floor(serial(a!));
    let s2 = Math.floor(serial(b!));
    const holidays = holidaysSet(h);
    let sign = 1;
    if (s1 > s2) {
      [s1, s2] = [s2, s1];
      sign = -1;
    }
    let count = 0;
    for (let s = s1; s <= s2; s++) if (!isWeekend(s) && !holidays.has(s)) count++;
    return sign * count;
  },
});

define({
  name: 'WORKDAY',
  category: 'date',
  min: 2,
  max: 3,
  description: 'Datum nach einer Anzahl Arbeitstagen.',
  args: 'Ausgangsdatum; Tage; [Freie_Tage]',
  impl: ([a, d, h]) => {
    let s = Math.floor(serial(a!));
    let days = Math.trunc(num(d!));
    const holidays = holidaysSet(h);
    const step = days < 0 ? -1 : 1;
    while (days !== 0) {
      s += step;
      if (!isWeekend(s) && !holidays.has(s)) days -= step;
    }
    return s;
  },
});

define({
  name: 'DATEVALUE',
  category: 'date',
  min: 1,
  max: 1,
  description: 'Wandelt Datumstext in eine Zahl um.',
  args: 'Datumstext',
  impl: ([t]) => {
    const s = scalar(t!);
    if (typeof s !== 'string') throw ERR.VALUE;
    const d = parseDateString(s);
    if (!d || !d.hasDate) throw ERR.VALUE;
    return Math.floor(d.serial);
  },
});

define({
  name: 'TIMEVALUE',
  category: 'date',
  min: 1,
  max: 1,
  description: 'Wandelt Zeittext in eine Zahl um.',
  args: 'Zeittext',
  impl: ([t]) => {
    const s = scalar(t!);
    if (typeof s !== 'string') throw ERR.VALUE;
    const d = parseDateString(s);
    if (!d || !d.hasTime) throw ERR.VALUE;
    return d.serial - Math.floor(d.serial);
  },
});

function days360(s1: number, s2: number, european: boolean): number {
  const a = serialToYmd(s1);
  const b = serialToYmd(s2);
  let d1 = a.d;
  let d2 = b.d;
  if (european) {
    if (d1 === 31) d1 = 30;
    if (d2 === 31) d2 = 30;
  } else {
    const lastFebA = a.m === 2 && a.d === daysInMonth(a.y, 2);
    const lastFebB = b.m === 2 && b.d === daysInMonth(b.y, 2);
    if (lastFebA && lastFebB) d2 = 30;
    if (lastFebA) d1 = 30;
    if (d2 === 31 && d1 >= 30) d2 = 30;
    if (d1 === 31) d1 = 30;
  }
  return (b.y - a.y) * 360 + (b.m - a.m) * 30 + (d2 - d1);
}

define({
  name: 'DAYS360',
  category: 'date',
  min: 2,
  max: 3,
  description: 'Tage zwischen zwei Daten auf Basis 360 Tage.',
  args: 'Ausgangsdatum; Enddatum; [Methode]',
  impl: ([a, b, m]) => {
    const european = m === undefined ? false : !!toNumber(scalar(m));
    return days360(Math.floor(serial(a!)), Math.floor(serial(b!)), european);
  },
});

define({
  name: 'YEARFRAC',
  category: 'date',
  min: 2,
  max: 3,
  description: 'Bruchteil eines Jahres zwischen zwei Daten.',
  args: 'Ausgangsdatum; Enddatum; [Basis]',
  impl: ([a, b, bs]) => {
    let s1 = Math.floor(serial(a!));
    let s2 = Math.floor(serial(b!));
    if (s1 > s2) [s1, s2] = [s2, s1];
    const basis = Math.trunc(optNum(bs, 0));
    switch (basis) {
      case 0:
        return days360(s1, s2, false) / 360;
      case 2:
        return (s2 - s1) / 360;
      case 3:
        return (s2 - s1) / 365;
      case 4:
        return days360(s1, s2, true) / 360;
      case 1: {
        const y1 = serialToYmd(s1).y;
        const y2 = serialToYmd(s2).y;
        if (y1 === y2) return (s2 - s1) / (isLeapYear(y1) ? 366 : 365);
        if (s2 - s1 <= 366 && addMonths(s1, 12) >= s2) {
          // within one year: 366 if a Feb 29 lies in the period
          let leap = false;
          for (let y = y1; y <= y2; y++) {
            if (isLeapYear(y)) {
              const feb29 = ymdToSerial(y, 2, 29);
              if (feb29 >= s1 && feb29 <= s2) leap = true;
            }
          }
          return (s2 - s1) / (leap ? 366 : 365);
        }
        let total = 0;
        for (let y = y1; y <= y2; y++) total += isLeapYear(y) ? 366 : 365;
        return (s2 - s1) / (total / (y2 - y1 + 1));
      }
      default:
        throw ERR.NUM;
    }
  },
});
