import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { RecordList } from '../src/ui/routes/records/list';
import {
  detail,
  listRecords,
  matches,
  type Summary,
} from '../src/ui/routes/records/calls';
import { found, shown } from '../src/ui/routes/records/rows';
import { words } from '../src/ui/routes/records/words';

const row = (id: string): Summary => ({
  id,
  title: 'Same name',
  collectionId: 'fruit',
  updatedAt: 1,
});

test('search keeps list order, putting exact accents first without repeating a row', () => {
  const records = ['a', 'b', 'c', 'd', 'e'].map(row);
  expect(
    found(records, {
      ids: ['d', 'gone', 'c', 'b', 'a', 'd'],
      exact: ['d', 'b', 'e'],
    }).map(({ id }) => id)
  ).toEqual(['b', 'd', 'a', 'c']);
  expect(found(records, { ids: [], exact: [] })).toEqual([]);
  expect(records.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e']);
});

test('a detail preserves zero, false, missing values and plain text', () => {
  for (const { yes, no } of Object.values(words)) {
    expect(shown(false, yes, no)).toBe(no);
    expect(shown(true, yes, no)).toBe(yes);
    expect(shown(0, yes, no)).toBe('0');
    expect(shown(null, yes, no)).toBe('—');
    expect(shown('Ổi\nLê', yes, no)).toBe('Ổi\nLê');
  }
});

test('Records sends no project, uses only native calls and propagates refusals', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const calls: unknown[] = [];
  let cancelled = false;
  const side = {
    async call(name: string, value: object) {
      calls.push([name, value]);
      if (cancelled) return { ok: true, value: { code: 'cancelled' } };
      return { ok: false, why: 'failed' };
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { tuturuuu: side },
  });
  try {
    await expect(listRecords()).rejects.toThrow();
    await expect(matches('Ổi')).rejects.toThrow();
    await expect(detail('a')).rejects.toThrow();
    expect(calls).toEqual([
      ['records.list', {}],
      ['records.matches', { q: 'Ổi' }],
      ['records.detail', { id: 'a' }],
    ]);
    cancelled = true;
    await expect(listRecords()).rejects.toThrow();
    await expect(matches('Ổi')).rejects.toThrow();
    await expect(detail('a')).rejects.toThrow();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('only the first page is drawn, with a plain title and no active content', () => {
  const pretend = {
    document: { documentElement: {} },
    navigator: { language: 'en' },
  };
  const before = Object.keys(pretend).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  );
  for (const [name, value] of Object.entries(pretend))
    Object.defineProperty(globalThis, name, { configurable: true, value });
  try {
    const records = Array.from({ length: 51 }, (_, i) => row(String(i)));
    records[0]!.title = '<img src="https://example.invalid/fruit">';
    records[50]!.title = 'On the next page';
    const html = renderToStaticMarkup(
      <I18nProvider>
        <RecordList
          catalogue={{ collections: [], records }}
          q=""
          fail={() => {
            throw new Error('Unexpected read');
          }}
        />
      </I18nProvider>
    );
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('On the next page');
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(50);
    expect(html).toContain('1–50 / 51');
  } finally {
    for (const [name, own] of before)
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
  }
});
