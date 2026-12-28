import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { factsQuery } from '../src/ui/app/settings/mac-api';
import { I18nProvider } from '../src/ui/i18n';

/** A part of "What's new" as HTML, in an app where these apps have a page. */
export function drawNews(
  part: ReactNode,
  language = 'en',
  apps: readonly string[] = []
) {
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  const client = new QueryClient();
  client.setQueryData<unknown>(factsQuery.queryKey, { apps });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>{part}</QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}
