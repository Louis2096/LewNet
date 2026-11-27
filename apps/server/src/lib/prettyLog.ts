/**
 * Minimal human-readable formatter for pino's JSON log lines (LOG_PRETTY=true),
 * so development logs are readable without an extra dependency.
 */
const LEVELS: Record<number, [string, string]> = {
  10: ['TRACE', '\x1b[90m'],
  20: ['DEBUG', '\x1b[36m'],
  30: ['INFO ', '\x1b[32m'],
  40: ['WARN ', '\x1b[33m'],
  50: ['ERROR', '\x1b[31m'],
  60: ['FATAL', '\x1b[41m'],
};

export function prettyLogStream(out: NodeJS.WriteStream = process.stdout): { write(line: string): void } {
  const color = !!out.isTTY || !!process.env.FORCE_COLOR;
  return {
    write(line: string) {
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        out.write(line);
        return;
      }
      const [name, c] = LEVELS[Number(o.level)] ?? ['LOG  ', ''];
      const time = new Date(Number(o.time) || Date.now()).toLocaleTimeString('de-DE', { hour12: false });
      const req = o.req as { method?: string; url?: string } | undefined;
      const res = o.res as { statusCode?: number } | undefined;
      let msg = String(o.msg ?? '');
      if (req?.method) msg += ` ${req.method} ${req.url ?? ''}`;
      if (res?.statusCode) msg += ` → ${res.statusCode}${typeof o.responseTime === 'number' ? ` (${Math.round(o.responseTime)} ms)` : ''}`;
      const err = o.err as { stack?: string } | undefined;
      out.write(`${time} ${color ? `${c}${name}\x1b[0m` : name} ${msg}\n${err?.stack ? `${err.stack}\n` : ''}`);
    },
  };
}
