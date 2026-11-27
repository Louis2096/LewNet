import { describe, expect, it } from 'vitest';
import {
  adjustDecimals,
  applyOp,
  cloneWorkbook,
  createSheet,
  extractReferences,
  formatGeneral,
  formatValue,
  parseUserInput,
  rawToEditText,
  shiftFormula,
  transformOp,
  validateOp,
  WorkbookModel,
  type Op,
  type WorkbookData,
} from '../src/spreadsheet/index';

function doc(): WorkbookData {
  return {
    locale: 'de',
    sheets: [
      {
        ...createSheet('s1', 'Tabelle1', 20, 10),
        cells: {
          '0:0': { v: '1' },
          '1:0': { v: '2' },
          '2:0': { v: '3' },
          '3:0': { v: '=SUM(A1:A3)' },
          '4:0': { v: '=A3*2', s: { b: true } },
          '0:1': { v: '=A2' },
        },
      },
      { ...createSheet('s2', 'Daten', 20, 10), cells: { '0:0': { v: '=Tabelle1!A3+Tabelle1!A2' } } },
    ],
  };
}

function apply(d: WorkbookData, ops: Op[]) {
  for (const op of ops) applyOp(d, op);
}

describe('structural operations', () => {
  it('inserts rows and rewrites references on all sheets', () => {
    const d = doc();
    const res = applyOp(d, { t: 'insertRows', sheet: 's1', at: 1, count: 2 });
    const s1 = d.sheets[0]!;
    expect(s1.cells['5:0']?.v).toBe('=SUM(A1:A5)');
    expect(s1.cells['6:0']?.v).toBe('=A5*2');
    expect(s1.cells['6:0']?.s?.b).toBe(true);
    expect(s1.cells['0:1']?.v).toBe('=A4');
    expect(s1.cells['3:0']?.v).toBe('2');
    expect(d.sheets[1]!.cells['0:0']?.v).toBe('=Tabelle1!A5+Tabelle1!A4');
    expect(s1.rows).toBe(22);
    // undo restores exactly
    apply(d, res.inverse);
    expect(d).toEqual(doc());
  });

  it('deletes rows, produces #REF! and undo restores formulas', () => {
    const d = doc();
    const res = applyOp(d, { t: 'deleteRows', sheet: 's1', at: 1, count: 1 });
    const s1 = d.sheets[0]!;
    expect(s1.cells['2:0']?.v).toBe('=SUM(A1:A2)');
    expect(s1.cells['0:1']?.v).toBe('=#REF!');
    expect(d.sheets[1]!.cells['0:0']?.v).toBe('=Tabelle1!A2+#REF!');
    apply(d, res.inverse);
    expect(d).toEqual(doc());
  });

  it('deletes and restores columns', () => {
    const d = doc();
    const res = applyOp(d, { t: 'deleteCols', sheet: 's1', at: 0, count: 1 });
    expect(d.sheets[0]!.cells['0:0']?.v).toBe('=#REF!');
    apply(d, res.inverse);
    expect(d).toEqual(doc());
  });

  it('renames, removes and restores sheets', () => {
    const d = doc();
    const r1 = applyOp(d, { t: 'renameSheet', sheet: 's1', name: 'Übersicht 2026' });
    expect(d.sheets[1]!.cells['0:0']?.v).toBe("='Übersicht 2026'!A3+'Übersicht 2026'!A2");
    apply(d, r1.inverse);
    expect(d).toEqual(doc());
    const r2 = applyOp(d, { t: 'removeSheet', sheet: 's1' });
    expect(d.sheets).toHaveLength(1);
    expect(d.sheets[0]!.cells['0:0']?.v).toBe('=#REF!+#REF!');
    apply(d, r2.inverse);
    expect(d).toEqual(doc());
  });

  it('undoes set, style and clear operations', () => {
    const d = doc();
    const original = cloneWorkbook(d);
    const ops: Op[] = [
      { t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: '5' }, { r: 9, c: 9, v: 'neu', s: { i: true } }, { r: 0, c: 0, v: '6' }] },
      { t: 'style', sheet: 's1', range: { r1: 0, c1: 0, r2: 4, c2: 1 }, patch: { bg: '#ffff00', b: null } },
      { t: 'clear', sheet: 's1', range: { r1: 0, c1: 0, r2: 2, c2: 0 }, what: 'all' },
      { t: 'colWidth', sheet: 's1', col: 2, count: 3, width: 150 },
      { t: 'freeze', sheet: 's1', rows: 1, cols: 0 },
    ];
    const inverses: Op[][] = [];
    for (const op of ops) inverses.push(applyOp(d, op).inverse);
    expect(d.sheets[0]!.cells['4:0']?.s).toEqual({ bg: '#ffff00' });
    expect(d.sheets[0]!.cells['0:0']).toBeUndefined();
    for (const inv of inverses.reverse()) apply(d, inv);
    expect(JSON.parse(JSON.stringify(d))).toEqual(JSON.parse(JSON.stringify(original)));
  });

  it('validates operations', () => {
    const d = doc();
    expect(validateOp(d, { t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: 'x' }] })).toBeNull();
    expect(validateOp(d, { t: 'set', sheet: 'nope', cells: [{ r: 0, c: 0, v: 'x' }] })).toBeTruthy();
    expect(validateOp(d, { t: 'set', sheet: 's1', cells: [{ r: -1, c: 0, v: 'x' }] })).toBeTruthy();
    expect(validateOp(d, { t: 'style', sheet: 's1', range: { r1: 0, c1: 0, r2: 0, c2: 0 }, patch: { fc: 'red' } })).toBeTruthy();
    expect(validateOp(d, { t: 'renameSheet', sheet: 's1', name: 'Daten' })).toBeTruthy();
    expect(validateOp(d, { t: 'renameSheet', sheet: 's1', name: 'A/B' })).toBeTruthy();
    expect(validateOp(d, { t: 'addSheet', sheet: 's3', name: 'Neu' })).toBeNull();
    expect(validateOp({ sheets: [d.sheets[0]!] }, { t: 'removeSheet', sheet: 's1' })).toBeTruthy();
    expect(validateOp(d, { t: 'deleteRows', sheet: 's1', at: 0, count: 20 })).toBeTruthy();
  });
});

