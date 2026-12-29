import { afterAll, afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Glob } from 'bun';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { ApiError } from '../src/ui/api';
import { en, vi, wordFor } from '../src/ui/app/texts/remembered';
import { I18nProvider } from '../src/ui/i18n';
import { MemoryPage } from '../src/ui/routes/remembered';
import {
  addMemory,
  bringBack,
  inChatsQuery,
  learnedQuery,
  learningQuery,
  look,
  removeMemory,
  saveMemory,
  type SavedNote,
  savedQuery,
  type Waiting,
  waitingQuery,
} from '../src/ui/routes/remembered/calls';
import { draftOf, isTouched } from '../src/ui/routes/remembered/draft';
import { LearnedUnder } from '../src/ui/routes/remembered/learned';

let heard: [string, object][] = [];
let say: () => OwnAnswer = () => ({ ok: false, why: 'failed' });
const pretend = {
  window: {
    tuturuuu: {
      call: async (name: string, values: object) => {
        heard.push([name, values]);
        return say();
      },
    },
  },
  document: { documentElement: { lang: '' } },
  localStorage: { getItem: () => 'en', setItem() {} },
};
const before = Object.keys(pretend).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
);
for (const [name, value] of Object.entries(pretend))
  Object.defineProperty(globalThis, name, { configurable: true, value });
// All test files share one process.
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
afterEach(() => {
  heard = [];
});

const note = (id: string, more: Partial<SavedNote> = {}): SavedNote => ({
  id,
  title: `Title ${id}`,
  body: `Body ${id}`,
  origin: 'user',
  editedBy: null,
  createdAt: 1,
  updatedAt: 1,
  ...more,
});
const about = {
  turn: 't',
  status: 'proposed',
  stale: false,
  chat: 'Baking',
} as const;
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });
/** The page as it first shows with these answers. */
const shown = (known: QueryClient) =>
  renderToStaticMarkup(
    <I18nProvider>
      <QueryClientProvider client={known}>
        <MemoryPage />
      </QueryClientProvider>
    </I18nProvider>
  );
const filled = (mode: 'off' | 'review', notes = [note('a')]) => {
  const known = client();
  known.setQueryData(savedQuery.queryKey, notes);
  known.setQueryData(learningQuery.queryKey, { mode });
  known.setQueryData(inChatsQuery.queryKey, { recall: true });
  return known;
};

test('each part asks the app once, without any value', async () => {
  say = () => ({ ok: true, value: { value: [] } });
  const known = client();
  await known.fetchQuery(savedQuery);
  await known.fetchQuery(waitingQuery);
  await known.fetchQuery(learningQuery);
  await known.fetchQuery(inChatsQuery);
  expect(heard).toEqual(
    ['saved', 'waiting', 'learning', 'use'].map((name) => [
      `remembered.${name}`,
      {},
    ])
  );
});

test('an error keeps its code, and a plain no is one as well', async () => {
  const codeOf = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error) => (error instanceof ApiError ? error.code : 'another error')
    );
  say = () => ({ ok: true, value: { code: 'workspace_deleted' } });
  expect(await codeOf(client().fetchQuery(savedQuery))).toBe(
    'workspace_deleted'
  );
  say = () => ({ ok: false, why: 'unknown' });
  expect(await codeOf(client().fetchQuery(savedQuery))).toBe('not_done');
});

test('what is remembered is text and never a part of the page', () => {
  const evil = '<img src=x onerror=alert(1)> https://example.com';
  const known = filled('review', [
    note('a', { title: '<b>T</b>', body: evil }),
  ]);
  const items: Waiting[] = [
    { ...about, id: '1', kind: 'fact', text: '<script>1</script>' },
    {
      ...{ ...about, id: '2', kind: 'link', label: '' },
      ...{ from: '<i>From</i>', to: null },
    },
  ];
  known.setQueryData(waitingQuery.queryKey, items);
  const html = shown(known);
  expect(html).toContain('&lt;img src=x');
  expect(html).toContain('&lt;b&gt;T');
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('&lt;i&gt;From');
  expect(html).not.toMatch(/<(?:img|b|i|a|script)[\s/>]/i);
});

test('what waits shows only while chats may teach', () => {
  const items: Waiting[] = [{ ...about, id: '1', kind: 'fact', text: 'Rye' }];
  for (const [mode, isThere] of [
    ['review', true],
    ['off', false],
  ] as const) {
    const known = filled(mode);
    known.setQueryData(waitingQuery.queryKey, items);
    expect(shown(known).includes('Rye')).toBe(isThere);
  }
});

test('a page that only opened offers to add, and asks for nothing', () => {
  const html = shown(filled('review'));
  expect(html).toContain('Title a');
  expect(html).toContain('Add memory');
  // Add and the mode. Edit and Delete come with the opened memory.
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).not.toMatch(/role="switch"|<form/);
  expect(heard.filter(([name]) => !name.startsWith('remembered.'))).toEqual([]);
});

