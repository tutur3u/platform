import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { renderToString } from 'react-dom/server';
import { APP_IDS } from '../../src/shared/apps/list';
import { type AppLanguage, appName } from '../../src/shared/apps/words';
import type { AppFacts } from '../../src/shared/settings';
import { settingsAt } from '../src/ui/app/settings/list';
import { factsQuery } from '../src/ui/app/settings/mac-api';
import Storage from '../src/ui/app/settings/storage';
import Sync from '../src/ui/app/settings/sync';
import { en, vi } from '../src/ui/app/texts/storage';
import { I18nProvider } from '../src/ui/i18n';

const draw = (
  facts: Partial<AppFacts>,
  language = 'en',
  Page: typeof Storage | typeof Sync = Storage
) => {
  const client = new QueryClient();
  client.setQueryData(factsQuery.queryKey, {
    ...{
      signedIn: true,
      isHere: false,
      isOffline: false,
      hasLumen: true,
      hasEngine: true,
      apps: ['tasks', 'notes', 'chat', 'tools', 'habits', 'track', 'vision'],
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
const count = (html: string, text: string) => html.split(text).length - 1;

// Git is hidden in the app directory and storage. Count only visible apps,
// and verify every label so a duplicate cannot hide a missing entry.
function expectApps(html: string, language: AppLanguage, hasLumen: boolean) {
  const expected = APP_IDS.filter(
    (app) => app !== 'git' && (hasLumen || app !== 'lumen')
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
    // Calendar, Notes and Chat are in both places, Lumen, Tasks, Habits and
    // Track only here.
    expect(html).toContain(words['storage.both']);
    expect(count(html, words['storage.says.here'])).toBe(7);
    for (const app of ['habits', 'track'] as const) {
      const row = html
        .split('</li>')
        .find((line) => line.includes('>' + appName(app, language) + '</p>'));
      expect(row).toContain(words['storage.says.here']);
      expect(row).not.toContain(words['storage.says.account']);
    }
    expect(count(html, words['storage.says.inLumen'])).toBe(1);
  }
});

test('Offline mode is a switch that says what is so, with one sentence', () => {
  for (const isOffline of [true, false]) {
    const { document } = parseHTML(
      `<html><body>${draw({ isOffline }, 'en', Sync)}</body></html>`
    );
    const part = document.getElementById('sync-offline');
    const [turn, ...others] = part?.querySelectorAll('[role=switch]') ?? [];
    expect(others).toEqual([]);
    expect(turn?.getAttribute('aria-label')).toBe('Offline mode');
    expect(turn?.getAttribute('aria-checked')).toBe(String(isOffline));
    expect(part?.textContent).toBe(
      en['storage.offlineMode'] + en['storage.offlineHint']
    );
  }
});

test('Habits and Track have no storage entry without their local pages', () => {
  const html = draw({ apps: ['notes', 'chat', 'tools'] });
  for (const app of ['habits', 'track'] as const)
    expect(html).not.toContain('>' + appName(app, 'en') + '</p>');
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

test('Settings has both pages on every Mac', () => {
  const has = { lumen: false, lock: false };
  for (const id of ['sync', 'storage'])
    expect(settingsAt(has, id)?.id).toBe(id);
});