describe('operational transformation', () => {
  it('rebases cell edits over concurrent row insertions and deletions', () => {
    const d = doc();
    const insert = applyOp(d, { t: 'insertRows', sheet: 's1', at: 2, count: 3 }).annotated;
    const edit: Op = { t: 'set', sheet: 's1', cells: [{ r: 1, c: 0, v: 'a' }, { r: 5, c: 1, v: '=A3+B1' }] };
    expect(transformOp(edit, insert)).toEqual({
      t: 'set',
      sheet: 's1',
      cells: [
        { r: 1, c: 0, v: 'a' },
        { r: 8, c: 1, v: '=A6+B1' },
      ],
    });
    const del = applyOp(cloneWorkbook(doc()), { t: 'deleteRows', sheet: 's1', at: 1, count: 1 }).annotated;
    expect(transformOp({ t: 'set', sheet: 's1', cells: [{ r: 1, c: 0, v: 'x' }] }, del)).toBeNull();
    expect(transformOp({ t: 'style', sheet: 's1', range: { r1: 0, c1: 0, r2: 4, c2: 0 }, patch: { b: true } }, del)).toEqual({
      t: 'style',
      sheet: 's1',
      range: { r1: 0, c1: 0, r2: 3, c2: 0 },
      patch: { b: true },
    });
  });

  it('rebases structural operations', () => {
    const ins = (at: number, count: number): Op => ({ t: 'insertRows', sheet: 's1', at, count, name: 'Tabelle1' });
    const delr = (at: number, count: number): Op => ({ t: 'deleteRows', sheet: 's1', at, count, name: 'Tabelle1' });
    expect(transformOp(ins(5, 1), ins(2, 2))).toMatchObject({ at: 7 });
    expect(transformOp(ins(1, 1), ins(2, 2))).toMatchObject({ at: 1 });
    expect(transformOp(delr(5, 2), delr(4, 2))).toMatchObject({ at: 4, count: 1 });
    expect(transformOp(delr(5, 2), delr(5, 2))).toBeNull();
    expect(transformOp(delr(2, 2), ins(3, 1))).toMatchObject({ at: 2, count: 3 });
  });

  it('converges when two clients edit concurrently', () => {
    // client A inserts rows, client B edits a cell below; server order: A, B
    const server = doc();
    const a = applyOp(server, { t: 'insertRows', sheet: 's1', at: 0, count: 1 }).annotated;
    const bOp: Op = { t: 'set', sheet: 's1', cells: [{ r: 2, c: 0, v: '=A1*10' }] };
    const bT = transformOp(bOp, a)!;
    applyOp(server, bT);
    // client B applied its own op optimistically, then receives A's op and its own echo
    const clientB = doc();
    applyOp(clientB, bOp);
    applyOp(clientB, a);
    applyOp(clientB, bT);
    expect(clientB).toEqual(server);
    expect(server.sheets[0]!.cells['3:0']?.v).toBe('=A2*10');
  });

  it('rewrites formulas over renames and removed sheets', () => {
    const rename: Op = { t: 'renameSheet', sheet: 's2', name: 'Neu', prev: 'Daten' };
    expect(transformOp({ t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: '=Daten!A1' }] }, rename)).toEqual({
      t: 'set',
      sheet: 's1',
      cells: [{ r: 0, c: 0, v: '=Neu!A1' }],
    });
    const remove: Op = { t: 'removeSheet', sheet: 's2', name: 'Daten' };
    expect(transformOp({ t: 'set', sheet: 's2', cells: [{ r: 0, c: 0, v: '1' }] }, remove)).toBeNull();
  });
});

