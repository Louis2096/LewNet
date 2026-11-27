/**
 * Tabular data helpers: CSV parsing/writing (Excel compatible, German defaults)
 * and XLSX export/import of simple tables.
 */
import ExcelJS from 'exceljs';

export function decodeText(buf: Buffer): string {
  // UTF-8 (with or without BOM); fall back to Windows-1252 which German Excel uses for CSV
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export function detectDelimiter(text: string): string {
  const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
  const candidates = [';', ',', '\t', '|'];
  let best = ';';
  let bestCount = -1;
  for (const c of candidates) {
    let count = 0;
    let inQuote = false;
    for (const ch of firstLines) {
      if (ch === '"') inQuote = !inQuote;
      else if (ch === c && !inQuote) count++;
    }
    if (count > bestCount) {
      best = c;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180 CSV parser (quotes, escaped quotes, newlines in quotes). */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  // drop trailing empty rows
  while (rows.length && rows[rows.length - 1]!.every((f) => f === '')) rows.pop();
  return rows;
}

function csvField(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r') || /^[=+\-@\t]/.test(s)) {
    // prefix formulas with ' to prevent CSV injection in spreadsheet applications
    const safe = /^[=+\-@\t]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(rows: unknown[][], delimiter = ';'): string {
  return `﻿${rows.map((r) => r.map((v) => csvField(v, delimiter)).join(delimiter)).join('\r\n')}\r\n`;
}

export interface TableColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | Date | null | undefined;
  width?: number;
  /** Excel number format, e.g. '#,##0.00 "€"' or 'dd.mm.yyyy' */
  numFmt?: string;
}

export async function toXlsx<T>(sheetName: string, columns: TableColumn<T>[], rows: T[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LewNet';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName.slice(0, 31).replace(/[[\]:*?/\\]/g, '_') || 'Daten', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, width: c.width ?? Math.max(12, Math.min(50, c.header.length + 4)), style: c.numFmt ? { numFmt: c.numFmt } : {} }));
  for (const r of rows) ws.addRow(columns.map((c) => c.value(r) ?? null));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function tableToCsv<T>(columns: TableColumn<T>[], rows: T[]): string {
  const fmt = (v: ReturnType<TableColumn<T>['value']>) => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number') return String(v).replace('.', ',');
    if (typeof v === 'boolean') return v ? 'ja' : 'nein';
    return v ?? '';
  };
  return toCsv([columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => fmt(c.value(r))))]);
}

export interface ParsedSheet {
  name: string;
  rows: string[][];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((t) => t.text).join('');
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('error' in value) return String(value.error);
    return '';
  }
  return String(value);
}

/** Reads CSV or XLSX into string rows (for list imports). */
export async function parseTableFile(filename: string, buf: Buffer): Promise<ParsedSheet[]> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheets: ParsedSheet[] = [];
    wb.eachSheet((ws) => {
      const rows: string[][] = [];
      ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        const values: string[] = [];
        for (let c = 1; c <= ws.columnCount; c++) values.push(cellText(row.getCell(c).value).trim());
        rows[rowNumber - 1] = values;
      });
      const filled = Array.from(rows, (r) => r ?? []);
      while (filled.length && filled[filled.length - 1]!.every((v) => v === '')) filled.pop();
      sheets.push({ name: ws.name, rows: filled });
    });
    return sheets;
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
    const text = decodeText(buf);
    return [{ name: filename.replace(/\.[^.]+$/, ''), rows: parseCsv(text, lower.endsWith('.tsv') ? '\t' : undefined) }];
  }
  throw new Error('Nicht unterstütztes Dateiformat. Erlaubt sind .xlsx und .csv.');
}

/** Parses German or ISO dates and numbers coming from imports. */
export function importDate(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(v);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  return null;
}

export function importNumber(value: string | undefined): number | null {
  if (!value) return null;
  let v = value.trim().replace(/[€$£\s]|EUR|CHF/gi, '');
  if (v === '') return null;
  if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(v) || /^-?\d+,\d+$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function importBool(value: string | undefined): boolean | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (['1', 'ja', 'yes', 'true', 'wahr', 'x', 'y', 'j'].includes(v)) return true;
  if (['0', 'nein', 'no', 'false', 'falsch', 'n'].includes(v)) return false;
  return null;
}
