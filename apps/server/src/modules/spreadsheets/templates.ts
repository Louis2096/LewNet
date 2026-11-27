/**
 * Workbook templates. Templates that use live data (licenses, inventory)
 * demonstrate the integration between modules.
 */
import { hasPermission, Spreadsheet as S } from '@lewnet/shared';
import type { AppContext } from '../../context';
import type { AuthInfo } from '../../core/auth/types';
import { licenseBaseQuery } from '../licenses/routes';
import { BILLING_LABELS, mapLicense, STATUS_LABELS, TYPE_LABELS, type LicenseRow } from '../licenses/model';

type Cell = string | number | boolean | null | { v: string | number | boolean | null; s?: S.CellStyle };

export interface TemplateInfo {
  id: string;
  title: string;
  description: string;
  module?: string;
  permission?: string;
}

export const TEMPLATES: TemplateInfo[] = [
  { id: 'blank', title: 'Leere Arbeitsmappe', description: 'Eine leere Tabelle' },
  { id: 'budget', title: 'Budgetplanung', description: 'Monatliche Einnahmen und Ausgaben mit Summen und Diagrammdaten' },
  { id: 'quote', title: 'Angebot / Kalkulation', description: 'Positionen mit Menge, Einzelpreis, Rabatt und Mehrwertsteuer' },
  { id: 'licenses', title: 'Lizenzübersicht', description: 'Aktuelle Lizenzen mit Kosten-Auswertung (live aus der Lizenzverwaltung)', module: 'licenses', permission: 'licenses.view' },
  { id: 'assets', title: 'Inventarliste', description: 'Aktuelles Inventar mit Auswertung nach Kategorie', module: 'assets', permission: 'assets.view' },
];

const HEADER: S.CellStyle = { b: true, fc: '#ffffff', bg: '#4f46e5' };
const TOTAL: S.CellStyle = { b: true, bg: '#eef2ff', bd: { t: '#4f46e5' } };
const EUR = '#,##0.00 "€"';
const DATE = 'dd.mm.yyyy';

function raw(v: string | number | boolean | null): string | undefined {
  if (v === null || v === '') return undefined;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v.startsWith('=') ? v : S.textToRaw(v);
}

function sheetFrom(name: string, rows: Cell[][], opts: { widths?: number[]; frozenRows?: number; formats?: Record<number, string> } = {}): S.SheetData {
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const sheet = S.createSheet(S.newSheetId(), name, Math.max(S.DEFAULT_ROWS, rows.length + 50), Math.max(S.DEFAULT_COLS, width + 1));
  rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      const obj = cell !== null && typeof cell === 'object' ? cell : { v: cell };
      const v = raw(obj.v);
      let s = obj.s;
      const fmt = opts.formats?.[c];
      if (fmt && r > 0 && !s?.nf) s = { ...(s ?? {}), nf: fmt };
      if (v === undefined && !s) return;
      sheet.cells[S.cellKey(r, c)] = { ...(v !== undefined ? { v } : {}), ...(s ? { s } : {}) };
    }),
  );
  if (opts.widths) sheet.colWidths = Object.fromEntries(opts.widths.map((w, i) => [String(i), w]));
  if (opts.frozenRows) sheet.frozenRows = opts.frozenRows;
  return sheet;
}

const h = (v: string): Cell => ({ v, s: HEADER });