describe('copy and references', () => {
  it('shifts relative references', () => {
    expect(shiftFormula('=A1+$B$2+C$3+$D4', 2, 1)).toBe('=B3+$B$2+D$3+$D6');
    expect(shiftFormula('=SUM(A1:A3)', 1, 0)).toBe('=SUM(A2:A4)');
    expect(shiftFormula('=A1', -1, 0)).toBe('=#REF!');
    expect(shiftFormula('=SUM(A:A)', 5, 1)).toBe('=SUM(B:B)');
  });

  it('extracts references from incomplete formulas', () => {
    const refs = extractReferences("=SUM(A1:B3;'Daten'!C5)+");
    expect(refs.map((r) => [r.sheet, r.r1, r.c1, r.r2, r.c2])).toEqual([
      [undefined, 0, 0, 2, 1],
      ['Daten', 4, 2, 4, 2],
    ]);
  });
});

describe('formatting', () => {
  it('formats numbers in German and English', () => {
    expect(formatValue(1234567.891, '#,##0.00', 'de').text).toBe('1.234.567,89');
    expect(formatValue(1234567.891, '#,##0.00', 'en').text).toBe('1,234,567.89');
    expect(formatValue(-5, '#,##0.00 "€"', 'de').text).toBe('-5,00 €');
    expect(formatValue(-5, '#,##0.00 "€";[Red]-#,##0.00 "€"', 'de')).toMatchObject({ text: '-5,00 €', color: '#ff0000' });
    expect(formatValue(0.125, '0.0%', 'de').text).toBe('12,5%');
    expect(formatValue(12345.678, '0.00E+00', 'en').text).toBe('1.23E+04');
    expect(formatValue(5, '000', 'de').text).toBe('005');
    expect(formatValue(1.005, '0.00', 'en').text).toBe('1.01');
    expect(formatValue(1500, '#,##0,"k"', 'en').text).toBe('2k');
    expect(formatValue('Text', '@', 'de').text).toBe('Text');
    expect(formatValue(true, undefined, 'de').text).toBe('WAHR');
  });

  it('formats dates and times', () => {
    const d = 46353.75; // 2026-11-27 18:00
    expect(formatValue(d, 'dd.mm.yyyy', 'de').text).toBe('27.11.2026');
    expect(formatValue(d, 'dd.mm.yyyy hh:mm', 'de').text).toBe('27.11.2026 18:00');
    expect(formatValue(d, 'ddd, d. mmm yy', 'de').text).toBe('Fr, 27. Nov 26');
    expect(formatValue(d, 'h:mm AM/PM', 'en').text).toBe('6:00 PM');
    expect(formatValue(1.5, '[h]:mm', 'de').text).toBe('36:00');
    expect(formatValue(d, 'TT.MM.JJJJ', 'de').text).toBe('27.11.2026');
  });

  it('formats general numbers', () => {
    expect(formatGeneral(0.1 + 0.2, 'de')).toBe('0,3');
    expect(formatGeneral(1 / 3, 'en')).toBe('0.333333333');
    expect(formatGeneral(123456789012, 'en')).toBe('123456789012');
    expect(formatGeneral(1.5e20, 'en')).toBe('1.5E+20');
    expect(formatGeneral(-42, 'de')).toBe('-42');
  });

  it('adjusts decimals', () => {
    expect(adjustDecimals(undefined, 1, 3)).toBe('0.0');
    expect(adjustDecimals('#,##0.00 "€"', 1)).toBe('#,##0.000 "€"');
    expect(adjustDecimals('0.0%', -1)).toBe('0%');
  });
});

