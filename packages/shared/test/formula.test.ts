import { describe, expect, it } from 'vitest';
import {
  canonicalizeFormula,
  listFunctions,
  localizeFormula,
  colIndex,
  colName,
  createSheet,
  FormulaError,
  parseFormula,
  printFormula,
  WorkbookModel,
  type Scalar,
  type WorkbookData,
} from '../src/spreadsheet/index';

/** Builds a single-sheet workbook from an A1 -> raw map and returns a value getter. */
function sheet(cells: Record<string, string>, extraSheets: Record<string, Record<string, string>> = {}) {
  const toCells = (m: Record<string, string>) => {
    const out: Record<string, { v: string }> = {};
    for (const [a1, v] of Object.entries(m)) {
      const match = /^([A-Z]+)(\d+)$/.exec(a1)!;
      out[`${Number(match[2]) - 1}:${colIndex(match[1]!)}`] = { v };
    }
    return out;
  };
  const doc: WorkbookData = {
    locale: 'de',
    sheets: [
      { ...createSheet('s1', 'Tabelle1'), cells: toCells(cells) },
      ...Object.entries(extraSheets).map(([name, c], i) => ({ ...createSheet(`x${i}`, name), cells: toCells(c) })),
    ],
  };
  const model = new WorkbookModel(doc, { now: () => new Date(2026, 10, 27, 15, 30, 0) });
  const get = (a1: string, sheetId = 's1'): Scalar => {
    const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
    return model.getValue(sheetId, Number(m[2]) - 1, colIndex(m[1]!));
  };
  return { model, get };
}

function evalFormula(formula: string, cells: Record<string, string> = {}): Scalar {
  const { get } = sheet({ ...cells, ZZ1: formula });
  return get('ZZ1');
}

function err(v: Scalar): string | undefined {
  return v instanceof FormulaError ? v.code : undefined;
}

describe('addresses', () => {
  it('converts columns', () => {
    expect(colName(0)).toBe('A');
    expect(colName(25)).toBe('Z');
    expect(colName(26)).toBe('AA');
    expect(colName(16383)).toBe('XFD');
    expect(colIndex('XFD')).toBe(16383);
    expect(colIndex('aa')).toBe(26);
  });
});

