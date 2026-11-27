import { Spreadsheet as S } from '@lewnet/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, Download, Eye, FileSpreadsheet, History, Loader2, Share2, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ContextMenu, Menu, type MenuItem } from '@/components/ui/Menu';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/Modal';
import { Avatar, Badge, EmptyState, PageLoader } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t, useI18n } from '@/i18n';
import { api, download, errorMessage } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CollabSession } from './collab';
import { CompletionList, computeCompletion, FindDialog, FormulaBar, FunctionsDialog, ShareDialog, SheetTabs, signatureHint, Toolbar, VersionsDialog, type ToolbarActions } from './EditorParts';
import { Grid, measureText, type EditState, type GridHandle } from './Grid';
import { autoSumOp, copyRange, fillOps, jump, pasteOps, selRect, setValueOp, single, sortOps, sortRange, statsFor, type Selection } from './ops';
import type { WorkbookMeta } from './WorkbookList';

const REF_COLORS = ['#2563eb', '#dc2626', '#9333ea', '#16a34a', '#ea580c', '#0891b2'];

export default function WorkbookEditor() {
  const { id } = useParams();
  const wid = Number(id);
  const { locale } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['workbook', wid], queryFn: () => api.get<WorkbookMeta>(`/api/spreadsheets/${wid}`), staleTime: 30_000 });
  const session = useMemo(() => new CollabSession(wid, locale), [wid]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const unsub = session.subscribe(force);
    const unsubErr = session.onError((msg) => toast.error(msg));
    session.connect();
    return () => {
      unsub();
      unsubErr();
      session.dispose();
    };
  }, [session, toast]);

  const model = session.model;
  const [sheetId, setSheetId] = useState<string | null>(null);
  const sheet = model ? (model.sheet(sheetId ?? '') ?? model.doc.sheets[0]) : undefined;
  const [sel, setSel] = useState<Selection>(single(0, 0));
  const [edit, setEditState] = useState<EditState | null>(null);
  const [compIndex, setCompIndex] = useState(0);
  const [copyRect, setCopyRect] = useState<S.Rect | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'cell' | 'col' | 'row' } | null>(null);
  const [dialog, setDialog] = useState<'find' | 'functions' | 'share' | 'versions' | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const gridRef = useRef<GridHandle>(null);
  const readOnly = !session.canEdit;
  const rect = selRect(sel);
  const active = sel.anchor;

  const setEdit = useCallback((e: EditState | null) => {
    setEditState(e);
    setCompIndex(0);
  }, []);

  // keep selection inside the sheet & reset on sheet change
  useEffect(() => {
    if (sheet && sheetId !== sheet.id) setSheetId(sheet.id);
  }, [sheet, sheetId]);
  useEffect(() => {
    setSel(single(0, 0));
    setEdit(null);
  }, [sheet?.id, setEdit]);
  useEffect(() => {
    if (sheet) session.setPresence(sheet.id, rect);
  }, [sheet?.id, rect.r1, rect.c1, rect.r2, rect.c2]); // eslint-disable-line react-hooks/exhaustive-deps

  const completion = useMemo(() => ({ ...computeCompletion(edit), index: compIndex }), [edit, compIndex]);
  const highlights = useMemo(() => {
    if (!edit || !edit.text.startsWith('=') || !sheet) return [];
    return S.extractReferences(edit.text)
      .filter((r) => !r.sheet || r.sheet.toLowerCase() === sheet.name.toLowerCase())
      .map((r, i) => ({ rect: { r1: r.r1, c1: r.c1, r2: Math.min(r.r2, sheet.rows - 1), c2: Math.min(r.c2, sheet.cols - 1) }, color: REF_COLORS[i % REF_COLORS.length]! }));
  }, [edit, sheet]);

  if (meta.isError) return <EmptyState title={errorMessage(meta.error)} action={<Link to="/spreadsheets" className="text-accent-600 hover:underline">{t('Zurück zur Übersicht')}</Link>} />;
  if (session.status === 'closed') return <EmptyState title={session.closedReason || t('Die Verbindung wurde beendet.')} action={<Link to="/spreadsheets" className="text-accent-600 hover:underline">{t('Zurück zur Übersicht')}</Link>} />;
  if (!model || !sheet) return <PageLoader />;

  const run = (ops: S.Op[]) => {
    if (!ops.length) return Promise.resolve(false);
    if (!session.canEdit) {
      toast.error(session.access === 'view' ? t('Sie haben nur Lesezugriff.') : t('Keine Verbindung – Änderung nicht gespeichert.'));
      return Promise.resolve(false);
    }
    return session.run(ops);
  };
  const focusGrid = () => setTimeout(() => gridRef.current?.focus(), 0);
  const closeDialog = () => {
    setDialog(null);
    focusGrid();
  };
  const clampPos = (r: number, c: number) => ({ r: Math.max(0, Math.min(sheet.rows - 1, r)), c: Math.max(0, Math.min(sheet.cols - 1, c)) });
  const goTo = (r: number, c: number, extend = false) => {
    const p = clampPos(r, c);
    setSel(extend ? { anchor: sel.anchor, focus: p } : single(p.r, p.c));
    gridRef.current?.scrollToCell(p.r, p.c);
  };
  const activeStyle = model.getCell(sheet.id, active.r, active.c)?.s;

  // ------------------------------------------------------------ editing

  const startEdit = (text?: string) => {
    if (readOnly) return;
    const cell = model.getCell(sheet.id, active.r, active.c);
    setEdit({ r: active.r, c: active.c, text: text ?? S.rawToEditText(cell?.v, model.locale, cell?.s?.nf), mode: text === undefined ? 'edit' : 'replace', source: 'cell' });
  };

  const commit = async (dir: 'down' | 'up' | 'right' | 'left' | 'none') => {
    const e = edit;
    if (!e) return;
    setEdit(null);
    const cell = model.getCell(sheet.id, e.r, e.c);
    const current = S.rawToEditText(cell?.v, model.locale, cell?.s?.nf);
    if (e.text !== current) await run([setValueOp(model, sheet.id, e.r, e.c, e.text)]);
    if (dir !== 'none') {
      const dr = dir === 'down' ? 1 : dir === 'up' ? -1 : 0;
      const dc = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
      goTo(e.r + dr, e.c + dc);
    }
    focusGrid();
  };

  const acceptCompletion = (f: S.FunctionInfo) => {
    if (!edit) return;
    const token = completion.token;
    const useGerman = !!f.germanName && f.germanName.startsWith(token.toUpperCase()) && !f.name.startsWith(token.toUpperCase());
    const name = useGerman ? f.germanName! : f.name;
    setEdit({ ...edit, text: `${edit.text.slice(0, edit.text.length - token.length)}${name}(` });
  };

  // ------------------------------------------------------------ actions

  const styleOps = (patch: S.StylePatch): S.Op[] => [{ t: 'style', sheet: sheet.id, range: rect, patch }];
  const actions: ToolbarActions = {
    undo: () => void session.undo(),
    redo: () => void session.redo(),
    toggle: (key) => void run(styleOps({ [key]: activeStyle?.[key] ? null : true })),
    style: (patch) => {
      void run(styleOps(patch));
      // font size select etc. would otherwise keep the focus; the native colour picker must keep it
      if (!('fc' in patch) && !('bg' in patch)) focusGrid();
    },
    format: (code) => {
      void run(styleOps({ nf: code || null }));
      focusGrid();
    },
    decimals: (delta) => {
      const v = model.getValue(sheet.id, active.r, active.c);
      void run(styleOps({ nf: S.adjustDecimals(activeStyle?.nf, delta, typeof v === 'number' ? v : undefined) }));
    },
    borders: (kind) => {
      const color = '#71717a';
      if (kind === 'none') return void run(styleOps({ bd: null }));
      if (kind === 'all') return void run(styleOps({ bd: { t: color, r: color, b: color, l: color } }));
      if (kind === 'bottom') return void run([{ t: 'style', sheet: sheet.id, range: { ...rect, r1: rect.r2 }, patch: { bd: { b: color } } }]);
      void run([
        { t: 'style', sheet: sheet.id, range: { ...rect, r2: rect.r1 }, patch: { bd: { t: color } } },
        { t: 'style', sheet: sheet.id, range: { ...rect, r1: rect.r2 }, patch: { bd: { b: color } } },
        { t: 'style', sheet: sheet.id, range: { ...rect, c2: rect.c1 }, patch: { bd: { l: color } } },
        { t: 'style', sheet: sheet.id, range: { ...rect, c1: rect.c2 }, patch: { bd: { r: color } } },
      ]);
    },
    freeze: (kind) => {
      const rows = kind === 'row' ? 1 : kind === 'selection' ? active.r : 0;
      const cols = kind === 'col' ? 1 : kind === 'selection' ? active.c : 0;
      void run([{ t: 'freeze', sheet: sheet.id, rows: Math.min(rows, 100), cols: Math.min(cols, 50) }]);
    },
    structure: (kind) => {
      const rowCount = Math.min(100, rect.r2 - rect.r1 + 1);
      const colCount = Math.min(50, rect.c2 - rect.c1 + 1);
      const op: S.Op =
        kind === 'rowsAbove'
          ? { t: 'insertRows', sheet: sheet.id, at: rect.r1, count: rowCount }
          : kind === 'rowsBelow'
            ? { t: 'insertRows', sheet: sheet.id, at: rect.r2 + 1, count: rowCount }
            : kind === 'colsLeft'
              ? { t: 'insertCols', sheet: sheet.id, at: rect.c1, count: colCount }
              : kind === 'colsRight'
                ? { t: 'insertCols', sheet: sheet.id, at: rect.c2 + 1, count: colCount }
                : kind === 'deleteRows'
                  ? { t: 'deleteRows', sheet: sheet.id, at: rect.r1, count: rect.r2 - rect.r1 + 1 }
                  : { t: 'deleteCols', sheet: sheet.id, at: rect.c1, count: rect.c2 - rect.c1 + 1 };
      void run([op]);
    },
    sort: (asc) => {
      const { rect: range, header } = sortRange(model, sheet, rect);
      const col = Math.max(range.c1, Math.min(range.c2, active.c));
      void run(sortOps(model, sheet, range, col, asc, header));
    },
    autoSum: () => {
      const op = autoSumOp(model, sheet, active);
      if (op) void run([op]).then(() => goTo(active.r + 1, active.c));
      else startEdit('=SUM(');
    },
    functions: () => setDialog('functions'),
    find: () => setDialog('find'),
  };

  const clearSelection = () => void run([{ t: 'clear', sheet: sheet.id, range: rect, what: 'values' }]);

  // ------------------------------------------------------------ keyboard

  const onKey = (e: React.KeyboardEvent<HTMLElement>): boolean => {
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;
    if (edit) {
      if (completion.items.length) {
        if (key === 'ArrowDown') {
          setCompIndex((i) => (i + 1) % completion.items.length);
          return true;
        }
        if (key === 'ArrowUp') {
          setCompIndex((i) => (i - 1 + completion.items.length) % completion.items.length);
          return true;
        }
        if (key === 'Tab' || (key === 'Enter' && !e.shiftKey && !e.altKey)) {
          acceptCompletion(completion.items[completion.index] ?? completion.items[0]!);
          return true;
        }
      }
      if (key === 'Enter' && e.altKey) {
        const el = e.currentTarget as HTMLTextAreaElement;
        const start = el.selectionStart ?? edit.text.length;
        const end = el.selectionEnd ?? start;
        setEdit({ ...edit, text: `${edit.text.slice(0, start)}\n${edit.text.slice(end)}` });
        requestAnimationFrame(() => el.setSelectionRange(start + 1, start + 1));
        return true;
      }
      if (key === 'Enter') {
        void commit(e.shiftKey ? 'up' : 'down');
        return true;
      }
      if (key === 'Tab') {
        void commit(e.shiftKey ? 'left' : 'right');
        return true;
      }
      if (key === 'Escape') {
        setEdit(null);
        focusGrid();
        return true;
      }
      if (edit.mode === 'replace' && !edit.text.startsWith('=') && key.startsWith('Arrow')) {
        void commit(key === 'ArrowDown' ? 'down' : key === 'ArrowUp' ? 'up' : key === 'ArrowLeft' ? 'left' : 'right');
        return true;
      }
      return false;
    }
    const extend = e.shiftKey;
    const from = extend ? sel.focus : sel.anchor;
    const arrow = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key] as [number, number] | undefined;
    if (arrow) {
      const target = ctrl ? jump(model, sheet, from, arrow[0], arrow[1]) : { r: from.r + arrow[0], c: from.c + arrow[1] };
      goTo(target.r, target.c, extend);
      return true;
    }
    if (ctrl) {
      const k = key.toLowerCase();
      if (k === 'z' && !e.shiftKey) return actions.undo(), true;
      if (k === 'y' || (k === 'z' && e.shiftKey)) return actions.redo(), true;
      if (k === 'b') return actions.toggle('b'), true;
      if (k === 'i') return actions.toggle('i'), true;
      if (k === 'u') return actions.toggle('u'), true;
      if (k === '5') return actions.toggle('st'), true;
      if (k === 'f' || k === 'h') return setDialog('find'), true;
      if (k === 'a') {
        setSel({ anchor: { r: 0, c: 0 }, focus: { r: sheet.rows - 1, c: sheet.cols - 1 } });
        return true;
      }
      if (k === 'd' && rect.r2 > rect.r1) {
        void run(fillOps(model, sheet, { ...rect, r2: rect.r1 }, rect));
        return true;
      }
      if (key === 'Home') return goTo(0, 0), true;
      if (key === 'End') {
        const b = S.usedBounds(sheet);
        goTo(Math.max(0, b.rows - 1), Math.max(0, b.cols - 1));
        return true;
      }
      return false; // let copy/cut/paste events fire
    }
    switch (key) {
      case 'Enter':
        goTo(active.r + (e.shiftKey ? -1 : 1), active.c);
        return true;
      case 'Tab':
        goTo(active.r, active.c + (e.shiftKey ? -1 : 1));
        return true;
      case 'Home':
        goTo(from.r, 0, extend);
        return true;
      case 'End': {
        let c = sheet.cols - 1;
        while (c > 0 && !sheet.cells[S.cellKey(from.r, c)]?.v) c--;
        goTo(from.r, c, extend);
        return true;
      }
      case 'PageDown':
        goTo(from.r + 20, from.c, extend);
        return true;
      case 'PageUp':
        goTo(from.r - 20, from.c, extend);
        return true;
      case 'F2':
        startEdit();
        return true;
      case 'Delete':
      case 'Backspace':
        if (!readOnly) clearSelection();
        return true;
      case 'Escape':
        setCopyRect(null);
        return true;
    }
    return false;
  };

  // ------------------------------------------------------------ context menu

  const menuItems = (): MenuItem[] => {
    const rowsLabel = rect.r2 > rect.r1 ? t('{n} Zeilen', { n: rect.r2 - rect.r1 + 1 }) : t('Zeile');
    const colsLabel = rect.c2 > rect.c1 ? t('{n} Spalten', { n: rect.c2 - rect.c1 + 1 }) : t('Spalte');
    const base: MenuItem[] = [
      { label: t('Kopieren'), shortcut: 'Strg+C', onClick: () => document.execCommand('copy') },
      { label: t('Ausschneiden'), shortcut: 'Strg+X', disabled: readOnly, onClick: () => document.execCommand('cut') },
      {
        label: t('Einfügen'),
        shortcut: 'Strg+V',
        disabled: readOnly,
        onClick: () =>
          void navigator.clipboard
            ?.readText()
            .then((text) => text && onPaste(text))
            .catch(() => toast.info(t('Bitte Strg+V zum Einfügen verwenden.'))),
      },
      { separator: true, label: '' },
    ];
    const rows: MenuItem[] = [
      { label: `${rowsLabel} ${t('oberhalb einfügen')}`, disabled: readOnly, onClick: () => actions.structure('rowsAbove') },
      { label: `${rowsLabel} ${t('unterhalb einfügen')}`, disabled: readOnly, onClick: () => actions.structure('rowsBelow') },
      { label: `${rowsLabel} ${t('löschen')}`, danger: true, disabled: readOnly, onClick: () => actions.structure('deleteRows') },
    ];
    const cols: MenuItem[] = [
      { label: `${colsLabel} ${t('links einfügen')}`, disabled: readOnly, onClick: () => actions.structure('colsLeft') },
      { label: `${colsLabel} ${t('rechts einfügen')}`, disabled: readOnly, onClick: () => actions.structure('colsRight') },
      { label: `${colsLabel} ${t('löschen')}`, danger: true, disabled: readOnly, onClick: () => actions.structure('deleteCols') },
    ];
    const tail: MenuItem[] = [
      { separator: true, label: '' },
      { label: t('Inhalte löschen'), disabled: readOnly, onClick: clearSelection },
      { label: t('Formate löschen'), disabled: readOnly, onClick: () => void run([{ t: 'clear', sheet: sheet.id, range: rect, what: 'formats' }]) },
      { separator: true, label: '' },
      { label: t('Aufsteigend sortieren (A–Z)'), disabled: readOnly, onClick: () => actions.sort(true) },
      { label: t('Absteigend sortieren (Z–A)'), disabled: readOnly, onClick: () => actions.sort(false) },
    ];
    if (menu?.kind === 'row') return [...base, ...rows, ...tail];
    if (menu?.kind === 'col') return [...base, ...cols, { label: t('Spaltenbreite automatisch'), disabled: readOnly, onClick: () => autoFit(active.c) }, ...tail];
    return [...base, ...rows, { separator: true, label: '' }, ...cols, ...tail];
  };

  // ------------------------------------------------------------ clipboard, fill, sizes

  const onCopy = (cut: boolean) => {
    const size = (rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1);
    if (size > 200_000) {
      toast.error(t('Die Auswahl ist zu groß zum Kopieren.'));
      return null;
    }
    const b = S.usedBounds(sheet);
    const clipped = { r1: rect.r1, c1: rect.c1, r2: Math.min(rect.r2, Math.max(rect.r1, b.rows - 1)), c2: Math.min(rect.c2, Math.max(rect.c1, b.cols - 1)) };
    const data = copyRange(model, sheet, clipped, cut);
    setCopyRect(clipped);
    return data;
  };

  const onPaste = (text: string) => {
    const { ops, rect: pasted } = pasteOps(model, sheet, active, text);
    void run(ops).then((ok) => {
      if (ok) {
        setSel({ anchor: { r: pasted.r1, c: pasted.c1 }, focus: { r: pasted.r2, c: pasted.c2 } });
        setCopyRect(null);
      }
    });
  };

  const autoFit = (col: number) => {
    const b = S.usedBounds(sheet);
    let max = 40;
    for (let r = 0; r < Math.min(b.rows, 3000); r++) {
      const v = model.view(sheet.id, r, col);
      if (v.text) max = Math.max(max, measureText(v.text) + 16);
    }
    void run([{ t: 'colWidth', sheet: sheet.id, col, width: Math.min(600, Math.round(max)) }]);
  };

  const onResize = (kind: 'col' | 'row', index: number, size: number | null) => {
    if (kind === 'col') {
      const full = rect.r1 === 0 && rect.r2 === sheet.rows - 1 && index >= rect.c1 && index <= rect.c2;
      void run([{ t: 'colWidth', sheet: sheet.id, col: full ? rect.c1 : index, count: full ? rect.c2 - rect.c1 + 1 : 1, width: size }]);
    } else {
      const full = rect.c1 === 0 && rect.c2 === sheet.cols - 1 && index >= rect.r1 && index <= rect.r2;
      void run([{ t: 'rowHeight', sheet: sheet.id, row: full ? rect.r1 : index, count: full ? rect.r2 - rect.r1 + 1 : 1, height: size }]);
    }
  };

  // ------------------------------------------------------------ sheets

  const addSheet = async () => {
    const sid = S.newSheetId();
    if (await run([{ t: 'addSheet', sheet: sid, name: S.nextSheetName(model.doc) }])) setSheetId(sid);
  };
  const duplicateSheet = async (sid: string) => {
    const src = model.sheet(sid);
    if (!src) return;
    const { id: _id, name, ...rest } = S.cloneWorkbook({ sheets: [src] }).sheets[0]!;
    const nid = S.newSheetId();
    const index = model.doc.sheets.findIndex((s) => s.id === sid) + 1;
    if (await run([{ t: 'addSheet', sheet: nid, name: S.uniqueSheetName(model.doc, `${name} (Kopie)`), index, data: rest }])) setSheetId(nid);
  };

  // ------------------------------------------------------------ header data

  const wb = meta.data;
  const isOwner = wb?.access === 'owner';
  const peers = [...session.peers.values()];
  const uniquePeers = [...new Map(peers.map((p) => [p.userId, p])).values()];
  const stats = statsFor(model, sheet.id, rect);
  const nameBox = rect.r1 === rect.r2 && rect.c1 === rect.c2 ? S.a1(active.r, active.c) : S.rectToA1({ ...rect, r2: Math.min(rect.r2, sheet.rows - 1), c2: Math.min(rect.c2, sheet.cols - 1) });
  const barValue = edit ? edit.text : (() => {
    const cell = model.getCell(sheet.id, active.r, active.c);
    return S.rawToEditText(cell?.v, model.locale, cell?.s?.nf);
  })();
  const hint = edit ? signatureHint(edit.text) : null;
  const completionNode = edit && completion.items.length ? <CompletionList completion={completion} onPick={acceptCompletion} /> : null;

  const saveTitle = async () => {
    const title = titleDraft?.trim();
    setTitleDraft(null);
    if (!title || title === wb?.title) return;
    try {
      await api.patch(`/api/spreadsheets/${wid}`, { title });
      await qc.invalidateQueries({ queryKey: ['workbook', wid] });
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="flex h-full flex-col bg-zinc-50 dark:bg-zinc-950">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
        <Link to="/spreadsheets" className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label={t('Zurück')}>
          <ChevronLeft className="size-5" />
        </Link>
        <FileSpreadsheet className="size-5 text-emerald-600" />
        {titleDraft !== null ? (
          <input
            autoFocus
            className="h-8 min-w-64 rounded border border-accent-500 bg-white px-2 text-base font-semibold dark:bg-zinc-950"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void saveTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setTitleDraft(null);
            }}
          />
        ) : (
          <button type="button" className={cn('truncate text-base font-semibold', isOwner && 'rounded px-1 hover:bg-zinc-100 dark:hover:bg-zinc-800')} onClick={() => isOwner && setTitleDraft(wb?.title ?? '')} title={isOwner ? t('Umbenennen') : undefined}>
            {wb?.title ?? '…'}
          </button>
        )}
        {session.access === 'view' && (
          <Badge tone="gray">
            <Eye className="size-3" /> {t('Nur Lesen')}
          </Badge>
        )}
        {session.status === 'online' ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
            {session.busy ? <Loader2 className="size-3 animate-spin" /> : <span className="size-2 rounded-full bg-emerald-500" />}
            {t('Live gespeichert')}
          </span>
        ) : (
          <Badge tone="yellow">
            <WifiOff className="size-3" /> {session.status === 'connecting' ? t('Verbinde …') : t('Offline – Bearbeitung pausiert')}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex -space-x-2">
            {uniquePeers.slice(0, 6).map((p) => (
              <button
                key={p.clientId}
                type="button"
                title={`${p.name}${p.sheet && p.sheet !== sheet.id ? ` (${model.sheet(p.sheet)?.name ?? ''})` : ''}`}
                className="rounded-full ring-2 ring-white dark:ring-zinc-900"
                style={{ boxShadow: `0 0 0 2px ${p.color}` }}
                onClick={() => {
                  if (p.sheet) setSheetId(p.sheet);
                  if (p.sel) setTimeout(() => goTo(p.sel!.r1, p.sel!.c1), 50);
                }}
              >
                <Avatar name={p.name} size={26} color={p.color} />
              </button>
            ))}
          </div>
          <Button size="sm" icon={<History className="size-4" />} onClick={() => setDialog('versions')}>
            {t('Versionen')}
          </Button>
          {isOwner && (
            <Button size="sm" icon={<Share2 className="size-4" />} onClick={() => setDialog('share')}>
              {t('Freigeben')}
            </Button>
          )}
          <Menu
            trigger={({ onClick }) => (
              <Button size="sm" variant="primary" icon={<Download className="size-4" />} onClick={onClick}>
                {t('Export')} <ChevronDown className="size-3.5" />
              </Button>
            )}
            items={[
              { label: t('Excel-Arbeitsmappe (.xlsx)'), onClick: () => void download(`/api/spreadsheets/${wid}/export?format=xlsx`).catch((e) => toast.error(e)) },
              { label: t('Aktuelles Blatt als CSV'), onClick: () => void download(`/api/spreadsheets/${wid}/export?format=csv&sheet=${encodeURIComponent(sheet.id)}`).catch((e) => toast.error(e)) },
            ]}
          />
        </div>
      </div>

      <Toolbar actions={actions} style={activeStyle} readOnly={readOnly} canUndo={session.undoStack.length > 0} canRedo={session.redoStack.length > 0} />
      <FormulaBar
        nameBox={nameBox}
        value={barValue}
        editing={!!edit}
        readOnly={readOnly}
        onNavigate={(text) => {
          const target = S.parseRect(text.replace(/\$/g, ''));
          if (!target) return toast.error(t('Ungültiger Zellbezug.'));
          setSel({ anchor: { r: target.r1, c: target.c1 }, focus: { r: target.r2, c: target.c2 } });
          gridRef.current?.scrollToCell(target.r1, target.c1);
          focusGrid();
        }}
        onStart={() => {
          if (!edit) setEdit({ r: active.r, c: active.c, text: barValue, mode: 'edit', source: 'bar' });
          else if (edit.source !== 'bar') setEdit({ ...edit, source: 'bar' });
        }}
        onChange={(text) => edit && setEdit({ ...edit, text })}
        onKey={onKey}
        onFunctions={() => setDialog('functions')}
        completion={edit?.source === 'bar' ? completionNode : null}
        hint={hint}
      />

      <div className="relative min-h-0 flex-1">
        <Grid
          ref={gridRef}
          model={model}
          sheet={sheet}
          version={session.version}
          sel={sel}
          onSel={(s) => setSel(s)}
          edit={edit}
          onEdit={setEdit}
          onCommit={(dir) => void commit(dir)}
          readOnly={readOnly}
          peers={peers}
          highlights={highlights}
          copyRect={copyRect}
          onKey={onKey}
          onPaste={onPaste}
          onCopy={onCopy}
          onFill={(src, target) => void run(fillOps(model, sheet, src, target))}
          onResize={onResize}
          onAutoFit={autoFit}
          onContextMenu={(x, y, kind) => setMenu({ x, y, kind })}
          onAddRows={() => void run([{ t: 'gridSize', sheet: sheet.id, rows: Math.min(S.MAX_GRID_ROWS, sheet.rows + 1000) }])}
          completion={edit?.source === 'cell' ? completionNode : null}
        />
      </div>

      <div className="flex items-center gap-3 border-t border-zinc-200 bg-zinc-100 px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900">
        <SheetTabs
          sheets={model.doc.sheets}
          activeId={sheet.id}
          readOnly={readOnly}
          onSelect={(sid) => {
            setSheetId(sid);
            focusGrid();
          }}
          onAdd={() => void addSheet()}
          onRename={(sid, name) => void run([{ t: 'renameSheet', sheet: sid, name }])}
          onDelete={async (sid) => {
            const s = model.sheet(sid);
            if (!(await confirm({ title: t('Tabellenblatt löschen?'), message: t('„{name}“ wird gelöscht. Formeln, die darauf verweisen, zeigen danach #BEZUG!.', { name: s?.name ?? '' }), danger: true, confirmLabel: t('Löschen') }))) return;
            await run([{ t: 'removeSheet', sheet: sid }]);
          }}
          onDuplicate={(sid) => void duplicateSheet(sid)}
          onMove={(sid, index) => void run([{ t: 'moveSheet', sheet: sid, index }])}
          onColor={(sid, color) => void run([{ t: 'sheetColor', sheet: sid, color }])}
        />
        <div className="ml-auto flex shrink-0 items-center gap-4 text-xs text-zinc-600 tabular-nums dark:text-zinc-400">
          {stats && stats.numbers > 0 && (
            <>
              <span>
                {t('Summe')}: <strong>{fmtNumber(stats.sum, Number.isInteger(stats.sum) ? 0 : 2)}</strong>
              </span>
              <span>
                {t('Mittelwert')}: <strong>{fmtNumber(stats.avg ?? 0, 2)}</strong>
              </span>
            </>
          )}
          {stats && (
            <span>
              {t('Anzahl')}: <strong>{stats.count}</strong>
            </span>
          )}
        </div>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems()}
          onClose={() => {
            setMenu(null);
            focusGrid();
          }}
        />
      )}
      <FindDialog
        open={dialog === 'find'}
        onClose={closeDialog}
        model={model}
        sheet={sheet}
        onSelect={(r, c) => goTo(r, c)}
        onReplace={(op) => void run([op]).then((ok) => ok && toast.success(t('Ersetzt.')))}
      />
      <FunctionsDialog
        open={dialog === 'functions'}
        onClose={closeDialog}
        onInsert={(name) => {
          if (edit && edit.text.startsWith('=')) setEdit({ ...edit, text: `${edit.text}${name}(`, source: 'cell' });
          else startEdit(`=${name}(`);
        }}
      />
      {dialog === 'share' && wb && <ShareDialog workbookId={wid} visibility={wb.visibility} internalAccess={wb.internalAccess} onClose={closeDialog} />}
      {dialog === 'versions' && <VersionsDialog workbookId={wid} canEdit={session.access !== 'view'} isOwner={isOwner} onClose={closeDialog} />}
    </div>
  );
}
