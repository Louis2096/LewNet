/**
 * Conversion between LewNet workbooks and Excel files (XLSX) / CSV.
 */
import { Spreadsheet as S } from '@lewnet/shared';
import ExcelJS from 'exceljs';
import { decodeText, parseCsv, toCsv } from '../../lib/tabular';

type WorkbookData = S.WorkbookData;
type SheetData = S.SheetData;
type CellStyle = S.CellStyle;

/** Functions that Excel stores with the "_xlfn." prefix (introduced after Excel 2007). */
const FUTURE_FUNCTIONS = new Set([
  'CEILING.MATH',
  'CONCAT',
  'DAYS',
  'FLOOR.MATH',
  'IFNA',
  'IFS',
  'ISOWEEKNUM',
  'MAXIFS',
  'MINIFS',
  'MODE.SNGL',
  'PERCENTILE.INC',
  'QUARTILE.INC',
  'RANK.EQ',
  'STDEV.P',
  'STDEV.S',
  'SWITCH',
  'TEXTAFTER',
  'TEXTBEFORE',
  'TEXTJOIN',
  'UNICHAR',
  'UNICODE',
  'VAR.P',
  'VAR.S',
  'XLOOKUP',
  'XMATCH',
  'XOR',
]);

const EXCEL_ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A']);

const PX_PER_CHAR = 7;

export function toExcelFormula(raw: string): string {
  try {
    const ast = S.parseFormula(raw);
    const mapped = S.mapNode(ast, (n) => (n.type === 'call' && FUTURE_FUNCTIONS.has(n.name) ? { ...n, name: `_xlfn.${n.name}` } : n));
    return S.printNode(mapped);
  } catch {
    return raw.slice(1);
  }
}

export function fromExcelFormula(formula: string): string {
  const cleaned = formula.replace(/_xlfn\.|_xlws\.|_xludf\./gi, '');
  const text = `=${cleaned}`;
  try {
    return S.printFormula(S.parseFormula(text));
  } catch {
    return text;
  }
}

function argb(color: string | undefined): string | undefined {
  if (!color) return undefined;
  let hex = color.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length === 8) hex = hex.slice(0, 6);
  return `FF${hex.toUpperCase()}`;
}

function fromArgb(c: Partial<ExcelJS.Color> | undefined): string | undefined {
  const v = c?.argb;
  if (!v || typeof v !== 'string') return undefined;
  const hex = v.length === 8 ? v.slice(2) : v.length === 6 ? v : undefined;
  return hex ? `#${hex.toLowerCase()}` : undefined;
}

function excelResult(value: S.Scalar): ExcelJS.CellValue {
  if (value instanceof S.FormulaError) return { error: (EXCEL_ERRORS.has(value.code) ? value.code : '#VALUE!') as ExcelJS.CellErrorValue['error'] };
  if (value === null) return '';
  return value;
}