function budget(): S.WorkbookData {
  const months = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const cols = months.map((_, i) => S.colName(i + 1));
  const income = [
    ['Umsatz Produkte', 12000],
    ['Umsatz Dienstleistungen', 8000],
    ['Sonstige Einnahmen', 500],
  ] as const;
  const expenses = [
    ['Personal', 9500],
    ['Miete', 1800],
    ['Software & Lizenzen', 650],
    ['Marketing', 1200],
    ['Sonstiges', 700],
  ] as const;
  const rows: Cell[][] = [[h('Position'), ...months.map(h), h('Summe')]];
  rows.push([{ v: 'Einnahmen', s: { b: true } }]);
  const incomeStart = rows.length + 1;
  for (const [label, base] of income) rows.push([label, ...months.map((_, i) => Math.round(base * (1 + i * 0.01))), `=SUM(B${rows.length + 1}:M${rows.length + 1})`]);
  const incomeEnd = rows.length;
  rows.push([{ v: 'Summe Einnahmen', s: TOTAL }, ...cols.map((c) => ({ v: `=SUM(${c}${incomeStart}:${c}${incomeEnd})`, s: TOTAL })), { v: `=SUM(N${incomeStart}:N${incomeEnd})`, s: TOTAL }]);
  const incomeTotalRow = rows.length;
  rows.push([]);
  rows.push([{ v: 'Ausgaben', s: { b: true } }]);
  const expStart = rows.length + 1;
  for (const [label, base] of expenses) rows.push([label, ...months.map(() => base), `=SUM(B${rows.length + 1}:M${rows.length + 1})`]);
  const expEnd = rows.length;
  rows.push([{ v: 'Summe Ausgaben', s: TOTAL }, ...cols.map((c) => ({ v: `=SUM(${c}${expStart}:${c}${expEnd})`, s: TOTAL })), { v: `=SUM(N${expStart}:N${expEnd})`, s: TOTAL }]);
  const expTotalRow = rows.length;
  rows.push([]);
  rows.push([
    { v: 'Ergebnis', s: { ...TOTAL, bg: '#dcfce7' } },
    ...[...cols, 'N'].map((c) => ({ v: `=${c}${incomeTotalRow}-${c}${expTotalRow}`, s: { ...TOTAL, bg: '#dcfce7' } })),
  ]);
  rows.push([{ v: 'Marge', s: { i: true } }, ...[...cols, 'N'].map((c) => ({ v: `=IFERROR(${c}${rows.length}/${c}${incomeTotalRow},0)`, s: { i: true, nf: '0.0%' } }))]);
  const sheet = sheetFrom('Budget 2027', rows, { widths: [190, ...months.map(() => 90), 110], frozenRows: 1 });
  sheet.frozenCols = 1;
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const [r, c] = S.parseCellKey(key);
    if (r > 0 && c > 0 && !cell.s?.nf) cell.s = { ...(cell.s ?? {}), nf: EUR };
  }
  return { sheets: [sheet], locale: 'de' };
}

function quote(): S.WorkbookData {
  const rows: Cell[][] = [
    [{ v: 'Angebot', s: { b: true, fs: 16 } }],
    ['Kunde:', 'Musterkunde GmbH'],
    ['Datum:', { v: '=TODAY()', s: { nf: DATE, ha: 'left' } }],
    ['Gültig bis:', { v: '=B3+30', s: { nf: DATE, ha: 'left' } }],
    [],
    [h('Pos.'), h('Beschreibung'), h('Menge'), h('Einheit'), h('Einzelpreis'), h('Rabatt'), h('Gesamt')],
  ];
  const items: Array<[string, number, string, number, number]> = [
    ['LewNet Einrichtung und Schulung', 1, 'Pauschal', 1500, 0],
    ['Lizenz LewNet Business (12 Monate)', 25, 'Benutzer', 96, 0.1],
    ['Datenübernahme aus Excel', 8, 'Stunden', 110, 0],
    ['Support-Paket Premium', 12, 'Monate', 149, 0.05],
  ];
  for (const [i, [desc, qty, unit, price, disc]] of items.entries()) {
    const r = rows.length + 1;
    rows.push([i + 1, desc, qty, unit, { v: price, s: { nf: EUR } }, { v: disc, s: { nf: '0%' } }, { v: `=C${r}*E${r}*(1-F${r})`, s: { nf: EUR } }]);
  }
  const last = rows.length;
  rows.push([]);
  rows.push(['', '', '', '', '', { v: 'Netto', s: { b: true } }, { v: `=SUM(G7:G${last})`, s: { nf: EUR, b: true } }]);
  const net = rows.length;
  rows.push(['', '', '', '', '', { v: 'MwSt.', s: { b: true } }, { v: 0.19, s: { nf: '0%' } }]);
  rows.push(['', '', '', '', '', { v: 'MwSt.-Betrag', s: { b: true } }, { v: `=ROUND(G${net}*G${net + 1},2)`, s: { nf: EUR } }]);
  rows.push(['', '', '', '', '', { v: 'Brutto', s: TOTAL }, { v: `=G${net}+G${net + 2}`, s: { ...TOTAL, nf: EUR } }]);
  return { sheets: [sheetFrom('Angebot', rows, { widths: [60, 300, 70, 90, 110, 80, 120] })], locale: 'de' };
}

