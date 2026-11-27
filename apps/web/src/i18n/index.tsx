/**
 * Minimal gettext-style i18n: German texts are the keys, other languages map
 * them in a dictionary. Missing translations fall back to German.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { EN } from './en';

export type Locale = 'de' | 'en';

let current: Locale = 'de';

export function getLocale(): Locale {
  return current;
}

export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  let s = current === 'en' ? (EN[text] ?? text) : text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  return s;
}

interface I18nValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: typeof t;
}

const Ctx = createContext<I18nValue>({ locale: 'de', setLocale: () => {}, t });

function detect(): Locale {
  const stored = localStorage.getItem('lewnet.locale');
  if (stored === 'de' || stored === 'en') return stored;
  return navigator.language?.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export function I18nProvider({ children }: { children: (locale: Locale) => ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    current = detect();
    document.documentElement.lang = current;
    return current;
  });
  const value = useMemo<I18nValue>(
    () => ({
      locale,
      t,
      setLocale: (l: Locale) => {
        if (l === current) return;
        current = l;
        localStorage.setItem('lewnet.locale', l);
        document.documentElement.lang = l;
        setLocaleState(l);
      },
    }),
    [locale],
  );
  return <Ctx.Provider value={value}>{children(locale)}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(Ctx);
}