describe('user input', () => {
  it('parses German input', () => {
    expect(parseUserInput('3,5', 'de')).toEqual({ raw: '3.5' });
    expect(parseUserInput('1.234,56', 'de')).toEqual({ raw: '1234.56' });
    expect(parseUserInput('-7', 'de')).toEqual({ raw: '-7' });
    expect(parseUserInput('12,5 %', 'de')).toEqual({ raw: '0.125', format: '0.0%' });
    expect(parseUserInput('19,99 €', 'de')).toEqual({ raw: '19.99', format: '#,##0.00 "€"' });
    expect(parseUserInput('24.12.2026', 'de')).toEqual({ raw: '46380', format: 'dd.mm.yyyy' });
    expect(parseUserInput('wahr', 'de')).toEqual({ raw: 'TRUE' });
    expect(parseUserInput('=summe(a1;a2)', 'de').raw).toBe('=SUM(A1,A2)');
    expect(rawToEditText('=SUM(A1,2.5)', 'de')).toBe('=SUMME(A1;2,5)');
    expect(rawToEditText('=SUM(A1,2.5)', 'en')).toBe('=SUM(A1,2.5)');
    expect(parseUserInput('Hallo', 'de')).toEqual({ raw: 'Hallo' });
    expect(parseUserInput('00123', 'de', '@')).toEqual({ raw: "'00123" });
    expect(parseUserInput("'123", 'de')).toEqual({ raw: "'123" });
  });

  it('converts raw values back to editable text', () => {
    expect(rawToEditText('3.5', 'de')).toBe('3,5');
    expect(rawToEditText('46380', 'de', 'dd.mm.yyyy')).toBe('24.12.2026');
    expect(rawToEditText('0.125', 'de', '0.0%')).toBe('12,5%');
    expect(rawToEditText("'123", 'de')).toBe("'123");
    expect(rawToEditText('=SUM(A1)', 'de')).toBe('=SUMME(A1)');
  });
});

describe('model', () => {
  it('formats views and notifies listeners', () => {
    const m = new WorkbookModel(doc());
    const events: string[] = [];
    m.subscribe((c) => events.push(c.op?.t ?? 'reset'));
    m.apply({ t: 'style', sheet: 's1', range: { r1: 3, c1: 0, r2: 3, c2: 0 }, patch: { nf: '#,##0.00 "€"' } });
    expect(m.view('s1', 3, 0)).toMatchObject({ text: '6,00 €', align: 'right', value: 6 });
    expect(events).toEqual(['style']);
  });
});
