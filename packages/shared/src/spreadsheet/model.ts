import { cellKey } from './address';
import { applyOp, findSheet, type ApplyResult, type CellData, type Op, type SheetData, type WorkbookData } from './document';
import { CalcEngine, type EngineOptions } from './engine';
import { formatValue, type FormatResult, type Locale } from './format';
import type { Scalar } from './values';

export interface ModelChange {
  /** null when the whole document was replaced */
  op: Op | null;
  result: ApplyResult | null;
  /** true if the change came from a remote collaborator / the server */
  remote: boolean;
}

export interface CellView extends FormatResult {
  value: Scalar;
  raw?: string;
  data?: CellData;
}

/** Document + calculation engine. Shared by server and browser. */
export class WorkbookModel {
  doc: WorkbookData;
  readonly engine: CalcEngine;
  private listeners = new Set<(c: ModelChange) => void>();

  constructor(doc: WorkbookData, options: EngineOptions = {}) {
    this.doc = doc;
    this.engine = new CalcEngine(doc, options);
  }

  get locale(): Locale {
    return this.engine.locale;
  }

  /** Applies an op to document and engine. Throws OpError on invalid ops. */
  apply(op: Op, remote = false): ApplyResult {
    const result = applyOp(this.doc, op);
    if (result.structural) this.engine.rebuild();
    else if (result.changed.size) this.engine.update(result.changed);
    for (const l of this.listeners) l({ op, result, remote });
    return result;
  }

  /** Replaces the whole document (e.g. after a resync). */
  reset(doc: WorkbookData): void {
    this.doc = doc;
    this.engine.setDocument(doc);
    for (const l of this.listeners) l({ op: null, result: null, remote: true });
  }

  subscribe(listener: (c: ModelChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  sheet(id: string): SheetData | undefined {
    return findSheet(this.doc, id);
  }

  getCell(sheetId: string, row: number, col: number): CellData | undefined {
    return this.sheet(sheetId)?.cells[cellKey(row, col)];
  }

  getValue(sheetId: string, row: number, col: number): Scalar {
    return this.engine.getValue(sheetId, row, col);
  }

  /** Value, formatted text and alignment for rendering. */
  view(sheetId: string, row: number, col: number): CellView {
    const data = this.getCell(sheetId, row, col);
    if (!data || data.v === undefined) return { value: null, text: '', align: 'left', data };
    const value = this.engine.getValue(sheetId, row, col);
    const f = formatValue(value, data.s?.nf, this.engine.locale);
    return { ...f, value, raw: data.v, data };
  }
}
