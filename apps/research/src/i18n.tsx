import { createContext, type ReactNode, useContext } from 'react';
import type { ResearchLocale } from '../cloudflare/routing';
import en from '../messages/en.json';
import vi from '../messages/vi.json';

export type ResearchMessages = typeof en;

const bundles: Record<ResearchLocale, ResearchMessages> = { en, vi };

export function researchMessages(locale: ResearchLocale): ResearchMessages {
  return bundles[locale];
}

/** Fills `{name}` placeholders; numbers use the locale's grouping. */
export function format(
  locale: ResearchLocale,
  template: string,
  values: Record<string, number | string>
): string {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = values[key];
    if (value === undefined) return match;
    return typeof value === 'number'
      ? new Intl.NumberFormat(locale).format(value)
      : value;
  });
}

interface CopyContext {
  locale: ResearchLocale;
  m: ResearchMessages;
  f: (template: string, values: Record<string, number | string>) => string;
}

const Context = createContext<CopyContext | null>(null);

export function I18nProvider({
  locale,
  children,
}: {
  locale: ResearchLocale;
  children: ReactNode;
}) {
  return (
    <Context.Provider
      value={{
        locale,
        m: researchMessages(locale),
        f: (template, values) => format(locale, template, values),
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function useCopy(): CopyContext {
  const value = useContext(Context);
  if (!value) throw new Error('useCopy must render inside I18nProvider');
  return value;
}