test('each change sends the text and what the page saw', async () => {
  say = () => ({ ok: true, value: { value: null } });
  const text = { title: 'T', body: 'B' };
  expect(await addMemory(text)).toBeNull();
  expect(await saveMemory(note('a', { updatedAt: 7 }), text)).toBeNull();
  expect((await removeMemory(note('a', { updatedAt: 7 }))).code).toBeNull();
  expect(await bringBack('a')).toBeNull();
  expect(heard).toEqual([
    ['remembered.add', text],
    ['remembered.save', { id: 'a', seen: 7, ...text }],
    ['remembered.remove', { id: 'a', seen: 7 }],
    ['remembered.bringBack', { id: 'a' }],
  ]);
  say = () => ({ ok: true, value: { code: 'memory_changed' } });
  expect((await removeMemory(note('a'))).code).toBe('memory_changed');
  say = () => ({ ok: false, why: 'unknown' });
  expect(await addMemory(text)).toBe('unknown');
});

test('each kind can be answered, and a stale one only skipped', () => {
  const known = filled('review');
  const lan = { id: 'r1', title: 'Lan' };
  const items: Waiting[] = [
    { ...about, id: '1', kind: 'fact', text: 'Rye' },
    { ...about, id: '2', kind: 'clarify', text: 'Lan', options: [lan] },
    { ...about, id: '3', kind: 'concept', text: 'Oven', stale: true },
  ];
  known.setQueryData(waitingQuery.queryKey, items);
  const html = shown(known);
  for (const word of ['Save', 'Edit', 'None of these'])
    expect(html).toContain(`>${word}</button>`);
  expect(html.match(/>Skip<\/button>/g)).toHaveLength(2);
  expect(html).not.toContain('>Create</button>');
});

test('under an answer, off shows only what was kept, with its Undo', () => {
  const item = { ...about, kind: 'fact', text: 'Rye' } as const;
  const under = (mode: 'off' | 'review') => {
    const known = client();
    known.setQueryData(learnedQuery('t').queryKey, {
      mode,
      items: [
        { ...item, id: '1' },
        { ...item, id: '2', status: 'auto' },
      ],
    });
    return renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={known}>
          <LearnedUnder turn="t" />
        </QueryClientProvider>
      </I18nProvider>
    );
  };
  expect(under('review')).toContain('>Skip</button>');
  expect(under('off')).not.toContain('>Skip</button>');
  expect(under('off')).toContain('>Undo</button>');
});

test('a look fills in what the question offered', async () => {
  const known = client();
  const found = { mode: 'review', items: [] };
  say = () => ({ ok: true, value: { value: found } });
  await look(known, 'c', 't');
  expect(heard).toEqual([['remembered.look', { chat: 'c', turn: 't' }]]);
  expect(known.getQueryData<unknown>(learnedQuery('t').queryKey)).toEqual(
    found
  );
  say = () => ({ ok: true, value: { code: 'offline' } });
  await look(known, 'c', 'u');
  expect(known.getQueryData(learnedQuery('u').queryKey)).toBeUndefined();
});

test('a draft is unsaved only while it differs', () => {
  const of = note('a');
  expect(isTouched(draftOf(null))).toBe(false);
  expect(isTouched(draftOf(of))).toBe(false);
  expect(isTouched({ ...draftOf(of), body: '' })).toBe(true);
  expect(wordFor('studio_full')).toBe('studio_full');
  expect(wordFor('something_new')).toBe('notDone');
});

test('nothing saved says so, and a long list can be searched', () => {
  expect(shown(filled('off', []))).toContain(en.empty);
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => note(id));
  expect(shown(filled('off', five))).toContain('type="search"');
  expect(shown(filled('off', five.slice(1)))).not.toContain('type="search"');
});

test('a project that is gone hides what was read before', async () => {
  // Any of the parts may be the one that hears it.
  for (const gone of [savedQuery, learningQuery, inChatsQuery]) {
    const known = filled('off');
    say = () => ({ ok: true, value: { code: 'workspace_missing' } });
    await known.fetchQuery({ ...gone, staleTime: 0 } as typeof savedQuery).then(
      () => expect.unreachable(),
      () => {}
    );
    const html = shown(known);
    expect(html).toContain('no longer exists');
    expect(html).not.toContain('Title a');
  }
});

test('both languages have every word', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const words of [en, vi])
    for (const text of Object.values(words)) {
      expect(text).toBeTruthy();
      expect(text.trim()).toBe(text);
    }
});

test('the page asks the app only, never the engine or the internet', async () => {
  const folder = new URL('../src/ui/routes/remembered/', import.meta.url)
    .pathname;
  const files = await Array.fromAsync(new Glob('*').scan({ cwd: folder }));
  expect(files.length).toBeGreaterThan(1);
  for (const file of files) {
    const text = await Bun.file(folder + file).text();
    expect(`${file} ${text}`).not.toMatch(
      /\bfetch\(|\bapi\(|XMLHttpRequest|WebSocket|EventSource|token/i
    );
  }
});
