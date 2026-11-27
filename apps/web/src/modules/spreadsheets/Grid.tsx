import { Spreadsheet as S } from '@lewnet/shared';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import type { Peer } from './collab';
import { selRect, single, type CellPos, type Selection } from './ops';

export const ROW_HEADER_W = 52;
export const COL_HEADER_H = 24;
const DEFAULT_W = S.DEFAULT_COL_WIDTH;
const DEFAULT_H = S.DEFAULT_ROW_HEIGHT;
const OVERSCAN = 4;
const FONT = '13px Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// ---------------------------------------------------------------- layout

export class GridLayout {
  readonly colOffsets: Float64Array;
  readonly rowOffsets: Float64Array;
  constructor(readonly sheet: S.SheetData) {
    this.colOffsets = new Float64Array(sheet.cols + 1);
    for (let c = 0; c < sheet.cols; c++) this.colOffsets[c + 1] = this.colOffsets[c]! + (sheet.colWidths?.[String(c)] ?? DEFAULT_W);
    this.rowOffsets = new Float64Array(sheet.rows + 1);
    for (let r = 0; r < sheet.rows; r++) this.rowOffsets[r + 1] = this.rowOffsets[r]! + (sheet.rowHeights?.[String(r)] ?? DEFAULT_H);
  }
  x(c: number): number {
    return this.colOffsets[Math.min(c, this.sheet.cols)]!;
  }
  y(r: number): number {
    return this.rowOffsets[Math.min(r, this.sheet.rows)]!;
  }
  w(c: number): number {
    return this.x(c + 1) - this.x(c);
  }
  h(r: number): number {
    return this.y(r + 1) - this.y(r);
  }
  get totalW(): number {
    return this.colOffsets[this.sheet.cols]!;
  }
  get totalH(): number {
    return this.rowOffsets[this.sheet.rows]!;
  }
  private find(arr: Float64Array, v: number, n: number): number {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (arr[mid]! <= v) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, Math.min(n - 1, lo));
  }
  colAt(x: number): number {
    return this.find(this.colOffsets, x, this.sheet.cols);
  }
  rowAt(y: number): number {
    return this.find(this.rowOffsets, y, this.sheet.rows);
  }
}

let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(text: string, font = FONT): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function styleFor(s: S.CellStyle | undefined, align: string, color?: string): CSSProperties {
  const st: CSSProperties = {};
  if (s?.b) st.fontWeight = 600;
  if (s?.i) st.fontStyle = 'italic';
  const deco = [s?.u && 'underline', s?.st && 'line-through'].filter(Boolean).join(' ');
  if (deco) st.textDecoration = deco;
  if (s?.fc ?? color) st.color = s?.fc ?? color;
  if (s?.bg) st.background = s.bg;
  if (s?.fs) st.fontSize = `${Math.round((s.fs * 4) / 3)}px`;
  const ha = s?.ha ?? align;
  st.justifyContent = ha === 'right' ? 'flex-end' : ha === 'center' ? 'center' : 'flex-start';
  st.textAlign = ha as CSSProperties['textAlign'];
  st.alignItems = s?.va === 'top' ? 'flex-start' : s?.va === 'middle' ? 'center' : 'flex-end';
  if (s?.wr) {
    st.whiteSpace = 'normal';
    st.wordBreak = 'break-word';
  }
  const shadows: string[] = [];
  if (s?.bd?.t) shadows.push(`inset 0 1px 0 ${s.bd.t}`);
  if (s?.bd?.l) shadows.push(`inset 1px 0 0 ${s.bd.l}`);
  if (shadows.length) st.boxShadow = shadows.join(',');
  if (s?.bd?.r) st.borderRightColor = s.bd.r;
  if (s?.bd?.b) st.borderBottomColor = s.bd.b;
  return st;
}

// ---------------------------------------------------------------- component

export interface EditState {
  r: number;
  c: number;
  text: string;
  /** 'replace' when started by typing (arrows commit), 'edit' for F2 / double click */
  mode: 'replace' | 'edit';
  source: 'cell' | 'bar';
}

export interface GridHandle {
  focus(): void;
  scrollToCell(r: number, c: number): void;
  editorInput(): HTMLTextAreaElement | null;
}

