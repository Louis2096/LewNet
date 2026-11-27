import { Spreadsheet as S } from '@lewnet/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpAZ,
  Bold,
  ChevronDown,
  Euro,
  Grid3x3,
  History,
  Italic,
  PaintBucket,
  Percent,
  Plus,
  Redo2,
  Search,
  Sigma,
  Snowflake,
  SquareFunction,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  WrapText,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AsyncSelect, userOption } from '@/components/ui/Combobox';
import { Button, IconButton } from '@/components/ui/Button';
import { Checkbox, Field, Input, Select } from '@/components/ui/Form';
import { ContextMenu, Menu, type MenuItem } from '@/components/ui/Menu';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { Badge, EmptyState, Spinner } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { EditState } from './Grid';

// ---------------------------------------------------------------- small building blocks

function TB({ label, active, onClick, children, disabled }: { label: string; active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded px-1.5 text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800',
        active && 'bg-accent-100 text-accent-800 dark:bg-accent-900/50 dark:text-accent-100',
      )}
    >
      {children}
    </button>
  );
}

function Sep() {
  return <span className="mx-1 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />;
}

function Popover({ trigger, children }: { trigger: (toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  return (
    <div ref={ref} className="relative inline-block">
      {trigger(() => setOpen((o) => !o))}
      {open && <div className="animate-fade-in absolute top-full left-0 z-50 mt-1 rounded-lg border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">{children(() => setOpen(false))}</div>}
    </div>
  );
}

const PALETTE = [
  ['#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#cccccc', '#d9d9d9', '#efefef', '#f3f3f3', '#ffffff'],
  ['#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff', '#9900ff', '#ff00ff'],
  ['#e6b8af', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc'],
  ['#a61c00', '#cc0000', '#e69138', '#f1c232', '#6aa84f', '#45818e', '#3c78d8', '#3d85c6', '#674ea7', '#a64d79'],
];

function ColorButton({ label, icon, value, onPick }: { label: string; icon: ReactNode; value?: string; onPick: (c: string | null) => void }) {
  return (
    <Popover
      trigger={(toggle) => (
        <button type="button" title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={toggle} className="inline-flex h-7 flex-col items-center justify-center rounded px-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800">
          {icon}
          <span className="mt-0.5 h-1 w-4 rounded-sm" style={{ background: value ?? 'transparent', outline: value ? undefined : '1px solid #d4d4d8' }} />
        </button>
      )}
    >
      {(close) => (
        <div className="w-56">
          <div className="grid grid-cols-10 gap-1">
            {PALETTE.flat().map((c) => (
              <button
                key={c}
                type="button"
                title={c}
                className="size-4.5 rounded-sm ring-1 ring-zinc-300 hover:scale-110 dark:ring-zinc-600"
                style={{ background: c }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(c);
                  close();
                }}
              />
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              className="text-xs text-zinc-600 hover:underline dark:text-zinc-400"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onPick(null);
                close();
              }}
            >
              {t('Keine Farbe')}
            </button>
            <input type="color" className="h-6 w-10 cursor-pointer" value={value ?? '#000000'} onChange={(e) => onPick(e.target.value)} aria-label={t('Eigene Farbe')} />
          </div>
        </div>
      )}
    </Popover>
  );
}

// ---------------------------------------------------------------- toolbar

export interface ToolbarActions {
  undo(): void;
  redo(): void;
  toggle(key: 'b' | 'i' | 'u' | 'st' | 'wr'): void;
  style(patch: S.StylePatch): void;
  format(code: string): void;
  decimals(delta: number): void;
  borders(kind: 'all' | 'outer' | 'bottom' | 'none'): void;
  freeze(kind: 'none' | 'row' | 'col' | 'selection'): void;
  structure(kind: 'rowsAbove' | 'rowsBelow' | 'colsLeft' | 'colsRight' | 'deleteRows' | 'deleteCols'): void;
  sort(asc: boolean): void;
  autoSum(): void;
  functions(): void;
  find(): void;
}

export function Toolbar({ actions, style, readOnly, canUndo, canRedo }: { actions: ToolbarActions; style: S.CellStyle | undefined; readOnly: boolean; canUndo: boolean; canRedo: boolean }) {
  const presets = S.NUMBER_FORMAT_PRESETS;
  const current = presets.find((p) => (p.code || undefined) === (style?.nf || undefined));
  const disabled = readOnly;
  return (
    <div className={cn('flex flex-wrap items-center gap-0.5 border-b border-zinc-200 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900', disabled && 'pointer-events-none opacity-50')}>
      <TB label={t('Rückgängig (Strg+Z)')} onClick={actions.undo} disabled={!canUndo}>
        <Undo2 className="size-4" />
      </TB>
      <TB label={t('Wiederholen (Strg+Y)')} onClick={actions.redo} disabled={!canRedo}>
        <Redo2 className="size-4" />
      </TB>
      <Sep />
      <Select className="h-7 w-44 py-0 pr-1 pl-2 text-xs" value={current?.id ?? 'custom'} onChange={(e) => actions.format(presets.find((p) => p.id === e.target.value)?.code ?? '')} aria-label={t('Zahlenformat')}>
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {t(p.label)}
          </option>
        ))}
        {!current && <option value="custom">{style?.nf}</option>}
      </Select>
      <TB label={t('Währung')} onClick={() => actions.format('#,##0.00 "€"')}>
        <Euro className="size-4" />
      </TB>
      <TB label={t('Prozent')} onClick={() => actions.format('0%')}>
        <Percent className="size-4" />
      </TB>
      <TB label={t('Weniger Dezimalstellen')} onClick={() => actions.decimals(-1)}>
        <span className="text-[11px] font-semibold">.0←</span>
      </TB>
      <TB label={t('Mehr Dezimalstellen')} onClick={() => actions.decimals(1)}>
        <span className="text-[11px] font-semibold">.00→</span>
      </TB>
      <Sep />
      <Select
        className="h-7 w-[4.5rem] py-0 pr-1 pl-2 text-xs"
        value={String(style?.fs ?? 10)}
        onChange={(e) => actions.style({ fs: Number(e.target.value) === 10 ? null : Number(e.target.value) })}
        aria-label={t('Schriftgröße')}
      >
        {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36].map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </Select>
      <TB label={t('Fett (Strg+B)')} active={!!style?.b} onClick={() => actions.toggle('b')}>
        <Bold className="size-4" />
      </TB>
      <TB label={t('Kursiv (Strg+I)')} active={!!style?.i} onClick={() => actions.toggle('i')}>
        <Italic className="size-4" />
      </TB>
      <TB label={t('Unterstrichen (Strg+U)')} active={!!style?.u} onClick={() => actions.toggle('u')}>
        <Underline className="size-4" />
      </TB>
      <TB label={t('Durchgestrichen')} active={!!style?.st} onClick={() => actions.toggle('st')}>
        <Strikethrough className="size-4" />
      </TB>
      <ColorButton label={t('Textfarbe')} icon={<Type className="size-3.5" />} value={style?.fc} onPick={(c) => actions.style({ fc: c })} />
      <ColorButton label={t('Füllfarbe')} icon={<PaintBucket className="size-3.5" />} value={style?.bg} onPick={(c) => actions.style({ bg: c })} />
      <Menu
        align="left"
        trigger={({ onClick }) => (
          <TB label={t('Rahmen')} onClick={onClick}>
            <Grid3x3 className="size-4" />
            <ChevronDown className="size-3" />
          </TB>
        )}
        items={[
          { label: t('Alle Rahmenlinien'), onClick: () => actions.borders('all') },
          { label: t('Außenrahmen'), onClick: () => actions.borders('outer') },
          { label: t('Rahmenlinie unten'), onClick: () => actions.borders('bottom') },
          { label: t('Kein Rahmen'), onClick: () => actions.borders('none') },
        ]}
      />
      <Sep />
      <TB label={t('Linksbündig')} active={style?.ha === 'left'} onClick={() => actions.style({ ha: style?.ha === 'left' ? null : 'left' })}>
        <AlignLeft className="size-4" />
      </TB>
      <TB label={t('Zentriert')} active={style?.ha === 'center'} onClick={() => actions.style({ ha: style?.ha === 'center' ? null : 'center' })}>
        <AlignCenter className="size-4" />
      </TB>
      <TB label={t('Rechtsbündig')} active={style?.ha === 'right'} onClick={() => actions.style({ ha: style?.ha === 'right' ? null : 'right' })}>
        <AlignRight className="size-4" />
      </TB>
      <TB label={t('Zeilenumbruch')} active={!!style?.wr} onClick={() => actions.toggle('wr')}>
        <WrapText className="size-4" />
      </TB>
      <Sep />
      <Menu
        align="left"
        trigger={({ onClick }) => (
          <TB label={t('Zeilen und Spalten')} onClick={onClick}>
            <Plus className="size-4" />
            <ChevronDown className="size-3" />
          </TB>
        )}
        items={[
          { label: t('Zeilen oberhalb einfügen'), onClick: () => actions.structure('rowsAbove') },
          { label: t('Zeilen unterhalb einfügen'), onClick: () => actions.structure('rowsBelow') },
          { label: t('Spalten links einfügen'), onClick: () => actions.structure('colsLeft') },
          { label: t('Spalten rechts einfügen'), onClick: () => actions.structure('colsRight') },
          { separator: true, label: '' },
          { label: t('Zeilen löschen'), danger: true, onClick: () => actions.structure('deleteRows') },
          { label: t('Spalten löschen'), danger: true, onClick: () => actions.structure('deleteCols') },
        ]}
      />
      <Menu
        align="left"
        trigger={({ onClick }) => (
          <TB label={t('Fixieren')} onClick={onClick}>
            <Snowflake className="size-4" />
            <ChevronDown className="size-3" />
          </TB>
        )}
        items={[
          { label: t('Oberste Zeile fixieren'), onClick: () => actions.freeze('row') },
          { label: t('Erste Spalte fixieren'), onClick: () => actions.freeze('col') },
          { label: t('Bis zur aktuellen Zelle fixieren'), onClick: () => actions.freeze('selection') },
          { label: t('Fixierung aufheben'), onClick: () => actions.freeze('none') },
        ]}
      />
      <TB label={t('Aufsteigend sortieren')} onClick={() => actions.sort(true)}>
        <ArrowDownAZ className="size-4" />
      </TB>
      <TB label={t('Absteigend sortieren')} onClick={() => actions.sort(false)}>
        <ArrowUpAZ className="size-4" />
      </TB>
      <Sep />
      <TB label={t('AutoSumme')} onClick={actions.autoSum}>
        <Sigma className="size-4" />
      </TB>
      <TB label={t('Funktion einfügen')} onClick={actions.functions}>
        <SquareFunction className="size-4" />
      </TB>
      <TB label={t('Suchen und Ersetzen (Strg+F)')} onClick={actions.find}>
        <Search className="size-4" />
      </TB>
    </div>
  );
}

