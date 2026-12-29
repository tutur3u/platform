import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import {
  type Draft,
  isTouched,
  recordDraft,
} from '../src/ui/routes/records/draft';
import { LostDraft } from '../src/ui/routes/records/form';
import {
  changesOf,
  idsIn,
  problemsIn,
  valueIn,
} from '../src/ui/routes/records/rows';
import { words, wordsFor } from '../src/ui/routes/records/words';
import type { Collection } from '../src/ui/types';

const fruit = {
  ...{ id: 'fruit', name: 'Fruit', kind: 'dataset', count: 1 },
  ...{ createdAt: 1, updatedAt: 1 },
  fields: [
    { key: 'title', type: 'text', label: 'Name' },
    { key: 'weight', type: 'number', label: 'Weight' },
    { key: 'ripe', type: 'boolean', label: 'Ripe' },
    { key: 'note', type: 'longtext', label: 'Note' },
  ],
} as unknown as Collection;
const draft = (typed: Draft['typed'], base: Draft['base'] = {}): Draft => ({
  ...{ collectionId: 'fruit', id: 'a' },
  ...{ base, typed },
});

test('only fields with another value are sent, as their own kind', () => {
  const base = { title: 'Ổi', weight: 3, ripe: false, note: null };
  expect(
    changesOf(fruit, draft({ title: 'Ổi', weight: '3', note: ' ' }, base))
  ).toEqual({});
  expect(
    changesOf(fruit, draft({ title: 'Lê', weight: '1,5', ripe: true }, base))
  ).toEqual({ title: 'Lê', weight: 1.5, ripe: true });
  // Emptied on purpose, which is a change too.
  expect(changesOf(fruit, draft({ weight: '' }, base))).toEqual({
    weight: null,
  });
});

test('the first field is needed, and a number has to be one', () => {
  const problems = (typed: Draft['typed'], base?: Draft['base']) =>
    problemsIn(fruit, draft(typed, base)).map(({ field, is }) => [
      field.key,
      is,
    ]);
  expect(problems({})).toEqual([['title', 'isNeeded']]);
  expect(problems({ title: ' ' }, { title: 'Ổi' })).toEqual([
    ['title', 'isNeeded'],
  ]);
  expect(problems({ title: 'a', weight: '1.000,5' })).toEqual([
    ['weight', 'noNumber'],
  ]);
  expect(problems({ title: 'a', weight: '-0,5' })).toEqual([]);
});

test('an emptied field shows nothing, and not what stood there before', () => {
  expect(valueIn(draft({ title: null }, { title: 'Ổi' }), 'title')).toBeNull();
  expect(valueIn(draft({}, { title: 'Ổi' }), 'title')).toBe('Ổi');
  expect(idsIn('a,b')).toEqual(['a', 'b']);
  expect(idsIn(null)).toEqual([]);
});

test('a lock keeps what was typed, and another account ends it', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let clear: (reason?: 'account') => void = () => {};
  let save = async () => true;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      tuturuuu: {
        onClear: (run: typeof clear) => {
          clear = run;
          return () => {};
        },
        onSave: (run: typeof save) => {
          save = run;
          return () => {};
        },
      },
    },
  });
  try {
    const typed = draft({ title: 'Lê' });
    recordDraft.keep(typed);
    // The app asks before it closes, or opens another project, with it.
    expect(await save()).toBe(false);
    clear();
    expect(recordDraft.kept()).toBe(typed);
    clear('account');
    expect(recordDraft.kept()).toBeNull();
    expect(await save()).toBe(true);
    expect(isTouched(draft({}))).toBe(false);
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('every code has a sentence in both languages', () => {
  expect(Object.keys(words.vi).sort()).toEqual(Object.keys(words.en).sort());
  for (const language of ['en', 'vi'] as const) {
    expect(wordsFor('record_changed', language)).toBe(
      words[language].record_changed
    );
    expect(wordsFor('something_new', language)).toBe(words[language].notDone);
  }
});

test('what was typed for a collection that is gone is shown and can be dropped', () => {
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
    const html = renderToStaticMarkup(
      <I18nProvider>
        <LostDraft
          draft={draft({ title: '<b>Lê</b>', ripe: true })}
          onDiscard={() => {}}
        />
      </I18nProvider>
    );
    expect(html).toContain(words.en.lost);
    expect(html).toContain('&lt;b&gt;Lê&lt;/b&gt;');
    expect(html).toContain(words.en.yes);
    expect(html).toContain(words.en.discard);
  } finally {
    for (const [name, own] of before)
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
  }
});