export interface GridProps {
  model: S.WorkbookModel;
  sheet: S.SheetData;
  version: number;
  sel: Selection;
  onSel: (s: Selection) => void;
  edit: EditState | null;
  onEdit: (e: EditState | null) => void;
  onCommit: (dir: 'down' | 'up' | 'right' | 'left' | 'none') => void;
  readOnly: boolean;
  peers: Peer[];
  highlights: Array<{ rect: S.Rect; color: string }>;
  copyRect: S.Rect | null;
  onKey: (e: React.KeyboardEvent<HTMLElement>) => boolean;
  onPaste: (text: string) => void;
  onCopy: (cut: boolean) => { text: string; html: string } | null;
  onFill: (src: S.Rect, target: S.Rect) => void;
  onResize: (kind: 'col' | 'row', index: number, size: number | null) => void;
  onAutoFit: (col: number) => void;
  onContextMenu: (x: number, y: number, kind: 'cell' | 'col' | 'row') => void;
  onAddRows: () => void;
  completion: ReactNode;
}

type Drag =
  | { kind: 'select'; anchor: CellPos }
  | { kind: 'cols'; anchor: number }
  | { kind: 'rows'; anchor: number }
  | { kind: 'fill'; src: S.Rect; target: S.Rect }
  | { kind: 'resize-col'; index: number; start: number; size: number }
  | { kind: 'resize-row'; index: number; start: number; size: number }
  | { kind: 'ref'; anchor: CellPos; start: number; end: number };

