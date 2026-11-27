import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  message: ReactNode;
}

interface ToastApi {
  success(message: ReactNode): void;
  error(e: unknown): void;
  info(message: ReactNode): void;
}

const Ctx = createContext<ToastApi>({ success: () => {}, error: () => {}, info: () => {} });

let counter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const remove = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (kind: ToastKind, message: ReactNode) => {
      const id = ++counter;
      setToasts((ts) => [...ts.slice(-4), { id, kind, message }]);
      setTimeout(() => remove(id), kind === 'error' ? 7000 : 3500);
    },
    [remove],
  );
  const [api] = useState<ToastApi>(() => ({
    success: (m) => push('success', m),
    error: (e) => push('error', typeof e === 'string' ? e : errorMessage(e)),
    info: (m) => push('info', m),
  }));
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-full max-w-sm flex-col gap-2" aria-live="polite">
        {toasts.map((x) => (
          <div
            key={x.id}
            className={cn(
              'animate-fade-in pointer-events-auto flex items-start gap-3 rounded-lg border bg-white px-4 py-3 text-sm shadow-lg dark:bg-zinc-900',
              x.kind === 'error' ? 'border-red-200 dark:border-red-900' : 'border-zinc-200 dark:border-zinc-800',
            )}
          >
            {x.kind === 'success' && <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />}
            {x.kind === 'error' && <XCircle className="mt-0.5 size-4 shrink-0 text-red-600" />}
            {x.kind === 'info' && <Info className="mt-0.5 size-4 shrink-0 text-accent-600" />}
            <div className="min-w-0 flex-1 text-zinc-800 dark:text-zinc-200">{x.message}</div>
            <button type="button" onClick={() => remove(x.id)} className="text-zinc-400 hover:text-zinc-700" aria-label="Schließen">
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(Ctx);
}