// ---------------------------------------------------------------- formula bar

export function FormulaBar({
  nameBox,
  value,
  editing,
  readOnly,
  onNavigate,
  onStart,
  onChange,
  onKey,
  onFunctions,
  completion,
  hint,
}: {
  nameBox: string;
  value: string;
  editing: boolean;
  readOnly: boolean;
  onNavigate: (ref: string) => void;
  onStart: () => void;
  onChange: (text: string) => void;
  onKey: (e: React.KeyboardEvent<HTMLElement>) => boolean;
  onFunctions: () => void;
  completion: ReactNode;
  hint: ReactNode;
}) {
  const [box, setBox] = useState(nameBox);
  useEffect(() => setBox(nameBox), [nameBox]);
  return (
    <div className="relative flex items-center gap-1 border-b border-zinc-200 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900">
      <input
        className="h-7 w-28 rounded border border-zinc-300 bg-white px-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
        value={box}
        aria-label={t('Namenfeld')}
        onChange={(e) => setBox(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            onNavigate(box);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') setBox(nameBox);
        }}
        onFocus={(e) => e.target.select()}
      />
      <button type="button" className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" title={t('Funktion einfügen')} onMouseDown={(e) => e.preventDefault()} onClick={onFunctions}>
        <SquareFunction className="size-4" />
      </button>
      <div className="relative min-w-0 flex-1">
        <input
          data-formula-bar=""
          className={cn('h-7 w-full rounded border bg-white px-2 font-mono text-[13px] dark:bg-zinc-950', editing ? 'border-accent-500' : 'border-zinc-300 dark:border-zinc-700')}
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          aria-label={t('Bearbeitungsleiste')}
          onFocus={() => !readOnly && onStart()}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (onKey(e)) e.preventDefault();
          }}
        />
        {completion}
      </div>
      {hint && <div className="pointer-events-none absolute top-full left-40 z-50 mt-1 max-w-xl rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-600 shadow dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">{hint}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- function completion

export interface Completion {
  items: S.FunctionInfo[];
  index: number;
  token: string;
}

const ALL_FUNCTIONS = S.listFunctions();

export function computeCompletion(edit: EditState | null): { items: S.FunctionInfo[]; token: string } {
  if (!edit || !edit.text.startsWith('=')) return { items: [], token: '' };
  const m = /(?:^=|[=(,;+\-*/^&<>\s])([A-Za-zÄÖÜäöüß][A-Za-z0-9_.ÄÖÜäöüß]*)$/.exec(edit.text);
  if (!m) return { items: [], token: '' };
  const token = m[1]!.toUpperCase();
  if (token.length < 1) return { items: [], token: '' };
  const items = ALL_FUNCTIONS.filter((f) => f.name.startsWith(token) || f.germanName?.startsWith(token)).slice(0, 8);
  if (items.length === 1 && (items[0]!.name === token || items[0]!.germanName === token)) return { items: [], token };
  return { items, token: m[1]! };
}

export function CompletionList({ completion, onPick }: { completion: Completion; onPick: (f: S.FunctionInfo) => void }) {
  if (!completion.items.length) return null;
  return (
    <div className="absolute top-full left-0 z-50 mt-1 w-96 overflow-hidden rounded-lg border border-zinc-200 bg-white py-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
      {completion.items.map((f, i) => {
        const useGerman = !!f.germanName && f.germanName.startsWith(completion.token.toUpperCase()) && !f.name.startsWith(completion.token.toUpperCase());
        return (
          <button
            key={f.name}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(f);
            }}
            className={cn('block w-full px-3 py-1 text-left', i === completion.index ? 'bg-accent-50 dark:bg-accent-900/30' : '')}
          >
            <div className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {useGerman ? f.germanName : f.name}
              {f.germanName && !useGerman && <span className="ml-2 font-normal text-zinc-400">{f.germanName}</span>}
            </div>
            <div className="truncate text-xs text-zinc-500">{f.description}</div>
          </button>
        );
      })}
    </div>
  );
}

