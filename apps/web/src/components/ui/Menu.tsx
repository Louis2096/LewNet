import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  shortcut?: string;
  separator?: boolean;
}

/** Dropdown menu anchored to a trigger element. */
export function Menu({ trigger, items, align = 'right', className }: { trigger: (props: { onClick: () => void; open: boolean }) => ReactNode; items: MenuItem[]; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className={cn('relative inline-block', className)}>
      {trigger({ onClick: () => setOpen((o) => !o), open })}
      {open && (
        <div
          className={cn(
            'animate-fade-in absolute z-40 mt-1 min-w-48 overflow-hidden rounded-lg border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900',
            align === 'right' ? 'right-0' : 'left-0',
          )}
          role="menu"
        >
          <MenuList items={items} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  return (
    <>
      {items
        .filter((i) => !i.hidden)
        .map((item, idx) =>
          item.separator ? (
            <div key={idx} className="my-1 border-t border-zinc-200 dark:border-zinc-700" />
          ) : (
            <button
              key={idx}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              // keep focus where it was (e.g. the spreadsheet grid) – the menu closes on click anyway
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onDone();
                item.onClick?.();
              }}
              className={cn(
                'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm disabled:opacity-40',
                item.danger ? 'text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40' : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800',
              )}
            >
              <span className="flex size-4 items-center justify-center">{item.icon}</span>
              <span className="flex-1">{item.label}</span>
              {item.shortcut && <span className="text-xs text-zinc-400">{item.shortcut}</span>}
            </button>
          ),
        )}
    </>
  );
}

/** Context menu at the given screen position. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
  }, [x, y]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="fixed z-50 min-w-56 rounded-lg border border-zinc-200 bg-white py-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900" style={{ left: pos.x, top: pos.y }} role="menu">
      <MenuList items={items} onDone={onClose} />
    </div>,
    document.body,
  );
}