export async function workbookToXlsx(data: WorkbookData, meta: { title: string; author?: string }): Promise<Buffer> {
  const model = new S.WorkbookModel(S.cloneWorkbook(data));
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.author ?? 'LewNet';
  wb.title = meta.title;
  wb.created = new Date();
  for (const sheet of data.sheets) {
    const views: Array<Partial<ExcelJS.WorksheetView>> = sheet.frozenRows || sheet.frozenCols ? [{ state: 'frozen', xSplit: sheet.frozenCols ?? 0, ySplit: sheet.frozenRows ?? 0 }] : [];
    const ws = wb.addWorksheet(sheet.name.slice(0, 31), { views, properties: sheet.color ? { tabColor: { argb: argb(sheet.color)! } } : {} });
    for (const [c, w] of Object.entries(sheet.colWidths ?? {})) ws.getColumn(Number(c) + 1).width = Math.max(1, Math.round((w / PX_PER_CHAR) * 10) / 10);
    for (const [r, h] of Object.entries(sheet.rowHeights ?? {})) ws.getRow(Number(r) + 1).height = Math.round(h * 0.75 * 10) / 10;
    for (const [key, cell] of Object.entries(sheet.cells)) {
      const [r, c] = S.parseCellKey(key);
      const xc = ws.getCell(r + 1, c + 1);
      if (cell.v !== undefined) {
        if (S.isFormulaRaw(cell.v)) {
          xc.value = { formula: toExcelFormula(cell.v), result: excelResult(model.getValue(sheet.id, r, c)) } as ExcelJS.CellFormulaValue;
        } else {
          const lit = S.rawToLiteral(cell.v);
          if (lit instanceof S.FormulaError) xc.value = { error: (EXCEL_ERRORS.has(lit.code) ? lit.code : '#VALUE!') as ExcelJS.CellErrorValue['error'] };
          else xc.value = lit;
        }
      }
      const s = cell.s;
      if (s) {
        if (s.b || s.i || s.u || s.st || s.fc || s.fs) {
          xc.font = { bold: s.b, italic: s.i, underline: s.u, strike: s.st, size: s.fs, color: s.fc ? { argb: argb(s.fc) } : undefined };
        }
        if (s.bg) xc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(s.bg) } };
        if (s.ha || s.va || s.wr) xc.alignment = { horizontal: s.ha, vertical: s.va === 'middle' ? 'middle' : s.va, wrapText: s.wr };
        if (s.nf) xc.numFmt = s.nf;
        if (s.bd) {
          const side = (color?: string) => (color ? { style: 'thin' as const, color: { argb: argb(color) } } : undefined);
          xc.border = { top: side(s.bd.t), right: side(s.bd.r), bottom: side(s.bd.b), left: side(s.bd.l) };
        }
      }
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export class ImportError extends Error {}

function excelCellToRaw(ws: ExcelJS.Worksheet, cell: ExcelJS.Cell): string | undefined {
  const v = cell.value as ExcelJS.CellValue;
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : undefined;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return S.textToRaw(v);
  if (v instanceof Date) return String(Number(S.dateToSerialUTC(v).toPrecision(15)));
  if (typeof v === 'object') {
    if ('formula' in v && v.formula) return fromExcelFormula(v.formula);
    if ('sharedFormula' in v && v.sharedFormula) {
      const master = ws.getCell(v.sharedFormula);
      const mv = master.value as ExcelJS.CellFormulaValue | null;
      if (mv && typeof mv === 'object' && 'formula' in mv && mv.formula) {
        const shifted = S.shiftFormula(fromExcelFormula(mv.formula), Number(cell.row) - Number(master.row), Number(cell.col) - Number(master.col));
        return shifted;
      }
      return undefined;
    }
    if ('richText' in v) return S.textToRaw(v.richText.map((t) => t.text).join(''));
    if ('text' in v && typeof v.text === 'string') return S.textToRaw(v.text);
    if ('error' in v) return String(v.error);
  }
  return undefined;
}

function excelStyle(cell: ExcelJS.Cell): CellStyle | undefined {
  const s: CellStyle = {};
  const f = cell.font;
  if (f) {
    if (f.bold) s.b = true;
    if (f.italic) s.i = true;
    if (f.underline) s.u = true;
    if (f.strike) s.st = true;
    const fc = fromArgb(f.color);
    if (fc && fc !== '#000000') s.fc = fc;
    if (f.size && f.size !== 11 && f.size >= 6 && f.size <= 72) s.fs = f.size;
  }
  const fill = cell.fill as ExcelJS.FillPattern | undefined;
  if (fill && fill.type === 'pattern' && fill.pattern === 'solid') {
    const bg = fromArgb(fill.fgColor);
    if (bg) s.bg = bg;
  }
  const a = cell.alignment;
  if (a) {
    if (a.horizontal === 'left' || a.horizontal === 'right' || a.horizontal === 'center') s.ha = a.horizontal;
    else if (a.horizontal === 'centerContinuous') s.ha = 'center';
    if (a.vertical === 'top' || a.vertical === 'middle' || a.vertical === 'bottom') s.va = a.vertical;
    if (a.wrapText) s.wr = true;
  }
  if (cell.numFmt && !/^general$/i.test(cell.numFmt)) s.nf = cell.numFmt;
  const b = cell.border;
  if (b) {
    const bd: NonNullable<CellStyle['bd']> = {};
    const color = (side?: Partial<ExcelJS.Border>) => (side?.style ? fromArgb(side.color) ?? '#000000' : undefined);
    const t = color(b.top);
    const r = color(b.right);
    const bo = color(b.bottom);
    const l = color(b.left);
    if (t) bd.t = t;
    if (r) bd.r = r;
    if (bo) bd.b = bo;
    if (l) bd.l = l;
    if (Object.keys(bd).length) s.bd = bd;
  }
  return Object.keys(s).length ? s : undefined;
}

const MAX_IMPORT_CELLS = 500_000;

export async function xlsxToWorkbook(buf: Buffer, locale: 'de' | 'en' = 'de'): Promise<WorkbookData> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new ImportError('Die Datei ist keine gültige Excel-Datei (.xlsx).');
  }
  const doc: WorkbookData = { sheets: [], locale };
  let total = 0;
  wb.eachSheet((ws) => {
    let name = ws.name.replace(/[[\]:*?/\\]/g, '_').slice(0, 100) || `Tabelle${doc.sheets.length + 1}`;
    if (S.findSheetByName(doc, name)) name = S.uniqueSheetName(doc, name);
    const sheet: SheetData = S.createSheet(S.newSheetId(), name, Math.max(S.DEFAULT_ROWS, ws.rowCount + 50), Math.max(S.DEFAULT_COLS, ws.columnCount + 2));
    sheet.rows = Math.min(sheet.rows, S.MAX_GRID_ROWS);
    sheet.cols = Math.min(sheet.cols, S.MAX_GRID_COLS);
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (row.height && Math.abs(row.height - 15) > 0.5) (sheet.rowHeights ??= {})[String(Number(row.number) - 1)] = Math.round(row.height / 0.75);
      row.eachCell({ includeEmpty: false }, (cell) => {
        const r = Number(cell.row) - 1;
        const c = Number(cell.col) - 1;
        if (r >= S.MAX_GRID_ROWS || c >= S.MAX_GRID_COLS) return;
        if (cell.isMerged && cell.master !== cell) return;
        const raw = excelCellToRaw(ws, cell);
        const style = excelStyle(cell);
        if (raw === undefined && !style) return;
        if (++total > MAX_IMPORT_CELLS) throw new ImportError(`Die Datei enthält zu viele Zellen (max. ${MAX_IMPORT_CELLS}).`);
        sheet.cells[S.cellKey(r, c)] = { ...(raw !== undefined && raw !== '' ? { v: raw } : {}), ...(style ? { s: style } : {}) };
      });
    });
    ws.columns?.forEach((col, i) => {
      if (col?.width && Math.abs(col.width - 9.140625) > 0.2) (sheet.colWidths ??= {})[String(i)] = Math.max(20, Math.round(col.width * PX_PER_CHAR + 5));
    });
    const view = ws.views?.[0] as { state?: string; xSplit?: number; ySplit?: number } | undefined;
    if (view?.state === 'frozen') {
      if (view.ySplit) sheet.frozenRows = Math.min(100, view.ySplit);
      if (view.xSplit) sheet.frozenCols = Math.min(50, view.xSplit);
    }
    doc.sheets.push(sheet);
  });
  if (!doc.sheets.length) doc.sheets.push(S.createSheet(S.newSheetId(), 'Tabelle1'));
  return doc;
}