/** Signature of the innermost function call that is still open before the end of the text. */
export function signatureHint(text: string): ReactNode {
  if (!text.startsWith('=')) return null;
  const stack: string[] = [];
  let inStr = false;
  let ident = '';
  for (const ch of text.slice(1)) {
    if (ch === '"') {
      inStr = !inStr;
      ident = '';
      continue;
    }
    if (inStr) continue;
    if (/[A-Za-z0-9_.ÄÖÜäöüß]/.test(ch)) {
      ident += ch;
      continue;
    }
    if (ch === '(') stack.push(ident);
    else if (ch === ')') stack.pop();
    ident = '';
  }
  const name = stack[stack.length - 1];
  if (!name) return null;
  const canonical = S.resolveFunctionName(name);
  const f = ALL_FUNCTIONS.find((x) => x.name === canonical);
  if (!f) return null;
  return (
    <span>
      <span className="font-mono font-semibold">
        {name.toUpperCase()}({f.args})
      </span>{' '}
      – {f.description}
    </span>
  );
}

// ---------------------------------------------------------------- sheet tabs & status bar

export function SheetTabs({
  sheets,
  activeId,
  readOnly,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onDuplicate,
  onMove,
  onColor,
}: {
  sheets: S.SheetData[];
  activeId: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onMove: (id: string, index: number) => void;
  onColor: (id: string, color: string | null) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const items: MenuItem[] = menu
    ? (() => {
        const idx = sheets.findIndex((s) => s.id === menu.id);
        return [
          {
            label: t('Umbenennen'),
            onClick: () => {
              setRenaming(menu.id);
              setName(sheets[idx]!.name);
            },
          },
          { label: t('Duplizieren'), onClick: () => onDuplicate(menu.id) },
          { label: t('Nach links verschieben'), disabled: idx === 0, onClick: () => onMove(menu.id, idx - 1) },
          { label: t('Nach rechts verschieben'), disabled: idx === sheets.length - 1, onClick: () => onMove(menu.id, idx + 1) },
          { separator: true, label: '' },
          ...['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6'].map((c) => ({
            label: (
              <span className="flex items-center gap-2">
                <span className="size-3 rounded-sm" style={{ background: c }} /> {t('Farbe')}
              </span>
            ),
            onClick: () => onColor(menu.id, c),
          })),
          { label: t('Farbe entfernen'), onClick: () => onColor(menu.id, null) },
          { separator: true, label: '' },
          { label: t('Löschen'), danger: true, disabled: sheets.length <= 1, icon: <Trash2 className="size-4" />, onClick: () => onDelete(menu.id) },
        ];
      })()
    : [];
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
      {!readOnly && (
        <IconButton label={t('Tabellenblatt hinzufügen')} onClick={onAdd} className="size-7 shrink-0">
          <Plus className="size-4" />
        </IconButton>
      )}
      {sheets.map((s) =>
        renaming === s.id ? (
          <input
            key={s.id}
            autoFocus
            className="h-7 w-32 rounded border border-accent-500 bg-white px-2 text-xs dark:bg-zinc-950"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (name.trim() && name !== s.name) onRename(s.id, name.trim());
              setRenaming(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setRenaming(null);
            }}
          />
        ) : (
          <button
            key={s.id}
            type="button"
            data-sheet-tab={s.id}
            aria-current={s.id === activeId ? 'true' : undefined}
            onClick={() => onSelect(s.id)}
            onDoubleClick={() => {
              if (readOnly) return;
              setRenaming(s.id);
              setName(s.name);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!readOnly) setMenu({ x: e.clientX, y: e.clientY, id: s.id });
            }}
            className={cn(
              'relative h-7 shrink-0 rounded-md px-3 text-xs font-medium whitespace-nowrap',
              s.id === activeId ? 'bg-white text-accent-700 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-accent-200 dark:ring-zinc-700' : 'text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800',
            )}
          >
            {s.name}
            {s.color && <span className="absolute inset-x-2 bottom-0.5 h-0.5 rounded-full" style={{ background: s.color }} />}
          </button>
        ),
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- dialogs

export function FindDialog({ open, onClose, model, sheet, onSelect, onReplace }: { open: boolean; onClose: () => void; model: S.WorkbookModel; sheet: S.SheetData; onSelect: (r: number, c: number) => void; onReplace: (op: S.Op) => void }) {
  const [query, setQuery] = useState('');
  const [replace, setReplace] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [whole, setWhole] = useState(false);
  const [inFormulas, setInFormulas] = useState(false);
  const [pos, setPos] = useState(-1);
  const matches = useMemo(() => {
    if (!query) return [] as Array<{ r: number; c: number }>;
    const q = matchCase ? query : query.toLowerCase();
    const out: Array<{ r: number; c: number }> = [];
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (!cell.v) continue;
      const [r, c] = S.parseCellKey(key);
      let text = inFormulas && S.isFormulaRaw(cell.v) ? cell.v : model.view(sheet.id, r, c).text;
      if (!matchCase) text = text.toLowerCase();
      if (whole ? text === q : text.includes(q)) out.push({ r, c });
    }
    return out.sort((a, b) => a.r - b.r || a.c - b.c);
  }, [query, matchCase, whole, inFormulas, sheet, model, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = (dir: 1 | -1) => {
    if (!matches.length) return;
    const p = (pos + dir + matches.length) % matches.length;
    setPos(p);
    onSelect(matches[p]!.r, matches[p]!.c);
  };
  const replaceAll = () => {
    const cells: S.CellPatch[] = [];
    const flags = matchCase ? 'g' : 'gi';
    const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    for (const m of matches) {
      const cell = sheet.cells[S.cellKey(m.r, m.c)];
      if (!cell?.v) continue;
      if (S.isFormulaRaw(cell.v) && !inFormulas) continue;
      const text = S.isFormulaRaw(cell.v) ? cell.v : S.rawToEditText(cell.v, model.locale, cell.s?.nf);
      const replaced = whole ? replace : text.replace(re, replace);
      const parsed = S.isFormulaRaw(replaced) ? { raw: replaced } : S.parseUserInput(replaced, model.locale, cell.s?.nf);
      cells.push({ r: m.r, c: m.c, v: parsed.raw || null });
    }
    if (cells.length) onReplace({ t: 'set', sheet: sheet.id, cells });
  };
  return (
    <Modal open={open} onClose={onClose} title={t('Suchen und Ersetzen')} size="sm">
      <div className="space-y-3">
        <Field label={t('Suchen')}>
          {(id) => (
            <Input
              id={id}
              value={query}
              autoFocus
              onChange={(e) => {
                setQuery(e.target.value);
                setPos(-1);
              }}
              onKeyDown={(e) => e.key === 'Enter' && next(e.shiftKey ? -1 : 1)}
            />
          )}
        </Field>
        <Field label={t('Ersetzen durch')}>{(id) => <Input id={id} value={replace} onChange={(e) => setReplace(e.target.value)} />}</Field>
        <div className="flex flex-wrap gap-4">
          <Checkbox label={t('Groß-/Kleinschreibung')} checked={matchCase} onChange={setMatchCase} />
          <Checkbox label={t('Ganzer Zellinhalt')} checked={whole} onChange={setWhole} />
          <Checkbox label={t('In Formeln suchen')} checked={inFormulas} onChange={setInFormulas} />
        </div>
        <div className="text-xs text-zinc-500">{query ? t('{n} Treffer', { n: matches.length }) + (pos >= 0 ? ` · ${pos + 1}/${matches.length}` : '') : ''}</div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" onClick={() => next(-1)} disabled={!matches.length}>
            {t('Zurück')}
          </Button>
          <Button size="sm" onClick={() => next(1)} disabled={!matches.length}>
            {t('Weiter')}
          </Button>
          <Button size="sm" variant="primary" onClick={replaceAll} disabled={!matches.length}>
            {t('Alle ersetzen')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const CATEGORY_LABELS: Record<string, string> = {
  math: 'Mathematik',
  stat: 'Statistik',
  logical: 'Logik',
  text: 'Text',
  date: 'Datum & Zeit',
  lookup: 'Nachschlagen & Verweise',
  info: 'Information',
  finance: 'Finanzen',
};

export function FunctionsDialog({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (name: string) => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const list = ALL_FUNCTIONS.filter((f) => (!cat || f.category === cat) && (!q || f.name.includes(q.toUpperCase()) || f.germanName?.includes(q.toUpperCase()) || f.description.toLowerCase().includes(q.toLowerCase())));
  return (
    <Modal open={open} onClose={onClose} title={t('Funktion einfügen')} size="lg" description={t('{n} Funktionen – deutsche Funktionsnamen (z. B. SUMME, WENN, SVERWEIS) werden ebenfalls erkannt.', { n: ALL_FUNCTIONS.length })}>
      <div className="mb-3 flex gap-2">
        <Input placeholder={t('Suchen …')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <Select className="w-56" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">{t('Alle Kategorien')}</option>
          {Object.entries(CATEGORY_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {t(l)}
            </option>
          ))}
        </Select>
      </div>
      <div className="max-h-[55vh] divide-y divide-zinc-100 overflow-auto rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {list.map((f) => (
          <button
            key={f.name}
            type="button"
            className="block w-full px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
            onClick={() => {
              onInsert(f.name);
              onClose();
            }}
          >
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-semibold">{f.name}</span>
              {f.germanName && <span className="font-mono text-xs text-zinc-500">{f.germanName}</span>}
              <Badge className="ml-auto">{t(CATEGORY_LABELS[f.category] ?? f.category)}</Badge>
            </div>
            <div className="font-mono text-xs text-zinc-500">
              {f.name}({f.args})
            </div>
            <div className="text-xs text-zinc-600 dark:text-zinc-400">{f.description}</div>
          </button>
        ))}
        {!list.length && <EmptyState title={t('Keine Funktion gefunden')} />}
      </div>
    </Modal>
  );
}

interface Share {
  userId: number;
  name: string;
  email: string;
  permission: 'view' | 'edit';
}

export function ShareDialog({ workbookId, visibility, internalAccess, onClose }: { workbookId: number; visibility: 'private' | 'internal'; internalAccess: 'view' | 'edit'; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['shares', workbookId], queryFn: () => api.get<Share[]>(`/api/spreadsheets/${workbookId}/shares`) });
  const [shares, setShares] = useState<Share[] | null>(null);
  const [vis, setVis] = useState(visibility);
  const [internal, setInternal] = useState(internalAccess);
  const list = shares ?? data ?? [];
  const save = useMutation({
    mutationFn: async () => {
      await api.patch(`/api/spreadsheets/${workbookId}`, { visibility: vis, internalAccess: internal });
      await api.put(`/api/spreadsheets/${workbookId}/shares`, { shares: list.map((s) => ({ userId: s.userId, permission: s.permission })) });
    },
    onSuccess: async () => {
      toast.success(t('Freigaben gespeichert.'));
      await qc.invalidateQueries({ queryKey: ['workbook', workbookId] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Freigeben')}
      footer={
        <>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('Speichern')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Sichtbarkeit')}>
            {(id) => (
              <Select id={id} value={vis} onChange={(e) => setVis(e.target.value as typeof vis)}>
                <option value="private">{t('Privat (nur freigegebene Personen)')}</option>
                <option value="internal">{t('Intern (alle Benutzer mit Tabellen-Zugriff)')}</option>
              </Select>
            )}
          </Field>
          {vis === 'internal' && (
            <Field label={t('Rechte für alle')}>
              {(id) => (
                <Select id={id} value={internal} onChange={(e) => setInternal(e.target.value as typeof internal)}>
                  <option value="view">{t('Lesen')}</option>
                  <option value="edit">{t('Bearbeiten')}</option>
                </Select>
              )}
            </Field>
          )}
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">{t('Personen')}</div>
          <AsyncSelect
            url="/api/users/lookup"
            map={userOption as never}
            value={null}
            placeholder={t('Person hinzufügen …')}
            onChange={(id, opt) => {
              if (!id || !opt || list.some((s) => s.userId === id)) return;
              setShares([...list, { userId: id, name: opt.label, email: opt.hint ?? '', permission: 'edit' }]);
            }}
          />
          {isLoading ? (
            <Spinner className="mt-3" />
          ) : (
            <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
              {list.map((s) => (
                <li key={s.userId} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="text-xs text-zinc-500">{s.email}</div>
                  </div>
                  <Select className="w-32" value={s.permission} onChange={(e) => setShares(list.map((x) => (x.userId === s.userId ? { ...x, permission: e.target.value as Share['permission'] } : x)))}>
                    <option value="view">{t('Lesen')}</option>
                    <option value="edit">{t('Bearbeiten')}</option>
                  </Select>
                  <IconButton label={t('Entfernen')} onClick={() => setShares(list.filter((x) => x.userId !== s.userId))}>
                    <Trash2 className="size-4" />
                  </IconButton>
                </li>
              ))}
              {!list.length && <li className="py-2 text-sm text-zinc-500">{t('Noch keine Personen freigegeben.')}</li>}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

interface Snapshot {
  id: number;
  name: string;
  version: number;
  createdAt: string;
  createdByName: string | null;
}

export function VersionsDialog({ workbookId, canEdit, isOwner, onClose }: { workbookId: number; canEdit: boolean; isOwner: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const key = ['snapshots', workbookId];
  const { data = [], isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<Snapshot[]>(`/api/spreadsheets/${workbookId}/snapshots`) });
  const create = useMutation({
    mutationFn: () => api.post(`/api/spreadsheets/${workbookId}/snapshots`, { name: name || undefined }),
    onSuccess: async () => {
      setName('');
      toast.success(t('Version gespeichert.'));
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={t('Versionen')} description={t('Speichern Sie Zwischenstände und stellen Sie frühere Versionen wieder her.')}>
      {canEdit && (
        <div className="mb-4 flex gap-2">
          <Input placeholder={t('Name der Version (optional)')} value={name} onChange={(e) => setName(e.target.value)} />
          <Button variant="primary" icon={<History className="size-4" />} loading={create.isPending} onClick={() => create.mutate()}>
            {t('Speichern')}
          </Button>
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : data.length === 0 ? (
        <EmptyState title={t('Noch keine Versionen gespeichert')} />
      ) : (
        <ul className="max-h-96 divide-y divide-zinc-100 overflow-auto dark:divide-zinc-800">
          {data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{s.name}</div>
                <div className="text-xs text-zinc-500">
                  {fmtDateTime(s.createdAt)} {s.createdByName && `· ${s.createdByName}`}
                </div>
              </div>
              {canEdit && (
                <Button
                  size="xs"
                  onClick={async () => {
                    if (!(await confirm({ title: t('Version wiederherstellen?'), message: t('Der aktuelle Stand wird vorher automatisch als Version gesichert.'), confirmLabel: t('Wiederherstellen') }))) return;
                    try {
                      await api.post(`/api/spreadsheets/${workbookId}/snapshots/${s.id}/restore`);
                      toast.success(t('Version wiederhergestellt.'));
                      await qc.invalidateQueries({ queryKey: key });
                      onClose();
                    } catch (e) {
                      toast.error(e);
                    }
                  }}
                >
                  {t('Wiederherstellen')}
                </Button>
              )}
              {isOwner && (
                <IconButton
                  label={t('Löschen')}
                  onClick={async () => {
                    await api.delete(`/api/spreadsheets/${workbookId}/snapshots/${s.id}`).catch((e) => toast.error(e));
                    await qc.invalidateQueries({ queryKey: key });
                  }}
                >
                  <Trash2 className="size-4" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