async function licensesTemplate(ctx: AppContext, auth: AuthInfo): Promise<S.WorkbookData> {
  const expiringDays = ctx.settings.get<number>('licenses.expiringDays');
  const rows = (await licenseBaseQuery(ctx.db).orderBy('license_products.name')) as LicenseRow[];
  const list = rows.map((r) => mapLicense(r, { showKey: hasPermission(auth.permissions, 'licenses.view_keys'), expiringDays }));
  const header = ['Produkt', 'Hersteller', 'Kategorie', 'Bezeichnung', 'Lizenztyp', 'Status', 'Plätze', 'Zugewiesen', 'Ablaufdatum', 'Abrechnung', 'Kosten', 'Kosten/Jahr', 'Verantwortlich'];
  const data: Cell[][] = [header.map(h)];
  const factor = `IFS(J{r}="Monatlich",12,J{r}="Quartalsweise",4,J{r}="Jährlich",1,TRUE,0)`;
  for (const l of list) {
    const r = data.length + 1;
    data.push([
      String(l.productName ?? ''),
      String(l.manufacturer ?? ''),
      String(l.productCategory ?? ''),
      String(l.name ?? ''),
      TYPE_LABELS[String(l.type)] ?? String(l.type),
      STATUS_LABELS[l.effectiveStatus] ?? l.effectiveStatus,
      l.seats,
      l.assignedCount ?? 0,
      l.expiresAt ? { v: S.ymdToSerial(...(String(l.expiresAt).split('-').map(Number) as [number, number, number])), s: { nf: DATE } } : null,
      BILLING_LABELS[String(l.billingCycle)] ?? String(l.billingCycle),
      l.cost,
      { v: `=K${r}*${factor.replaceAll('{r}', String(r))}` },
      String(l.ownerName ?? ''),
    ]);
  }
  const last = data.length;
  data.push([]);
  data.push([{ v: 'Summe', s: TOTAL }, ...Array(5).fill({ v: null, s: TOTAL }), { v: `=SUM(G2:G${last})`, s: TOTAL }, { v: `=SUM(H2:H${last})`, s: TOTAL }, { v: null, s: TOTAL }, { v: null, s: TOTAL }, { v: `=SUM(K2:K${last})`, s: { ...TOTAL, nf: EUR } }, { v: `=SUM(L2:L${last})`, s: { ...TOTAL, nf: EUR } }, { v: null, s: TOTAL }]);
  const sheet1 = sheetFrom('Lizenzen', data, { widths: [200, 130, 110, 140, 120, 110, 70, 90, 100, 110, 100, 110, 140], frozenRows: 1, formats: { 10: EUR, 11: EUR } });

  const statuses = ['Aktiv', 'Läuft bald ab', 'Abgelaufen', 'Gekündigt', 'Widerrufen'];
  const categories = [...new Set(list.map((l) => String(l.productCategory ?? '')).filter(Boolean))];
  const summary: Cell[][] = [[h('Auswertung'), h('Wert')]];
  summary.push(['Anzahl Lizenzen', `=COUNTA(Lizenzen!A2:A${last})`]);
  summary.push(['Kosten pro Jahr', { v: `=SUM(Lizenzen!L2:L${last})`, s: { nf: EUR } }]);
  summary.push(['Platz-Auslastung', { v: `=IFERROR(SUM(Lizenzen!H2:H${last})/SUM(Lizenzen!G2:G${last}),0)`, s: { nf: '0.0%' } }]);
  summary.push(['Nächster Ablauf', { v: `=IFERROR(MINIFS(Lizenzen!I2:I${last},Lizenzen!I2:I${last},">="&TODAY()),"")`, s: { nf: DATE } }]);
  summary.push([]);
  summary.push([h('Status'), h('Anzahl')]);
  for (const st of statuses) summary.push([st, `=COUNTIF(Lizenzen!F2:F${last},A${summary.length + 1})`]);
  if (categories.length) {
    summary.push([]);
    summary.push([h('Kategorie'), h('Kosten/Jahr')]);
    for (const cat of categories) summary.push([cat, { v: `=SUMIF(Lizenzen!C2:C${last},A${summary.length + 1},Lizenzen!L2:L${last})`, s: { nf: EUR } }]);
  }
  const sheet2 = sheetFrom('Auswertung', summary, { widths: [200, 140] });
  return { sheets: [sheet1, sheet2], locale: 'de' };
}

