/**
 * Date handling based on Excel serial numbers: days since 1899-12-30,
 * fractional part = time of day. All calculations use UTC to avoid DST issues.
 */

const MS_PER_DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);

export function ymdToSerial(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month - 1, day) - EPOCH) / MS_PER_DAY);
}

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function serialToYmd(serial: number): Ymd {
  const date = new Date(EPOCH + Math.floor(serial) * MS_PER_DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

export interface Hms {
  h: number;
  mi: number;
  s: number;
  ms: number;
}

export function serialToHms(serial: number): Hms {
  let frac = serial - Math.floor(serial);
  let totalMs = Math.round(frac * MS_PER_DAY);
  if (totalMs >= MS_PER_DAY) totalMs = MS_PER_DAY - 1;
  frac = totalMs;
  const h = Math.floor(frac / 3_600_000);
  frac -= h * 3_600_000;
  const mi = Math.floor(frac / 60_000);
  frac -= mi * 60_000;
  const s = Math.floor(frac / 1000);
  const ms = frac - s * 1000;
  return { h, mi, s, ms };
}

export function timeToFraction(h: number, mi: number, s: number): number {
  return (h * 3600 + mi * 60 + s) / 86400;
}

/** Day of week: 0 = Sunday ... 6 = Saturday. */
export function serialWeekday(serial: number): number {
  // 1899-12-30 was a Saturday (6)
  return (((Math.floor(serial) + 6) % 7) + 7) % 7;
}

/** Converts a JS Date (local time fields) into a serial number. */
export function dateToSerialLocal(date: Date): number {
  const day = ymdToSerial(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return day + timeToFraction(date.getHours(), date.getMinutes(), date.getSeconds() + date.getMilliseconds() / 1000);
}

/** Converts a JS Date (UTC fields) into a serial number. */
export function dateToSerialUTC(date: Date): number {
  return (date.getTime() - EPOCH) / MS_PER_DAY;
}

/** Converts a serial number into a JS Date in UTC. */
export function serialToDateUTC(serial: number): Date {
  return new Date(EPOCH + Math.round(serial * MS_PER_DAY));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Adds months like EDATE (clamping the day to the month's length). */
export function addMonths(serial: number, months: number): number {
  const { y, m, d } = serialToYmd(serial);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12 + 12) % 12 + 1;
  return ymdToSerial(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** ISO 8601 week number. */
export function isoWeekNumber(serial: number): number {
  const { y, m, d } = serialToYmd(serial);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNum); // Thursday of this week
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / MS_PER_DAY + 1) / 7);
}

const DE_DATE_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const US_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function fullYear(y: string): number {
  const n = Number(y);
  if (y.length === 2) return n < 30 ? 2000 + n : 1900 + n;
  return n;
}

function validYmd(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export interface ParsedDate {
  serial: number;
  hasTime: boolean;
  hasDate: boolean;
}

/** Parses dates in German (dd.mm.yyyy), ISO (yyyy-mm-dd) or US (mm/dd/yyyy) notation and times (hh:mm[:ss]). */
export function parseDateString(text: string): ParsedDate | null {
  const t = text.trim();
  let m = DE_DATE_RE.exec(t);
  let y: number;
  let mo: number;
  let d: number;
  if (m) {
    d = Number(m[1]);
    mo = Number(m[2]);
    y = fullYear(m[3]!);
  } else if ((m = ISO_RE.exec(t))) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else if ((m = US_RE.exec(t))) {
    mo = Number(m[1]);
    d = Number(m[2]);
    y = fullYear(m[3]!);
  } else {
    const tm = TIME_RE.exec(t);
    if (!tm) return null;
    const h = Number(tm[1]);
    const mi = Number(tm[2]);
    const s = Number(tm[3] ?? 0);
    if (h > 23 || mi > 59 || s > 59) return null;
    return { serial: timeToFraction(h, mi, s), hasTime: true, hasDate: false };
  }
  if (!validYmd(y, mo, d)) return null;
  let serial = ymdToSerial(y, mo, d);
  const hasTime = m[4] !== undefined;
  if (hasTime) {
    const h = Number(m[4]);
    const mi = Number(m[5]);
    const s = Number(m[6] ?? 0);
    if (h > 23 || mi > 59 || s > 59) return null;
    serial += timeToFraction(h, mi, s);
  }
  return { serial, hasTime, hasDate: true };
}

export function serialToIsoDate(serial: number): string {
  const { y, m, d } = serialToYmd(serial);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
