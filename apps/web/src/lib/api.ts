export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, string>;
  constructor(status: number, code: string, message: string, details?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

export function buildQuery(params?: Query): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

let onUnauthorized: (() => void) | null = null;
let onPasswordChange: (() => void) | null = null;

export function setAuthHandlers(handlers: { unauthorized: () => void; passwordChange: () => void }): void {
  onUnauthorized = handlers.unauthorized;
  onPasswordChange = handlers.passwordChange;
}

async function request<T>(method: string, url: string, body?: unknown, opts: { raw?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'LewNet', Accept: 'application/json' };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'network', 'Der Server ist nicht erreichbar. Bitte prüfen Sie Ihre Verbindung.');
  }
  if (opts.raw && res.ok) return res as unknown as T;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: Record<string, string> } } | null)?.error;
    const apiErr = new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Fehler ${res.status}`, err?.details);
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized?.();
    if (res.status === 403 && apiErr.code === 'password_change_required') onPasswordChange?.();
    throw apiErr;
  }
  return data as T;
}

export const api = {
  get: <T>(url: string, params?: Query, signal?: AbortSignal) => request<T>('GET', url + buildQuery(params), undefined, { signal }),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  delete: <T>(url: string) => request<T>('DELETE', url),
  upload: <T>(url: string, form: FormData) => request<T>('POST', url, form),
  raw: (url: string) => request<Response>('GET', url, undefined, { raw: true }),
};

/** Downloads a file from an API endpoint (keeps the session cookie). */
export async function download(url: string, fallbackName = 'download'): Promise<void> {
  const res = await api.raw(url);
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]!) : fallbackName;
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.details && Object.keys(e.details).length) {
      const first = Object.values(e.details)[0];
      return e.message === 'Bitte prüfen Sie Ihre Eingaben.' && first ? `${e.message} ${first}` : e.message;
    }
    return e.message;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}