export function csvToWorkbook(buf: Buffer, name: string, locale: 'de' | 'en' = 'de'): WorkbookData {
  const rows = parseCsv(decodeText(buf));
  const sheetName = name.replace(/[[\]:*?/\\]/g, '_').slice(0, 100) || 'Tabelle1';
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const sheet = S.createSheet(S.newSheetId(), sheetName, Math.max(S.DEFAULT_ROWS, rows.length + 50), Math.max(S.DEFAULT_COLS, width + 2));
  if (rows.length * width > MAX_IMPORT_CELLS) throw new ImportError(`Die Datei enthält zu viele Zellen (max. ${MAX_IMPORT_CELLS}).`);
  rows.forEach((row, r) =>
    row.forEach((text, c) => {
      if (text === '') return;
      const parsed = S.parseUserInput(text, locale);
      // CSV content is data, never formulas
      const raw = S.isFormulaRaw(parsed.raw) ? S.textToRaw(text) : parsed.raw;
      sheet.cells[S.cellKey(r, c)] = { v: raw, ...(parsed.format && !S.isFormulaRaw(parsed.raw) ? { s: { nf: parsed.format } } : {}) };
    }),
  );
  if (rows.length) sheet.frozenRows = 1;
  return { sheets: [sheet], locale };
}

export function sheetToCsv(data: WorkbookData, sheetId: string, delimiter = ';'): string {
  const model = new S.WorkbookModel(S.cloneWorkbook(data));
  const sheet = S.findSheet(data, sheetId);
  if (!sheet) throw new ImportError('Tabellenblatt nicht gefunden');
  const bounds = S.usedBounds(sheet);
  const rows: string[][] = [];
  for (let r = 0; r < bounds.rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < bounds.cols; c++) row.push(model.view(sheet.id, r, c).text);
    rows.push(row);
  }
  return toCsv(rows, delimiter);
}
