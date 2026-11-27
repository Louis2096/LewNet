/** Pure helpers that turn editor actions into document operations. */
import { Spreadsheet as S } from '@lewnet/shared';

type Op = S.Op;
type Rect = S.Rect;
type SheetData = S.SheetData;

export interface CellPos {
  r: number;
  c: number;
}

export interface Selection {
  anchor: CellPos;
  focus: CellPos;
}

export function selRect(sel: Selection): Rect {
  return S.normalizeRect(sel.anchor.r, sel.anchor.c, sel.focus.r, sel.focus.c);
}

export function single(r: number, c: number): Selection {
  return { anchor: { r, c }, focus: { r, c } };
}

/** Converts typed text into a set-op for one cell (keeps existing style, adds suggested number format). */
export function setValueOp(model: S.WorkbookModel, sheetId: string, r: number, c: number, text: string): Op {
  const cell = model.getCell(sheetId, r, c);
  const parsed = S.parseUserInput(text, model.locale, cell?.s?.nf);
  const patch: S.CellPatch = { r, c, v: parsed.raw === '' ? null : parsed.raw };
  if (parsed.format && !cell?.s?.nf) patch.s = { ...(cell?.s ?? {}), nf: parsed.format };
  return { t: 'set', sheet: sheetId, cells: [patch] };
}

export function growOps(sheet: SheetData, rows: number, cols: number): Op[] {
  const needRows = Math.min(S.MAX_GRID_ROWS, rows);
  const needCols = Math.min(S.MAX_GRID_COLS, cols);
  if (needRows <= sheet.rows && needCols <= sheet.cols) return [];
  return [{ t: 'gridSize', sheet: sheet.id, rows: Math.max(sheet.rows, needRows), cols: Math.max(sheet.cols, needCols) }];
}

// ---------------------------------------------------------------- clipboard

export interface InternalClip {
  text: string;
  sheetId: string;
  rect: Rect;
  cells: Array<Array<S.CellData | undefined>>;
  cut: boolean;
}