describe('parser', () => {
  it('respects Excel precedence', () => {
    expect(evalFormula('=-2^2')).toBe(4);
    expect(evalFormula('=2^3^2')).toBe(64);
    expect(evalFormula('=1+2*3')).toBe(7);
    expect(evalFormula('=(1+2)*3')).toBe(9);
    expect(evalFormula('=50%*10')).toBe(5);
    expect(evalFormula('="a"&1+2')).toBe('a3');
    expect(evalFormula('=1+2=3')).toBe(true);
  });

  it('prints canonical formulas', () => {
    expect(printFormula(parseFormula('=sum( a1:B3 ; 2 )'))).toBe('=SUM(A1:B3,2)');
    expect(printFormula(parseFormula("='Umsatz 2026'!$A$1+Tabelle2!B:B"))).toBe("='Umsatz 2026'!$A$1+Tabelle2!B:B");
    expect(printFormula(parseFormula('=IF(A1,,"x")'))).toBe('=IF(A1,,"x")');
    expect(printFormula(parseFormula('={1,2;3,4}'))).toBe('={1,2;3,4}');
    expect(printFormula(parseFormula('=SUM(1:3)'))).toBe('=SUM(1:3)');
  });

  it('accepts German function names and decimal commas', () => {
    expect(canonicalizeFormula('=SUMME(A1:A3;2,5)', 'de').formula).toBe('=SUM(A1:A3,2.5)');
    expect(canonicalizeFormula('=wenn(A1>0;"ja";"nein")', 'de').formula).toBe('=IF(A1>0,"ja","nein")');
    expect(canonicalizeFormula('=A1*1,5', 'de').formula).toBe('=A1*1.5');
    expect(canonicalizeFormula('=SVERWEIS(A1;B:C;2;FALSCH)', 'de').formula).toBe('=VLOOKUP(A1,B:C,2,FALSE)');
    expect(canonicalizeFormula('=ROUND(2.5,0)', 'en').formula).toBe('=ROUND(2.5,0)');
    // German notation wins like in German Excel; English notation still works where unambiguous
    expect(canonicalizeFormula('=SUMME(0,5)', 'de').formula).toBe('=SUM(0.5)');
    expect(canonicalizeFormula('=ROUND(A1,2)', 'de').formula).toBe('=ROUND(A1,2)');
    expect(canonicalizeFormula('=IF(A1>0,"a","b")', 'de').formula).toBe('=IF(A1>0,"a","b")');
    expect(canonicalizeFormula('=SUM(A1:A3,2.5)', 'de').formula).toBe('=SUM(A1:A3,2.5)');
  });

  it('localizes canonical formulas for German display (round trip)', () => {
    expect(localizeFormula('=SUM(D2:D3)', 'de')).toBe('=SUMME(D2:D3)');
    expect(localizeFormula('=IF(A1>0.5,TRUE,"x;y")', 'de')).toBe('=WENN(A1>0,5;WAHR;"x;y")');
    expect(localizeFormula('=SUM(D2:D3)', 'en')).toBe('=SUM(D2:D3)');
    expect(localizeFormula('={1.5,2;3,4}', 'de')).toBe('={1,5, 2;3, 4}');
    const samples = [
      '=SUM(A1:A3,2.5)',
      '=IF(AND(A1>=1,B1<>"a,b;c"),-1.25E+21,FALSE)',
      "='Mein Blatt'!A1*2%+Tabelle2!$B$3",
      '=VLOOKUP(A1,B:C,2,FALSE)&TEXT(TODAY(),"dd.mm.yyyy")',
      '={1.5,2;3,4}',
      '=SUM({1,2,3})/COUNTIF(A:A,">0,5")',
      '=IF(A1,,2)',
      '=-(1.5+0.25)^2',
      '=ROUND(1/3,2)',
      '=SUMIFS(C1:C9,A1:A9,"x",B1:B9,">=10")',
    ];
    for (const f of samples) expect(canonicalizeFormula(localizeFormula(f, 'de'), 'de').formula).toBe(f);
    for (const fn of listFunctions()) {
      const f = `=${fn.name}(1.5,A1)`;
      expect(canonicalizeFormula(localizeFormula(f, 'de'), 'de').formula, fn.name).toBe(f);
    }
  });

  it('reports syntax errors', () => {
    expect(canonicalizeFormula('=SUM(A1', 'de').error).toBeDefined();
    expect(err(evalFormula('=1+'))).toBe('#ERROR!');
    expect(err(evalFormula('=FOO(1)'))).toBe('#NAME?');
  });
});

describe('arithmetic and errors', () => {
  it('handles empty cells and coercion', () => {
    expect(evalFormula('=A1+1')).toBe(1);
    expect(evalFormula('=A1', { A1: '' })).toBe(0);
    expect(evalFormula('="3"+1')).toBe(4);
    expect(err(evalFormula('="abc"+1'))).toBe('#VALUE!');
    expect(err(evalFormula('=1/0'))).toBe('#DIV/0!');
    expect(evalFormula('=0.1+0.2=0.3')).toBe(true);
    expect(evalFormula('=TRUE+1')).toBe(2);
  });

  it('compares like Excel', () => {
    expect(evalFormula('="a"="A"')).toBe(true);
    expect(evalFormula('="1"=1')).toBe(false);
    expect(evalFormula('="Z"<1')).toBe(false);
    expect(evalFormula('=A1=""')).toBe(true);
    expect(evalFormula('=A1=0')).toBe(true);
  });

  it('propagates errors', () => {
    expect(err(evalFormula('=A1+1', { A1: '=1/0' }))).toBe('#DIV/0!');
    expect(evalFormula('=IFERROR(1/0,"x")')).toBe('x');
    expect(evalFormula('=ISERROR(A1)', { A1: '#N/A' })).toBe(true);
    expect(evalFormula('=IFNA(NA(),5)')).toBe(5);
  });
});

