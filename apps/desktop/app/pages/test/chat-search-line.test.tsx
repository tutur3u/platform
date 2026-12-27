import { afterAll, beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { SearchLine } from '../src/ui/routes/chat/search-line';
import type { Search } from '../src/ui/routes/chat/types';

const before = {
  document: globalThis.document,
  language: Object.getOwnPropertyDescriptor(navigator, 'language'),
};
beforeAll(() => {
  globalThis.document = { documentElement: {} } as Document;
  Object.defineProperty(navigator, 'language', {
    value: 'en',
    configurable: true,
  });
});
afterAll(() => {
  globalThis.document = before.document;
  if (before.language)
    Object.defineProperty(navigator, 'language', before.language);
  else Reflect.deleteProperty(navigator, 'language');
});

const shown = (search: Search) =>
  renderToStaticMarkup(
    <I18nProvider>
      <SearchLine search={search} />
    </I18nProvider>
  );
const cases: [Search, string][] = [
  [{ place: 'cloud', who: 'Google' }, 'your question goes to Google.'],
  [
    { place: 'network' },
    'your question goes to another computer in your network.',
  ],
  [{ place: 'unknown' }, 'your question may go through the internet.'],
  [{ place: 'unsure' }, 'your question may go to another computer.'],
];

for (const [search, words] of cases)
  test(`the line about a search is whole in a narrow window: ${search.place}`, () => {
    const html = shown(search);
    expect(html).toContain(words);
    expect(html).toContain('break-words');
    expect(html).not.toMatch(/truncate|line-clamp|nowrap|overflow-hidden/);
  });

test('a search on this Mac needs no line of its own', () => {
  expect(shown({ place: 'device' })).toBe('');
});