async function assetsTemplate(ctx: AppContext): Promise<S.WorkbookData> {
  const rows = (await ctx.db('assets')
    .leftJoin('users', 'users.id', 'assets.assigned_user_id')
    .select('assets.*', 'users.name as user_name')
    .orderBy('assets.name')) as Array<Record<string, unknown>>;
  const data: Cell[][] = [['Inventarnummer', 'Bezeichnung', 'Kategorie', 'Status', 'Hersteller', 'Modell', 'Seriennummer', 'Zugewiesen an', 'Standort', 'Kaufpreis', 'Garantie bis'].map(h)];
  for (const r of rows) {
    const w = r.warranty_until ? String(r.warranty_until).split('-').map(Number) : null;
    data.push([
      String(r.asset_tag ?? ''),
      String(r.name),
      String(r.category),
      String(r.status),
      String(r.manufacturer ?? ''),
      String(r.model ?? ''),
      String(r.serial_number ?? ''),
      String(r.user_name ?? ''),
      String(r.location ?? ''),
      r.purchase_price_cents === null || r.purchase_price_cents === undefined ? null : Number(r.purchase_price_cents) / 100,
      w ? { v: S.ymdToSerial(w[0]!, w[1]!, w[2]!), s: { nf: DATE } } : null,
    ]);
  }
  const last = data.length;
  data.push([]);
  data.push([{ v: 'Gesamtwert', s: TOTAL }, ...Array(8).fill({ v: null, s: TOTAL }), { v: `=SUM(J2:J${last})`, s: { ...TOTAL, nf: EUR } }, { v: null, s: TOTAL }]);
  return { sheets: [sheetFrom('Inventar', data, { widths: [120, 200, 100, 100, 110, 120, 140, 140, 120, 100, 100], frozenRows: 1, formats: { 9: EUR } })], locale: 'de' };
}

export async function buildTemplate(ctx: AppContext, auth: AuthInfo, id: string): Promise<S.WorkbookData> {
  const info = TEMPLATES.find((t) => t.id === id);
  if (!info) throw new Error('Unbekannte Vorlage');
  if (info.module && !ctx.modules.isEnabled(info.module)) throw new Error('Das benötigte Modul ist deaktiviert');
  if (info.permission && !hasPermission(auth.permissions, info.permission)) throw new Error('Für diese Vorlage fehlt die Berechtigung');
  switch (id) {
    case 'budget':
      return budget();
    case 'quote':
      return quote();
    case 'licenses':
      return licensesTemplate(ctx, auth);
    case 'assets':
      return assetsTemplate(ctx);
    default:
      return S.createWorkbook('Tabelle1', 'de');
  }
}
