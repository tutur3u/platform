import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import CalendarSettings from '../src/ui/app/settings/calendar';
import ContactsSettings from '../src/ui/app/settings/contacts';
import Notifications from '../src/ui/app/settings/notifications';
import TasksSettings from '../src/ui/app/settings/tasks';
import { I18nProvider } from '../src/ui/i18n';

/** The page before the account has answered. */
const draw = (Page: ComponentType, signedIn: boolean) => {
  const client = new QueryClient();
  for (const key of ['app-choices', 'notices'])
    client.setQueryData([key, 'state'], { signedIn, known: null });
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en', onLine: true },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <Page />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};

for (const [name, Page] of Object.entries({
  Notifications,
  Tasks: TasksSettings,
  Calendar: CalendarSettings,
  Contacts: ContactsSettings,
}))
  test(`${name} keeps a place free for a failure, at its end`, () => {
    const [before, place, ...more] = draw(Page, true).split(
      '<div data-not-loaded=""'
    );
    expect(before).toContain('settings-row');
    expect(more).toEqual([]);
    expect(place).toContain('invisible');
    // Nothing that could move comes after it.
    expect(place).not.toContain('settings-row');
    expect(place?.match(/<p[ >]/g)).toHaveLength(1);
    expect(draw(Page, false)).not.toContain('data-not-loaded');
  });