let internalClip: InternalClip | null = null;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function tsvField(s: string): string {
  return /[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function copyRange(model: S.WorkbookModel, sheet: SheetData, rect: Rect, cut: boolean): { text: string; html: string } {
  const cells: InternalClip['cells'] = [];
  const lines: string[] = [];
  const htmlRows: string[] = [];
  for (let r = rect.r1; r <= rect.r2; r++) {
    const row: Array<S.CellData | undefined> = [];
    const texts: string[] = [];
    const tds: string[] = [];
    for (let c = rect.c1; c <= rect.c2; c++) {
      const data = sheet.cells[S.cellKey(r, c)];
      row.push(data ? JSON.parse(JSON.stringify(data)) : undefined);
      const view = model.view(sheet.id, r, c);
      texts.push(tsvField(view.text));
      const st = data?.s;
      const css = [st?.b && 'font-weight:bold', st?.i && 'font-style:italic', st?.fc && `color:${st.fc}`, st?.bg && `background:${st.bg}`].filter(Boolean).join(';');
      tds.push(`<td${css ? ` style="${css}"` : ''}>${escapeHtml(view.text)}</td>`);
    }
    cells.push(row);
    lines.push(texts.join('\t'));
    htmlRows.push(`<tr>${tds.join('')}</tr>`);
  }
  const text = lines.join('\r\n');
  internalClip = { text, sheetId: sheet.id, rect, cells, cut };
  return { text, html: `<table>${htmlRows.join('')}</table>` };
}

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQ = true;
    else if (ch === '\t') {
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
  return rows;
}

/** Builds ops for pasting clipboard text (internal clipboard keeps formulas and formats). */
export function pasteOps(model: S.WorkbookModel, sheet: SheetData, target: CellPos, text: string): { ops: Op[]; rect: Rect } {
  const clip = internalClip && internalClip.text === text ? internalClip : null;
  const ops: Op[] = [];
  const patches: S.CellPatch[] = [];
  let height: number;
  let width: number;
  if (clip) {
    height = clip.cells.length;
    width = clip.cells[0]?.length ?? 0;
    const dr = target.r - clip.rect.r1;
    const dc = target.c - clip.rect.c1;
    clip.cells.forEach((row, i) =>
      row.forEach((cell, j) => {
        let v = cell?.v ?? null;
        if (v && S.isFormulaRaw(v)) v = S.shiftFormula(v, dr, dc);
        patches.push({ r: target.r + i, c: target.c + j, v, s: cell?.s ?? null });
      }),
    );
    if (clip.cut) {
      // moving: clear the source cells that are not overwritten
      const clear: S.CellPatch[] = [];
      for (let r = clip.rect.r1; r <= clip.rect.r2; r++) {
        for (let c = clip.rect.c1; c <= clip.rect.c2; c++) {
          const inside = clip.sheetId === sheet.id && r >= target.r && r < target.r + height && c >= target.c && c < target.c + width;
          if (!inside) clear.push({ r, c, v: null, s: null });
        }
      }
      if (clear.length) ops.push({ t: 'set', sheet: clip.sheetId, cells: clear });
      internalClip = null;
    }
  } else {
    const rows = parseTsv(text.replace(/\r?\n$/, ''));
    height = rows.length;
    width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    rows.forEach((row, i) =>
      row.forEach((val, j) => {
        const r = target.r + i;
        const c = target.c + j;
        const existing = model.getCell(sheet.id, r, c);
        const parsed = S.parseUserInput(val, model.locale, existing?.s?.nf);
        const p: S.CellPatch = { r, c, v: parsed.raw === '' ? null : parsed.raw };
        if (parsed.format && !existing?.s?.nf) p.s = { ...(existing?.s ?? {}), nf: parsed.format };
        patches.push(p);
      }),
    );
  }
  const rect = { r1: target.r, c1: target.c, r2: target.r + height - 1, c2: target.c + width - 1 };
  const valid = patches.filter((p) => p.r < S.MAX_GRID_ROWS && p.c < S.MAX_GRID_COLS);
  return { ops: [...growOps(sheet, rect.r2 + 1, rect.c2 + 1), ...ops, ...(valid.length ? [{ t: 'set' as const, sheet: sheet.id, cells: valid }] : [])], rect };
}

// ---------------------------------------------------------------- fill

const TRAILING_NUMBER = /^(.*?)(\d+)$/;

/** Fill handle: extends `src` into `target` (same columns or same rows), detecting series. */
export function fillOps(model: S.WorkbookModel, sheet: SheetData, src: Rect, target: Rect): Op[] {
  const vertical = target.c1 === src.c1 && target.c2 === src.c2;
  const patches: S.CellPatch[] = [];
  const lines = vertical ? src.c2 - src.c1 + 1 : src.r2 - src.r1 + 1;
  const srcLen = vertical ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1;
  const forward = vertical ? target.r2 > src.r2 : target.c2 > src.c2;
  const from = vertical ? (forward ? src.r2 + 1 : target.r1) : forward ? src.c2 + 1 : target.c1;
  const to = vertical ? (forward ? target.r2 : src.r1 - 1) : forward ? target.c2 : src.c1 - 1;
  for (let line = 0; line < lines; line++) {
    const cells: Array<S.CellData | undefined> = [];
    for (let k = 0; k < srcLen; k++) {
      const r = vertical ? src.r1 + k : src.r1 + line;
      const c = vertical ? src.c1 + line : src.c1 + k;
      cells.push(sheet.cells[S.cellKey(r, c)]);
    }
    const nums = cells.map((cell) => (cell?.v && !S.isFormulaRaw(cell.v) ? S.rawToLiteral(cell.v) : null));
    const allNumbers = nums.every((n) => typeof n === 'number');
    let step = 0;
    if (allNumbers && srcLen >= 2) step = ((nums[srcLen - 1] as number) - (nums[0] as number)) / (srcLen - 1);
    const isDate = allNumbers && srcLen === 1 && S.isDateFormat(cells[0]?.s?.nf);
    if (isDate) step = 1;
    for (let pos = from; pos <= to; pos++) {
      const offset = forward ? pos - (vertical ? src.r1 : src.c1) : pos - (vertical ? src.r1 : src.c1);
      const k = ((offset % srcLen) + srcLen) % srcLen;
      const cell = cells[k];
      const r = vertical ? pos : src.r1 + line;
      const c = vertical ? src.c1 + line : pos;
      let v: string | null = cell?.v ?? null;
      if (v && S.isFormulaRaw(v)) {
        const srcR = vertical ? src.r1 + k : src.r1 + line;
        const srcC = vertical ? src.c1 + line : src.c1 + k;
        v = S.shiftFormula(v, r - srcR, c - srcC);
      } else if (allNumbers && (srcLen >= 2 || isDate)) {
        const base = nums[0] as number;
        const idx = pos - (vertical ? src.r1 : src.c1);
        v = String(Number((base + step * idx).toPrecision(15)));
      } else if (v && srcLen === 1) {
        const lit = S.rawToLiteral(v);
        if (typeof lit === 'string') {
          const m = TRAILING_NUMBER.exec(lit);
          if (m) {
            const idx = pos - (vertical ? src.r1 : src.c1);
            v = S.textToRaw(`${m[1]}${Number(m[2]) + idx}`);
          }
        }
      }
      patches.push({ r, c, v, s: cell?.s ?? null });
    }
  }
  if (!patches.length) return [];
  const maxR = Math.max(...patches.map((p) => p.r));
  const maxC = Math.max(...patches.map((p) => p.c));
  return [...growOps(sheet, maxR + 1, maxC + 1), { t: 'set', sheet: sheet.id, cells: patches }];
}

// ---------------------------------------------------------------- sort

/** Determines the range to sort: the selection, or the used data range for single cells. */
export function sortRange(model: S.WorkbookModel, sheet: SheetData, rect: Rect): { rect: Rect; header: boolean } {
  if (rect.r1 !== rect.r2 || rect.c1 !== rect.c2) return { rect, header: false };
  const bounds = S.usedBounds(sheet);
  const full = { r1: 0, c1: 0, r2: Math.max(0, bounds.rows - 1), c2: Math.max(0, bounds.cols - 1) };
  // header if the first row is text-only while the second row contains numbers or the first row is bold
  const first = [];
  for (let c = full.c1; c <= full.c2; c++) first.push(sheet.cells[S.cellKey(0, c)]);
  const header = first.some((cell) => cell?.s?.b) || first.every((cell) => !cell?.v || typeof S.rawToLiteral(cell.v) === 'string');
  return { rect: full, header: header && full.r2 > 0 };
}

export function sortOps(model: S.WorkbookModel, sheet: SheetData, rect: Rect, col: number, asc: boolean, header: boolean): Op[] {
  const start = header ? rect.r1 + 1 : rect.r1;
  if (start > rect.r2) return [];
  const rows: Array<{ r: number; key: S.Scalar; cells: Array<S.CellData | undefined> }> = [];
  for (let r = start; r <= rect.r2; r++) {
    const cells: Array<S.CellData | undefined> = [];
    for (let c = rect.c1; c <= rect.c2; c++) cells.push(sheet.cells[S.cellKey(r, c)]);
    rows.push({ r, key: model.getValue(sheet.id, r, col), cells });
  }
  const rank = (v: S.Scalar) => (v === null ? 3 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  rows.sort((a, b) => {
    const ra = rank(a.key);
    const rb = rank(b.key);
    if (ra !== rb) return ra - rb; // empty cells always last
    let cmp = 0;
    if (typeof a.key === 'number' && typeof b.key === 'number') cmp = a.key - b.key;
    else cmp = String(a.key ?? '').localeCompare(String(b.key ?? ''), model.locale, { numeric: true, sensitivity: 'base' });
    return asc ? cmp : -cmp;
  });
  const patches: S.CellPatch[] = [];
  rows.forEach((row, i) => {
    const targetR = start + i;
    row.cells.forEach((cell, j) => {
      let v = cell?.v ?? null;
      if (v && S.isFormulaRaw(v)) v = S.shiftFormula(v, targetR - row.r, 0);
      patches.push({ r: targetR, c: rect.c1 + j, v, s: cell?.s ?? null });
    });
  });
  return [{ t: 'set', sheet: sheet.id, cells: patches }];
}

// ---------------------------------------------------------------- AutoSum

/** =SUM over the numbers directly above (or left of) the active cell. */
export function autoSumOp(model: S.WorkbookModel, sheet: SheetData, pos: CellPos): Op | null {
  const isNum = (r: number, c: number) => typeof model.getValue(sheet.id, r, c) === 'number';
  let r = pos.r - 1;
  while (r >= 0 && isNum(r, pos.c)) r--;
  if (r < pos.r - 1) {
    return { t: 'set', sheet: sheet.id, cells: [{ r: pos.r, c: pos.c, v: `=SUM(${S.a1(r + 1, pos.c)}:${S.a1(pos.r - 1, pos.c)})` }] };
  }
  let c = pos.c - 1;
  while (c >= 0 && isNum(pos.r, c)) c--;
  if (c < pos.c - 1) {
    return { t: 'set', sheet: sheet.id, cells: [{ r: pos.r, c: pos.c, v: `=SUM(${S.a1(pos.r, c + 1)}:${S.a1(pos.r, pos.c - 1)})` }] };
  }
  return null;
}

/** Edge of the data block in a direction (Ctrl+Arrow). */
export function jump(model: S.WorkbookModel, sheet: SheetData, pos: CellPos, dr: number, dc: number): CellPos {
  const filled = (r: number, c: number) => !!sheet.cells[S.cellKey(r, c)]?.v;
  const maxR = sheet.rows - 1;
  const maxC = sheet.cols - 1;
  let { r, c } = pos;
  const inside = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr <= maxR && cc <= maxC;
  const next = () => ({ r: r + dr, c: c + dc });
  if (!inside(next().r, next().c)) return pos;
  if (filled(r, c) && filled(next().r, next().c)) {
    while (inside(r + dr, c + dc) && filled(r + dr, c + dc)) {
      r += dr;
      c += dc;
    }
    return { r, c };
  }
  r += dr;
  c += dc;
  while (inside(r, c) && !filled(r, c)) {
    if (!inside(r + dr, c + dc)) return { r, c };
    r += dr;
    c += dc;
  }
  return { r, c };
}

export function statsFor(model: S.WorkbookModel, sheetId: string, rect: Rect): { sum: number; count: number; numbers: number; avg: number | null } | null {
  const size = (rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1);
  if (size < 2 || size > 200_000) return null;
  let sum = 0;
  let numbers = 0;
  let count = 0;
  const sheet = model.sheet(sheetId);
  if (!sheet) return null;
  for (const key of Object.keys(sheet.cells)) {
    const [r, c] = S.parseCellKey(key);
    if (r < rect.r1 || r > rect.r2 || c < rect.c1 || c > rect.c2) continue;
    const v = model.getValue(sheetId, r, c);
    if (v === null || v === '') continue;
    count++;
    if (typeof v === 'number') {
      sum += v;
      numbers++;
    }
  }
  return { sum, count, numbers, avg: numbers ? sum / numbers : null };
}
