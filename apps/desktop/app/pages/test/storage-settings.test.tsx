import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { renderToString } from 'react-dom/server';
import { APP_IDS } from '../../src/shared/apps/list';
import { isHidden } from '../../src/shared/apps/native-availability';
import { type AppLanguage, appName } from '../../src/shared/apps/words';
import type { AppFacts } from '../../src/shared/settings';
import { settingsAt } from '../src/ui/app/settings/list';
import { factsQuery } from '../src/ui/app/settings/mac-api';
import Storage from '../src/ui/app/settings/storage';
import { en, vi } from '../src/ui/app/texts/storage';
import { I18nProvider } from '../src/ui/i18n';

const draw = (facts: Partial<AppFacts>, language = 'en') => {
  const client = new QueryClient();
  client.setQueryData(factsQuery.queryKey, {
    ...{
      signedIn: true,
      isHere: false,
      hasLumen: true,
      hasEngine: true,
      apps: ['notes', 'chat', 'tools', 'habits', 'vision'],
    },
    ...facts,
  } as AppFacts);
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <Storage />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};
const count = (html: string, text: string) => html.split(text).length - 1;

// Hidden apps are in neither the app directory nor storage. Count only visible
// apps, and verify every label so a duplicate cannot hide a missing entry.
function expectApps(html: string, language: AppLanguage, hasLumen: boolean) {
  const expected = APP_IDS.filter(
    (app) => !isHidden(app) && (hasLumen || app !== 'lumen')
  ).map((app) => appName(app, language));
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const rows = [...document.querySelectorAll('li')];
  expect(rows).toHaveLength(expected.length);
  expect(rows.map((row) => row.querySelector('p')?.textContent).sort()).toEqual(
    expected.sort()
  );
}

test('the page has one entry for each app, and says each thing once', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({}, language);
    expectApps(html, language, true);
    // Words alone: a badge beside them would say the same again.
    expect(html).not.toContain('data-slot="badge"');
    expect(html).not.toMatch(/>\s*(Needs internet|Cần có mạng)\s*</);
    expect(html).toContain(words['storage.says.web']);
    expect(html).toContain(words['storage.says.questions']);
    // Tasks, Calendar, Notes and Chat are in both places, Lumen only here.
    expect(html).toContain(words['storage.both']);
    const here = isHidden('vision') ? 5 : 6;
    expect(count(html, words['storage.says.here'])).toBe(here);
    const row = html.split('</li>').find((line) =>
      line.includes('>' + appName('habits', language) + '</p>')
    );
    expect(row).toContain(words['storage.says.here']);
    expect(row).not.toContain(words['storage.says.account']);
    expect(count(html, words['storage.says.inLumen'])).toBe(1);
  }
});

test('Habits has no storage entry without its local page', () => {
  const html = draw({ apps: ['notes', 'chat', 'tools'] });
  expect(html).not.toContain('>' + appName('habits', 'en') + '</p>');
});

test('without an account no app is in two places', () => {
  const html = draw({ signedIn: false, isHere: true });
  expectApps(html, 'en', true);
  expect(html).not.toContain(en['storage.both']);
  expect(html).not.toContain(en['storage.says.account']);
});

test('native Chat keeps its storage and AI notice without a Lumen window', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    for (const signedIn of [true, false]) {
      const html = draw(
        { hasLumen: false, hasEngine: true, signedIn },
        language
      );
      expectApps(html, language, false);
      expect(count(html, words['storage.says.inLumen'])).toBe(1);
      expect(count(html, words['storage.says.questions'])).toBe(1);
      const chat = html
        .split('</li>')
        .find((row) => row.includes(words['storage.says.inLumen']));
      expect(chat).toContain('id="storage-chat"');
      expect(chat).toContain(words['storage.says.questions']);
    }
  }
});

test('without an engine there is no local AI storage notice', () => {
  const html = draw({
    hasLumen: false,
    hasEngine: false,
    signedIn: false,
    isHere: true,
  });
  expectApps(html, 'en', false);
  expect(html).not.toContain(en['storage.says.questions']);
});

test('Settings has the page on every Mac', () => {
  const has = { lumen: false, lock: false };
  expect(settingsAt(has, 'storage')?.id).toBe('storage');
});
