import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { renderToString } from 'react-dom/server';
import LockPage from '../src/ui/app/settings/lock';
import { lockQuery } from '../src/ui/app/settings/mac-api';
import { en, vi } from '../src/ui/app/texts/frame';
import { I18nProvider } from '../src/ui/i18n';

/** The card with the switch, as the app draws it for this state of the lock. */
function draw(on: boolean, language: string) {
  const client = new QueryClient();
  client.setQueryData(lockQuery.queryKey, { on, after: 15, hasTouchId: true });
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    const html = renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <LockPage />
        </QueryClientProvider>
      </I18nProvider>
    );
    const { document } = parseHTML(`<html><body>${html}</body></html>`);
    const card = document.querySelector('[data-slot="settings-card"]');
    if (!card) throw new Error('The page has no card');
    return card;
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

for (const [language, words] of [
  ['en', en],
  ['vi', vi],
] as const) {
  test(`with the lock off, only its switch is there (${language})`, () => {
    const card = draw(false, language);
    // Anything else in the card would leave a line or a gap.
    expect(card.childNodes.length).toBe(1);
    expect(card.textContent).toContain(words['lock.on']);
    expect(card.textContent).not.toContain(words['lock.after']);
    expect(card.textContent).not.toContain(words['lock.nowHint']);
    expect(card.querySelectorAll('button').length).toBe(1);
    expect(
      card.querySelector('[role="switch"]')?.getAttribute('aria-checked')
    ).toBe('false');
  });

  test(`with the lock on, all three rows are there (${language})`, () => {
    const card = draw(true, language);
    expect(card.childNodes.length).toBe(3);
    for (const name of ['lock.on', 'lock.after', 'lock.nowHint'] as const)
      expect(card.textContent).toContain(words[name]);
    expect(card.querySelectorAll('button:not([disabled])').length).toBe(3);
  });
}