describe('functions', () => {
  const data = {
    A1: 'Name',
    B1: 'Betrag',
    C1: 'Kategorie',
    A2: 'Alpha',
    B2: '10',
    C2: 'Software',
    A3: 'Beta',
    B3: '20',
    C3: 'Hardware',
    A4: 'Gamma',
    B4: '30',
    C4: 'Software',
    A5: 'Delta',
    B5: "'40",
    C5: 'Software',
  };

  it('aggregates', () => {
    expect(evalFormula('=SUM(B2:B5)', data)).toBe(60); // text '40 ignored
    expect(evalFormula('=SUM(B:B)', data)).toBe(60);
    expect(evalFormula('=AVERAGE(B2:B4)', data)).toBe(20);
    expect(evalFormula('=COUNT(B1:B5)', data)).toBe(3);
    expect(evalFormula('=COUNTA(A1:A10)', data)).toBe(5);
    expect(evalFormula('=COUNTBLANK(A1:A10)', data)).toBe(5);
    expect(evalFormula('=MAX(B2:B5)', data)).toBe(30);
    expect(evalFormula('=MIN(B2:B5,5)', data)).toBe(5);
    expect(evalFormula('=MEDIAN(1,2,3,4)')).toBe(2.5);
    expect(evalFormula('=PRODUCT(2,3,4)')).toBe(24);
    expect(evalFormula('=SUMPRODUCT(B2:B4,B2:B4)', data)).toBe(1400);
    expect(evalFormula('=ROUND(STDEV.S(2,4,4,4,5,5,7,9),6)')).toBe(2.13809);
    expect(evalFormula('=LARGE(B2:B4,1)', data)).toBe(30);
    expect(evalFormula('=RANK(20,B2:B4)', data)).toBe(2);
  });

  it('conditional aggregates', () => {
    expect(evalFormula('=COUNTIF(C2:C5,"Software")', data)).toBe(3);
    expect(evalFormula('=COUNTIF(C2:C5,"soft*")', data)).toBe(3);
    expect(evalFormula('=COUNTIF(B2:B5,">15")', data)).toBe(2);
    expect(evalFormula('=SUMIF(C2:C5,"Software",B2:B5)', data)).toBe(40);
    expect(evalFormula('=SUMIFS(B2:B5,C2:C5,"Software",B2:B5,">=20")', data)).toBe(30);
    expect(evalFormula('=AVERAGEIF(C2:C5,"<>Hardware",B2:B5)', data)).toBe(20);
    expect(evalFormula('=COUNTIFS(C2:C5,"Software",A2:A5,"?amma")', data)).toBe(1);
    expect(evalFormula('=MAXIFS(B2:B5,C2:C5,"Software")', data)).toBe(30);
  });

  it('lookups', () => {
    expect(evalFormula('=VLOOKUP("Beta",A2:C5,2,FALSE)', data)).toBe(20);
    expect(evalFormula('=VLOOKUP("beta",A2:C5,3,0)', data)).toBe('Hardware');
    expect(err(evalFormula('=VLOOKUP("Zeta",A2:C5,2,FALSE)', data))).toBe('#N/A');
    expect(evalFormula('=VLOOKUP(25,{0,"a";10,"b";20,"c";30,"d"},2)')).toBe('c');
    expect(evalFormula('=INDEX(A2:C5,MATCH("Gamma",A2:A5,0),2)', data)).toBe(30);
    expect(evalFormula('=MATCH(25,{10,20,30})')).toBe(2);
    expect(evalFormula('=XLOOKUP("Delta",A2:A5,C2:C5)', data)).toBe('Software');
    expect(evalFormula('=XLOOKUP("X",A2:A5,C2:C5,"keins")', data)).toBe('keins');
    expect(evalFormula('=XLOOKUP(25,B2:B4,A2:A4,,1)', data)).toBe('Gamma');
    expect(evalFormula('=HLOOKUP("Betrag",A1:C5,3,FALSE)', data)).toBe(20);
    expect(evalFormula('=CHOOSE(2,"a","b","c")')).toBe('b');
    expect(evalFormula('=ROW(B7)+COLUMN(C1)')).toBe(10);
    expect(evalFormula('=ROWS(A1:C5)*COLUMNS(A1:C5)')).toBe(15);
    expect(evalFormula('=ADDRESS(2,3)')).toBe('$C$2');
  });

  it('logic', () => {
    expect(evalFormula('=IF(A1>5,"groß","klein")', { A1: '7' })).toBe('groß');
    expect(evalFormula('=IF(FALSE,1)')).toBe(false);
    expect(evalFormula('=IFS(A1<0,"neg",A1=0,"null",TRUE,"pos")', { A1: '3' })).toBe('pos');
    expect(evalFormula('=AND(TRUE,1,A1)', { A1: '1' })).toBe(true);
    expect(evalFormula('=OR(FALSE,0)')).toBe(false);
    expect(evalFormula('=XOR(TRUE,TRUE,TRUE)')).toBe(true);
    expect(evalFormula('=SWITCH(2,1,"eins",2,"zwei","andere")')).toBe('zwei');
    expect(evalFormula('=SUM(IF(B2:B4>15,B2:B4,0))', data)).toBe(50);
  });

  it('math', () => {
    expect(evalFormula('=ROUND(2.675,2)')).toBe(2.68);
    expect(evalFormula('=ROUND(-1.5,0)')).toBe(-2);
    expect(evalFormula('=ROUND(1234.5,-2)')).toBe(1200);
    expect(evalFormula('=ROUNDUP(1.21,1)')).toBe(1.3);
    expect(evalFormula('=ROUNDDOWN(-1.29,1)')).toBe(-1.2);
    expect(evalFormula('=MOD(-3,2)')).toBe(1);
    expect(evalFormula('=MOD(3,-2)')).toBe(-1);
    expect(evalFormula('=INT(-1.5)')).toBe(-2);
    expect(evalFormula('=TRUNC(-1.59,1)')).toBe(-1.5);
    expect(evalFormula('=CEILING(2.1,0.5)')).toBe(2.5);
    expect(evalFormula('=FLOOR(2.9,1)')).toBe(2);
    expect(evalFormula('=MROUND(10,3)')).toBe(9);
    expect(err(evalFormula('=SQRT(-1)'))).toBe('#NUM!');
    expect(evalFormula('=POWER(2,10)')).toBe(1024);
    expect(evalFormula('=GCD(12,18)')).toBe(6);
    expect(evalFormula('=LCM(4,6)')).toBe(12);
    expect(evalFormula('=FACT(5)')).toBe(120);
    expect(evalFormula('=SUBTOTAL(9,B2:B4)', data)).toBe(60);
    expect(evalFormula('=ABS(-3)+SIGN(-2)')).toBe(2);
  });

  it('text', () => {
    expect(evalFormula('=CONCAT("a",B2:B3,"z")', data)).toBe('a1020z');
    expect(evalFormula('=TEXTJOIN(", ",TRUE,A2:A4,"")', data)).toBe('Alpha, Beta, Gamma');
    expect(evalFormula('=LEFT("Lizenz",3)&RIGHT("Lizenz",2)&MID("Lizenz",2,3)')).toBe('Liznzize');
    expect(evalFormula('=LEN("Größe")')).toBe(5);
    expect(evalFormula('=UPPER("abc")&LOWER("DEF")&PROPER("hallo welt")')).toBe('ABCdefHallo Welt');
    expect(evalFormula('=TRIM("  a   b  ")')).toBe('a b');
    expect(evalFormula('=SUBSTITUTE("a-b-c","-","+")')).toBe('a+b+c');
    expect(evalFormula('=SUBSTITUTE("a-b-c","-","+",2)')).toBe('a-b+c');
    expect(evalFormula('=REPLACE("abcdef",2,3,"X")')).toBe('aXef');
    expect(evalFormula('=FIND("b","abcb")')).toBe(2);
    expect(evalFormula('=SEARCH("C*","abcd")')).toBe(3);
    expect(err(evalFormula('=FIND("x","abc")'))).toBe('#VALUE!');
    expect(evalFormula('=REPT("ab",3)')).toBe('ababab');
    expect(evalFormula('=EXACT("a","A")')).toBe(false);
    expect(evalFormula('=VALUE("1.234,5")')).toBe(1234.5);
    expect(evalFormula('=TEXTBEFORE("max@example.com","@")')).toBe('max');
    expect(evalFormula('=TEXTAFTER("a-b-c","-",-1)')).toBe('c');
    expect(evalFormula('=TEXT(1234.5,"#,##0.00")')).toBe('1.234,50');
    expect(evalFormula('=TEXT(0.256,"0.0%")')).toBe('25,6%');
    expect(evalFormula('=TEXT(DATE(2026,3,5),"dd.mm.yyyy")')).toBe('05.03.2026');
    expect(evalFormula('=TEXT(DATE(2026,3,5),"dddd, d. mmmm yyyy")')).toBe('Donnerstag, 5. März 2026');
    expect(evalFormula('="Summe: "&1.5')).toBe('Summe: 1,5');
    expect(evalFormula('="1,5"+1')).toBe(2.5);
  });

  it('dates', () => {
    expect(evalFormula('=DATE(2026,1,1)')).toBe(46023);
    expect(evalFormula('=DATE(2026,13,1)')).toBe(evalFormula('=DATE(2027,1,1)'));
    expect(evalFormula('=YEAR(46023)&"-"&MONTH(46023)&"-"&DAY(46023)')).toBe('2026-1-1');
    expect(evalFormula('=EDATE(DATE(2026,1,31),1)')).toBe(evalFormula('=DATE(2026,2,28)'));
    expect(evalFormula('=EOMONTH(DATE(2024,1,15),1)')).toBe(evalFormula('=DATE(2024,2,29)'));
    expect(evalFormula('=DATEDIF(DATE(2020,5,15),DATE(2026,3,1),"Y")')).toBe(5);
    expect(evalFormula('=DATEDIF(DATE(2020,5,15),DATE(2026,3,1),"YM")')).toBe(9);
    expect(evalFormula('=NETWORKDAYS(DATE(2026,11,23),DATE(2026,11,29))')).toBe(5);
    expect(evalFormula('=WORKDAY(DATE(2026,11,27),1)')).toBe(evalFormula('=DATE(2026,11,30)'));
    expect(evalFormula('=WEEKDAY(DATE(2026,11,27))')).toBe(6);
    expect(evalFormula('=WEEKDAY(DATE(2026,11,27),2)')).toBe(5);
    expect(evalFormula('=ISOWEEKNUM(DATE(2026,1,1))')).toBe(1);
    expect(evalFormula('=ISOWEEKNUM(DATE(2027,1,1))')).toBe(53);
    expect(evalFormula('=TODAY()')).toBe(evalFormula('=DATE(2026,11,27)'));
    expect(evalFormula('=HOUR(NOW())')).toBe(15);
    expect(evalFormula('=DAYS("2026-12-24","2026-11-27")')).toBe(27);
    expect(evalFormula('=DATEVALUE("24.12.2026")')).toBe(evalFormula('=DATE(2026,12,24)'));
    expect(evalFormula('=TIME(12,30,0)')).toBe(0.5208333333333334);
    expect(evalFormula('=YEARFRAC(DATE(2026,1,1),DATE(2026,7,1),3)')).toBeCloseTo(181 / 365, 10);
  });

  it('finance', () => {
    expect(evalFormula('=ROUND(PMT(0.05/12,36,-10000),2)')).toBe(299.71);
    expect(evalFormula('=ROUND(FV(0.04,10,-100),2)')).toBe(1200.61);
    expect(evalFormula('=ROUND(PV(0.05,10,-1000),2)')).toBe(7721.73);
    expect(evalFormula('=ROUND(NPV(0.1,-1000,500,600),2)')).toBe(-45.08);
    expect(evalFormula('=ROUND(IRR({-1000,400,400,400}),4)')).toBe(0.0970);
  });
});