const REF_CONTEXT = /(^=|[=(,;+\-*/^&<>:%\s])\s*$/;

export const Grid = forwardRef<GridHandle, GridProps>(function Grid(props, ref) {
  const { model, sheet, sel, edit, readOnly } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sinkRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [resizePreview, setResizePreview] = useState<{ kind: 'col' | 'row'; index: number; size: number } | null>(null);
  const layout = useMemo(() => new GridLayout(sheet), [sheet, sheet.rows, sheet.cols, JSON.stringify(sheet.colWidths ?? {}), JSON.stringify(sheet.rowHeights ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps
  const frozenRows = Math.min(sheet.frozenRows ?? 0, sheet.rows);
  const frozenCols = Math.min(sheet.frozenCols ?? 0, sheet.cols);
  const frozenH = layout.y(frozenRows);
  const frozenW = layout.x(frozenCols);
  const rect = selRect(sel);
  const active = sel.anchor;

  useImperativeHandle(ref, () => ({
    focus: () => (edit ? editorRef.current : sinkRef.current)?.focus({ preventScroll: true }),
    scrollToCell,
    editorInput: () => editorRef.current,
  }));

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const scrollToCell = useCallback(
    (r: number, c: number) => {
      const el = scrollRef.current;
      if (!el) return;
      if (r >= frozenRows) {
        const top = layout.y(r);
        const bottom = top + layout.h(r);
        if (top - frozenH < el.scrollTop) el.scrollTop = top - frozenH;
        else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
      }
      if (c >= frozenCols) {
        const left = layout.x(c);
        const right = left + layout.w(c);
        if (left - frozenW < el.scrollLeft) el.scrollLeft = left - frozenW;
        else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
      }
    },
    [layout, frozenRows, frozenCols, frozenH, frozenW],
  );

  // keep focus on the sink while not editing
  useEffect(() => {
    if (!edit) sinkRef.current?.focus({ preventScroll: true });
  }, [edit, sheet.id]);

  useEffect(() => {
    if (edit?.source === 'cell') {
      const el = editorRef.current;
      if (el && document.activeElement !== el) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [edit?.source, edit?.r, edit?.c]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ coordinates

  const pointToCell = (clientX: number, clientY: number): CellPos & { vx: number; vy: number } => {
    const box = rootRef.current!.getBoundingClientRect();
    const vx = clientX - box.left - ROW_HEADER_W;
    const vy = clientY - box.top - COL_HEADER_H;
    const sx = vx < frozenW ? vx : vx + scroll.left;
    const sy = vy < frozenH ? vy : vy + scroll.top;
    return { r: layout.rowAt(Math.max(0, sy)), c: layout.colAt(Math.max(0, sx)), vx, vy };
  };

  /** Viewport position of a sheet rectangle (accounting for frozen panes). */
  const viewRect = (r1: number, c1: number, r2: number, c2: number) => {
    const x1 = layout.x(c1) - (c1 >= frozenCols ? scroll.left : 0);
    const y1 = layout.y(r1) - (r1 >= frozenRows ? scroll.top : 0);
    const x2 = layout.x(c2 + 1) - (c2 >= frozenCols ? scroll.left : 0);
    const y2 = layout.y(r2 + 1) - (r2 >= frozenRows ? scroll.top : 0);
    return { left: x1, top: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
  };

  // ------------------------------------------------------------ mouse

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: MouseEvent) => {
      if (drag.kind === 'resize-col' || drag.kind === 'resize-row') {
        const delta = drag.kind === 'resize-col' ? e.clientX - drag.start : e.clientY - drag.start;
        const min = drag.kind === 'resize-col' ? 24 : 14;
        setResizePreview({ kind: drag.kind === 'resize-col' ? 'col' : 'row', index: drag.index, size: Math.max(min, drag.size + delta) });
        return;
      }
      const pos = pointToCell(e.clientX, e.clientY);
      if (drag.kind === 'select') props.onSel({ anchor: drag.anchor, focus: { r: pos.r, c: pos.c } });
      else if (drag.kind === 'cols') props.onSel({ anchor: { r: 0, c: drag.anchor }, focus: { r: sheet.rows - 1, c: pos.c } });
      else if (drag.kind === 'rows') props.onSel({ anchor: { r: drag.anchor, c: 0 }, focus: { r: pos.r, c: sheet.cols - 1 } });
      else if (drag.kind === 'fill') {
        const src = drag.src;
        const dr = pos.r > src.r2 ? pos.r - src.r2 : pos.r < src.r1 ? pos.r - src.r1 : 0;
        const dc = pos.c > src.c2 ? pos.c - src.c2 : pos.c < src.c1 ? pos.c - src.c1 : 0;
        let target = src;
        if (Math.abs(dr) >= Math.abs(dc) && dr !== 0) target = { ...src, r1: Math.min(src.r1, pos.r), r2: Math.max(src.r2, pos.r) };
        else if (dc !== 0) target = { ...src, c1: Math.min(src.c1, pos.c), c2: Math.max(src.c2, pos.c) };
        setDrag({ ...drag, target });
      } else if (drag.kind === 'ref' && edit) {
        const r1 = Math.min(drag.anchor.r, pos.r);
        const r2 = Math.max(drag.anchor.r, pos.r);
        const c1 = Math.min(drag.anchor.c, pos.c);
        const c2 = Math.max(drag.anchor.c, pos.c);
        const refText = S.rectToA1({ r1, c1, r2, c2 });
        const text = edit.text.slice(0, drag.start) + refText + edit.text.slice(drag.end);
        props.onEdit({ ...edit, text });
        setDrag({ ...drag, end: drag.start + refText.length });
      }
      // auto scroll near edges
      const el = scrollRef.current!;
      const box = el.getBoundingClientRect();
      if (e.clientY > box.bottom - 10) el.scrollTop += 20;
      else if (e.clientY < box.top + 10 && el.scrollTop > 0) el.scrollTop -= 20;
      if (e.clientX > box.right - 10) el.scrollLeft += 20;
      else if (e.clientX < box.left + 10 && el.scrollLeft > 0) el.scrollLeft -= 20;
    };
    const onUp = () => {
      if (drag.kind === 'fill' && (drag.target.r1 !== drag.src.r1 || drag.target.r2 !== drag.src.r2 || drag.target.c1 !== drag.src.c1 || drag.target.c2 !== drag.src.c2)) {
        props.onFill(drag.src, drag.target);
        props.onSel({ anchor: { r: drag.target.r1, c: drag.target.c1 }, focus: { r: drag.target.r2, c: drag.target.c2 } });
      }
      if ((drag.kind === 'resize-col' || drag.kind === 'resize-row') && resizePreview) {
        props.onResize(resizePreview.kind, resizePreview.index, Math.round(resizePreview.size));
      }
      if (drag.kind === 'ref') editorRef.current?.focus();
      setResizePreview(null);
      setDrag(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  });

  const onCellMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) e.preventDefault(); // keep keyboard focus in the grid for context menu actions
    if (e.button !== 0) return;
    // clicks on the scroll container's own scrollbars must keep their default behaviour
    const sc = scrollRef.current;
    if (sc && e.currentTarget === sc) {
      const b = sc.getBoundingClientRect();
      if (e.clientX - b.left >= sc.clientWidth || e.clientY - b.top >= sc.clientHeight) return;
    }
    const pos = pointToCell(e.clientX, e.clientY);
    if (pos.vx < 0 || pos.vy < 0) return;
    // formula point mode: clicking a cell inserts a reference
    if (edit && edit.text.startsWith('=')) {
      const input = editorRef.current ?? (document.activeElement as HTMLTextAreaElement | null);
      const caret = input?.selectionStart ?? edit.text.length;
      const before = edit.text.slice(0, caret);
      if (REF_CONTEXT.test(before)) {
        e.preventDefault();
        const refText = S.a1(pos.r, pos.c);
        props.onEdit({ ...edit, text: before + refText + edit.text.slice(caret) });
        setDrag({ kind: 'ref', anchor: pos, start: caret, end: caret + refText.length });
        return;
      }
    }
    if (edit) props.onCommit('none');
    e.preventDefault();
    if (e.shiftKey) props.onSel({ anchor: sel.anchor, focus: { r: pos.r, c: pos.c } });
    else {
      props.onSel(single(pos.r, pos.c));
      setDrag({ kind: 'select', anchor: { r: pos.r, c: pos.c } });
    }
    sinkRef.current?.focus({ preventScroll: true });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (readOnly) return;
    const pos = pointToCell(e.clientX, e.clientY);
    const cell = model.getCell(sheet.id, pos.r, pos.c);
    props.onEdit({ r: pos.r, c: pos.c, text: S.rawToEditText(cell?.v, model.locale, cell?.s?.nf), mode: 'edit', source: 'cell' });
  };

  const onColHeaderDown = (e: React.MouseEvent) => {
    if (e.button === 2) e.preventDefault();
    if (e.button !== 0) return;
    const box = rootRef.current!.getBoundingClientRect();
    const vx = e.clientX - box.left - ROW_HEADER_W;
    const sx = vx < frozenW ? vx : vx + scroll.left;
    const c = layout.colAt(sx);
    const right = layout.x(c + 1);
    const left = layout.x(c);
    if (!readOnly && (Math.abs(sx - right) <= 4 || (Math.abs(sx - left) <= 4 && c > 0))) {
      const idx = Math.abs(sx - right) <= 4 ? c : c - 1;
      e.preventDefault();
      setDrag({ kind: 'resize-col', index: idx, start: e.clientX, size: layout.w(idx) });
      setResizePreview({ kind: 'col', index: idx, size: layout.w(idx) });
      return;
    }
    if (edit) props.onCommit('none');
    e.preventDefault();
    if (e.shiftKey) props.onSel({ anchor: { r: 0, c: sel.anchor.c }, focus: { r: sheet.rows - 1, c } });
    else {
      props.onSel({ anchor: { r: 0, c }, focus: { r: sheet.rows - 1, c } });
      setDrag({ kind: 'cols', anchor: c });
    }
    sinkRef.current?.focus({ preventScroll: true });
  };

  const onColHeaderDouble = (e: React.MouseEvent) => {
    const box = rootRef.current!.getBoundingClientRect();
    const vx = e.clientX - box.left - ROW_HEADER_W;
    const sx = vx < frozenW ? vx : vx + scroll.left;
    const c = layout.colAt(sx);
    if (Math.abs(sx - layout.x(c + 1)) <= 4) props.onAutoFit(c);
    else if (Math.abs(sx - layout.x(c)) <= 4 && c > 0) props.onAutoFit(c - 1);
  };

  const onRowHeaderDown = (e: React.MouseEvent) => {
    if (e.button === 2) e.preventDefault();
    if (e.button !== 0) return;
    const box = rootRef.current!.getBoundingClientRect();
    const vy = e.clientY - box.top - COL_HEADER_H;
    const sy = vy < frozenH ? vy : vy + scroll.top;
    const r = layout.rowAt(sy);
    const bottom = layout.y(r + 1);
    if (!readOnly && Math.abs(sy - bottom) <= 3) {
      e.preventDefault();
      setDrag({ kind: 'resize-row', index: r, start: e.clientY, size: layout.h(r) });
      setResizePreview({ kind: 'row', index: r, size: layout.h(r) });
      return;
    }
    if (edit) props.onCommit('none');
    e.preventDefault();
    if (e.shiftKey) props.onSel({ anchor: { r: sel.anchor.r, c: 0 }, focus: { r, c: sheet.cols - 1 } });
    else {
      props.onSel({ anchor: { r, c: 0 }, focus: { r, c: sheet.cols - 1 } });
      setDrag({ kind: 'rows', anchor: r });
    }
    sinkRef.current?.focus({ preventScroll: true });
  };

  const onContext = (e: React.MouseEvent, kind: 'cell' | 'col' | 'row') => {
    e.preventDefault();
    if (edit) props.onCommit('none');
    const pos = pointToCell(e.clientX, e.clientY);
    if (kind === 'cell') {
      if (!S.rectContains(rect, pos.r, pos.c)) props.onSel(single(pos.r, pos.c));
    } else if (kind === 'col') {
      // like Excel: right-clicking a column header outside a full-column selection selects that column
      const fullCols = rect.r1 === 0 && rect.r2 === sheet.rows - 1;
      if (!fullCols || pos.c < rect.c1 || pos.c > rect.c2) props.onSel({ anchor: { r: 0, c: pos.c }, focus: { r: sheet.rows - 1, c: pos.c } });
    } else {
      const fullRows = rect.c1 === 0 && rect.c2 === sheet.cols - 1;
      if (!fullRows || pos.r < rect.r1 || pos.r > rect.r2) props.onSel({ anchor: { r: pos.r, c: 0 }, focus: { r: pos.r, c: sheet.cols - 1 } });
    }
    props.onContextMenu(e.clientX, e.clientY, kind);
  };

  // ------------------------------------------------------------ visible range

  const visible = (fromPx: number, toPx: number, kind: 'row' | 'col', min: number) => {
    const at = kind === 'row' ? (v: number) => layout.rowAt(v) : (v: number) => layout.colAt(v);
    const max = kind === 'row' ? sheet.rows - 1 : sheet.cols - 1;
    const a = Math.max(min, at(fromPx) - OVERSCAN);
    const b = Math.min(max, at(toPx) + OVERSCAN);
    const out: number[] = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  };
  const mainRows = visible(scroll.top + frozenH, scroll.top + size.h, 'row', frozenRows);
  const mainCols = visible(scroll.left + frozenW, scroll.left + size.w, 'col', frozenCols);
  const fRows = Array.from({ length: frozenRows }, (_, i) => i);
  const fCols = Array.from({ length: frozenCols }, (_, i) => i);

  // ------------------------------------------------------------ cell rendering

  const renderCells = (rows: number[], cols: number[], offX: number, offY: number) => {
    const out: ReactNode[] = [];
    const lastCol = cols[cols.length - 1] ?? 0;
    for (const r of rows) {
      const top = layout.y(r) - offY;
      const h = layout.h(r);
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i]!;
        const data = sheet.cells[S.cellKey(r, c)];
        const left = layout.x(c) - offX;
        let w = layout.w(c);
        if (!data) {
          out.push(<div key={`${r}:${c}`} className="grid-cell" style={{ left, top, width: w, height: h }} />);
          continue;
        }
        const view = model.view(sheet.id, r, c);
        const isError = view.value instanceof S.FormulaError;
        let z: number | undefined;
        // text overflow into empty neighbours (like Excel)
        if (view.text && view.align === 'left' && !data.s?.ha && !data.s?.wr && typeof view.value === 'string') {
          const need = measureText(view.text) + 8;
          let cc = c + 1;
          while (w < need && cc <= lastCol + OVERSCAN && cc < sheet.cols && !sheet.cells[S.cellKey(r, cc)]?.v && !(cc === frozenCols && c < frozenCols)) {
            w += layout.w(cc);
            cc++;
          }
          if (cc > c + 1) z = 1;
        }
        const title = isError ? (model.engine.getErrorMessage(sheet.id, r, c) ?? (view.value as S.FormulaError).code) : undefined;
        out.push(
          <div
            key={`${r}:${c}`}
            className={cn('grid-cell flex', isError && 'text-red-600 dark:text-red-400')}
            style={{ left, top, width: w, height: h, zIndex: z, background: data.s?.bg ?? (z ? 'var(--grid-surface)' : undefined), ...styleFor(data.s, view.align, view.color) }}
            title={title}
          >
            <span className="min-w-0 overflow-hidden text-ellipsis">{view.text}</span>
          </div>,
        );
      }
    }
    return out;
  };

  const overlays = (offX: number, offY: number, clipRows: [number, number], clipCols: [number, number]) => {
    const items: ReactNode[] = [];
    const clip = (r: S.Rect) => {
      const r1 = Math.max(r.r1, clipRows[0]);
      const r2 = Math.min(r.r2, clipRows[1]);
      const c1 = Math.max(r.c1, clipCols[0]);
      const c2 = Math.min(r.c2, clipCols[1]);
      if (r1 > r2 || c1 > c2) return null;
      return { left: layout.x(c1) - offX, top: layout.y(r1) - offY, width: layout.x(c2 + 1) - layout.x(c1), height: layout.y(r2 + 1) - layout.y(r1) };
    };
    for (const p of props.peers) {
      if (!p.sel || p.sheet !== sheet.id) continue;
      const box = clip(p.sel);
      if (!box) continue;
      items.push(
        <div key={`peer-${p.clientId}`} className="pointer-events-none absolute z-[3]" style={{ ...box, border: `2px solid ${p.color}` }}>
          {p.sel.r1 >= clipRows[0] && p.sel.c1 >= clipCols[0] && (
            <span className="absolute -top-4 left-[-2px] rounded-t px-1 text-[10px] leading-4 whitespace-nowrap text-white" style={{ background: p.color }}>
              {p.name}
            </span>
          )}
        </div>,
      );
    }
    props.highlights.forEach((hl, i) => {
      const box = clip(hl.rect);
      if (box) items.push(<div key={`hl-${i}`} className="pointer-events-none absolute z-[3]" style={{ ...box, border: `2px dashed ${hl.color}`, background: `${hl.color}14` }} />);
    });
    if (props.copyRect) {
      const box = clip(props.copyRect);
      if (box) items.push(<div key="copy" className="pointer-events-none absolute z-[3] border-2 border-dashed border-accent-500" style={box} />);
    }
    const selBox = clip(rect);
    if (selBox) items.push(<div key="sel" className="pointer-events-none absolute z-[4] border border-accent-500 bg-accent-500/10" style={selBox} />);
    if (drag?.kind === 'fill') {
      const fb = clip(drag.target);
      if (fb) items.push(<div key="fill" className="pointer-events-none absolute z-[4] border-2 border-dashed border-zinc-500" style={fb} />);
    }
    const act = clip({ r1: active.r, c1: active.c, r2: active.r, c2: active.c });
    if (act) items.push(<div key="active" className="pointer-events-none absolute z-[5] border-2 border-accent-600" style={act} />);
    const corner = rect.r2 >= clipRows[0] && rect.r2 <= clipRows[1] && rect.c2 >= clipCols[0] && rect.c2 <= clipCols[1];
    if (corner && !readOnly && !edit) {
      items.push(
        <div
          key="handle"
          className="absolute z-[6] size-[7px] cursor-crosshair border border-white bg-accent-600"
          style={{ left: layout.x(rect.c2 + 1) - offX - 4, top: layout.y(rect.r2 + 1) - offY - 4 }}
          onMouseDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            setDrag({ kind: 'fill', src: rect, target: rect });
          }}
        />,
      );
    }
    return items;
  };

  // ------------------------------------------------------------ headers

  const colHeader = (c: number, offX: number) => {
    const inSel = c >= rect.c1 && c <= rect.c2;
    const full = rect.r1 === 0 && rect.r2 === sheet.rows - 1 && inSel;
    return (
      <div
        key={c}
        className={cn('absolute top-0 flex items-center justify-center border-r border-b text-[11px] select-none', full ? 'bg-accent-600 text-white' : inSel ? 'font-semibold text-accent-700 dark:text-accent-200' : 'text-zinc-500')}
        style={{ left: layout.x(c) - offX, width: layout.w(c), height: COL_HEADER_H, borderColor: 'var(--grid-line)', background: full ? undefined : inSel ? 'var(--grid-header-active)' : 'var(--grid-header)' }}
      >
        {S.colName(c)}
      </div>
    );
  };
  const rowHeader = (r: number, offY: number) => {
    const inSel = r >= rect.r1 && r <= rect.r2;
    const full = rect.c1 === 0 && rect.c2 === sheet.cols - 1 && inSel;
    return (
      <div
        key={r}
        className={cn('absolute left-0 flex items-center justify-center border-r border-b text-[11px] select-none', full ? 'bg-accent-600 text-white' : inSel ? 'font-semibold text-accent-700 dark:text-accent-200' : 'text-zinc-500')}
        style={{ top: layout.y(r) - offY, height: layout.h(r), width: ROW_HEADER_W, borderColor: 'var(--grid-line)', background: full ? undefined : inSel ? 'var(--grid-header-active)' : 'var(--grid-header)' }}
      >
        {r + 1}
      </div>
    );
  };

  // ------------------------------------------------------------ editor position

  let editorBox: { left: number; top: number; width: number; height: number } | null = null;
  if (edit && edit.source === 'cell') {
    const vr = viewRect(edit.r, edit.c, edit.r, edit.c);
    const longest = edit.text.split('\n').reduce((m, l) => Math.max(m, measureText(l)), 0);
    const lines = edit.text.split('\n').length;
    editorBox = {
      left: vr.left + ROW_HEADER_W,
      top: vr.top + COL_HEADER_H,
      width: Math.min(Math.max(vr.width, longest + 24), Math.max(vr.width, size.w - vr.left - 8)),
      height: Math.max(vr.height, lines * 18 + 6),
    };
  }

  const editStyle = edit ? model.getCell(sheet.id, edit.r, edit.c)?.s : undefined;

  return (
    <div
      ref={rootRef}
      className="relative h-full w-full overflow-hidden bg-white text-[13px] text-zinc-900 select-none dark:bg-zinc-950 dark:text-zinc-100"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* focus sink: receives typing, shortcuts and clipboard events */}
      <textarea
        ref={sinkRef}
        className="absolute -top-10 left-0 size-1 opacity-0"
        aria-label={t('Tabelle')}
        onKeyDown={(e) => {
          if (props.onKey(e)) e.preventDefault();
        }}
        onInput={(e) => {
          const v = (e.target as HTMLTextAreaElement).value;
          (e.target as HTMLTextAreaElement).value = '';
          if (!v || readOnly) return;
          // very fast typing can reach the sink before the editor took focus: append instead of replacing
          props.onEdit(edit ? { ...edit, text: edit.text + v } : { r: active.r, c: active.c, text: v, mode: 'replace', source: 'cell' });
        }}
        onCopy={(e) => {
          const data = props.onCopy(false);
          if (!data) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', data.text);
          e.clipboardData.setData('text/html', data.html);
        }}
        onCut={(e) => {
          if (readOnly) return;
          const data = props.onCopy(true);
          if (!data) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', data.text);
          e.clipboardData.setData('text/html', data.html);
        }}
        onPaste={(e) => {
          e.preventDefault();
          if (readOnly) return;
          const text = e.clipboardData.getData('text/plain');
          if (text) props.onPaste(text);
        }}
      />

      {/* corner */}
      <div
        className="absolute top-0 left-0 z-20 border-r border-b"
        style={{ width: ROW_HEADER_W, height: COL_HEADER_H, background: 'var(--grid-header)', borderColor: 'var(--grid-line)' }}
        onMouseDown={(e) => {
          e.preventDefault();
          props.onSel({ anchor: { r: 0, c: 0 }, focus: { r: sheet.rows - 1, c: sheet.cols - 1 } });
          sinkRef.current?.focus();
        }}
      />
      {/* column headers */}
      <div
        className="absolute top-0 right-0 z-10 overflow-hidden"
        style={{ left: ROW_HEADER_W, height: COL_HEADER_H, cursor: drag?.kind === 'resize-col' ? 'col-resize' : undefined }}
        onMouseDown={onColHeaderDown}
        onDoubleClick={onColHeaderDouble}
        onContextMenu={(e) => onContext(e, 'col')}
        onMouseMove={(e) => {
          const box = rootRef.current!.getBoundingClientRect();
          const vx = e.clientX - box.left - ROW_HEADER_W;
          const sx = vx < frozenW ? vx : vx + scroll.left;
          const c = layout.colAt(sx);
          const near = Math.abs(sx - layout.x(c + 1)) <= 4 || (Math.abs(sx - layout.x(c)) <= 4 && c > 0);
          (e.currentTarget as HTMLDivElement).style.cursor = near && !readOnly ? 'col-resize' : 'default';
        }}
      >
        {mainCols.map((c) => colHeader(c, scroll.left))}
        {fCols.length > 0 && (
          <div className="absolute inset-y-0 left-0" style={{ width: frozenW, background: 'var(--grid-header)' }}>
            {fCols.map((c) => colHeader(c, 0))}
          </div>
        )}
      </div>
      {/* row headers */}
      <div
        className="absolute bottom-0 left-0 z-10 overflow-hidden"
        style={{ top: COL_HEADER_H, width: ROW_HEADER_W }}
        onMouseDown={onRowHeaderDown}
        onContextMenu={(e) => onContext(e, 'row')}
        onMouseMove={(e) => {
          const box = rootRef.current!.getBoundingClientRect();
          const vy = e.clientY - box.top - COL_HEADER_H;
          const sy = vy < frozenH ? vy : vy + scroll.top;
          const r = layout.rowAt(sy);
          (e.currentTarget as HTMLDivElement).style.cursor = Math.abs(sy - layout.y(r + 1)) <= 3 && !readOnly ? 'row-resize' : 'default';
        }}
      >
        {mainRows.map((r) => rowHeader(r, scroll.top))}
        {fRows.length > 0 && (
          <div className="absolute inset-x-0 top-0" style={{ height: frozenH, background: 'var(--grid-header)' }}>
            {fRows.map((r) => rowHeader(r, 0))}
          </div>
        )}
      </div>

      {/* scrollable cells */}
      <div
        ref={scrollRef}
        className="absolute right-0 bottom-0 overflow-auto"
        style={{ left: ROW_HEADER_W, top: COL_HEADER_H }}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScroll({ left: el.scrollLeft, top: el.scrollTop });
        }}
        onMouseDown={onCellMouseDown}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => onContext(e, 'cell')}
      >
        <div className="relative" style={{ width: layout.totalW, height: layout.totalH + 44 }}>
          {renderCells(mainRows, mainCols, 0, 0)}
          {overlays(0, 0, [frozenRows, sheet.rows - 1], [frozenCols, sheet.cols - 1])}
          {!readOnly && sheet.rows < S.MAX_GRID_ROWS && (
            <div className="absolute left-0 flex items-center gap-2 px-2" style={{ top: layout.totalH + 8, width: Math.min(layout.totalW, size.w) }}>
              <button
                type="button"
                className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={props.onAddRows}
              >
                {t('1000 weitere Zeilen hinzufügen')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* frozen panes */}
      {frozenRows > 0 && (
        <div className="absolute right-0 z-[7] overflow-hidden border-b-2 border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-950" style={{ left: ROW_HEADER_W, top: COL_HEADER_H, height: frozenH }} onMouseDown={onCellMouseDown} onDoubleClick={onDoubleClick} onContextMenu={(e) => onContext(e, 'cell')}>
          {renderCells(fRows, mainCols, scroll.left, 0)}
          {overlays(scroll.left, 0, [0, frozenRows - 1], [frozenCols, sheet.cols - 1])}
        </div>
      )}
      {frozenCols > 0 && (
        <div className="absolute bottom-0 z-[7] overflow-hidden border-r-2 border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-950" style={{ left: ROW_HEADER_W, top: COL_HEADER_H, width: frozenW }} onMouseDown={onCellMouseDown} onDoubleClick={onDoubleClick} onContextMenu={(e) => onContext(e, 'cell')}>
          {renderCells(mainRows, fCols, 0, scroll.top)}
          {overlays(0, scroll.top, [frozenRows, sheet.rows - 1], [0, frozenCols - 1])}
        </div>
      )}
      {frozenRows > 0 && frozenCols > 0 && (
        <div className="absolute z-[8] overflow-hidden border-r-2 border-b-2 border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-950" style={{ left: ROW_HEADER_W, top: COL_HEADER_H, width: frozenW, height: frozenH }} onMouseDown={onCellMouseDown} onDoubleClick={onDoubleClick} onContextMenu={(e) => onContext(e, 'cell')}>
          {renderCells(fRows, fCols, 0, 0)}
          {overlays(0, 0, [0, frozenRows - 1], [0, frozenCols - 1])}
        </div>
      )}

      {/* resize guide */}
      {resizePreview && (
        <div
          className="pointer-events-none absolute z-30 bg-accent-500"
          style={
            resizePreview.kind === 'col'
              ? { top: 0, bottom: 0, width: 1, left: ROW_HEADER_W + layout.x(resizePreview.index) - (resizePreview.index >= frozenCols ? scroll.left : 0) + resizePreview.size }
              : { left: 0, right: 0, height: 1, top: COL_HEADER_H + layout.y(resizePreview.index) - (resizePreview.index >= frozenRows ? scroll.top : 0) + resizePreview.size }
          }
        />
      )}

      {/* in-cell editor */}
      {edit && editorBox && (
        <div className="absolute z-40" style={editorBox}>
          <textarea
            ref={editorRef}
            value={edit.text}
            spellCheck={false}
            onChange={(e) => props.onEdit({ ...edit, text: e.target.value })}
            onKeyDown={(e) => {
              if (props.onKey(e)) e.preventDefault();
            }}
            onBlur={(e) => {
              // commit when focus leaves the grid (e.g. clicking a toolbar button), but not for formula bar / point mode
              const to = e.relatedTarget as HTMLElement | null;
              if (drag?.kind === 'ref') return;
              if (to?.dataset.formulaBar !== undefined) return;
              if (to && rootRef.current?.contains(to)) return;
              props.onCommit('none');
            }}
            className="block size-full resize-none overflow-hidden border-2 border-accent-600 bg-white px-1 py-0.5 leading-[18px] text-zinc-900 shadow-lg outline-none dark:bg-zinc-900 dark:text-zinc-100"
            style={{ fontWeight: editStyle?.b ? 600 : undefined, fontStyle: editStyle?.i ? 'italic' : undefined, textAlign: edit.text.startsWith('=') ? 'left' : (editStyle?.ha ?? 'left') }}
          />
          {props.completion}
        </div>
      )}
    </div>
  );
});