describe('engine', () => {
  it('recalculates dependents incrementally', () => {
    const { model, get } = sheet({ A1: '1', A2: '=A1*2', A3: '=SUM(A1:A2)', B1: '=A3&"!"' });
    expect(get('A3')).toBe(3);
    model.apply({ t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: '5' }] });
    expect(get('A2')).toBe(10);
    expect(get('A3')).toBe(15);
    expect(get('B1')).toBe('15!');
  });

  it('handles long dependency chains without stack overflow', () => {
    const cells: Record<string, string> = { A1: '1' };
    for (let i = 2; i <= 6000; i++) cells[`A${i}`] = `=A${i - 1}+1`;
    const { model, get } = sheet(cells);
    expect(get('A6000')).toBe(6000);
    model.apply({ t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: '10' }] });
    expect(get('A6000')).toBe(6009);
  });

  it('detects circular references', () => {
    const { model, get } = sheet({ A1: '=B1+1', B1: '=A1+1', C1: '=A1*2', D1: '=D1' });
    expect(err(get('A1'))).toBe('#CIRC!');
    expect(err(get('B1'))).toBe('#CIRC!');
    expect(err(get('C1'))).toBe('#CIRC!');
    expect(err(get('D1'))).toBe('#CIRC!');
    model.apply({ t: 'set', sheet: 's1', cells: [{ r: 0, c: 1, v: '1' }] });
    expect(get('A1')).toBe(2);
    expect(get('C1')).toBe(4);
  });

  it('resolves cross-sheet references and reacts to renames', () => {
    const { model, get } = sheet({ A1: "=Daten!A1*2", A2: "=SUM('Daten'!A1:A3)" }, { Daten: { A1: '4', A2: '5', A3: '6' } });
    expect(get('A1')).toBe(8);
    expect(get('A2')).toBe(15);
    model.apply({ t: 'renameSheet', sheet: 'x0', name: 'Rohdaten 2026' });
    expect(model.getCell('s1', 0, 0)?.v).toBe("='Rohdaten 2026'!A1*2");
    expect(get('A1')).toBe(8);
    model.apply({ t: 'set', sheet: 'x0', cells: [{ r: 0, c: 0, v: '10' }] });
    expect(get('A1')).toBe(20);
    expect(get('A2')).toBe(21);
    model.apply({ t: 'removeSheet', sheet: 'x0' });
    expect(model.getCell('s1', 0, 0)?.v).toBe('=#REF!*2');
    expect(err(get('A1'))).toBe('#REF!');
  });

  it('updates full column references when data is added', () => {
    const { model, get } = sheet({ B1: '=SUM(A:A)', A1: '1' });
    expect(get('B1')).toBe(1);
    model.apply({ t: 'set', sheet: 's1', cells: [{ r: 499, c: 0, v: '41' }] });
    expect(get('B1')).toBe(42);
  });

  it('recomputes formulas that depend on other formulas inside ranges', () => {
    const { model, get } = sheet({ A1: '1', A2: '=A1+1', A3: '=A2+1', B1: '=SUM(A1:A3)' });
    expect(get('B1')).toBe(6);
    model.apply({ t: 'set', sheet: 's1', cells: [{ r: 0, c: 0, v: '2' }] });
    expect(get('B1')).toBe(9);
  });
});
