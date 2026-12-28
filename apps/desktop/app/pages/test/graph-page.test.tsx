import { afterAll, afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Glob } from 'bun';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { ApiError } from '../src/ui/api';
import { en, vi } from '../src/ui/app/texts/graph';
import { I18nProvider } from '../src/ui/i18n';
import { type GraphFilter, NO_FILTER } from '../src/ui/lib/graph-filter';
import {
  flowsQuery,
  recordQuery,
  type WholeGraph,
  type WholeRecord,
  wholeQuery,
  youQuery,
} from '../src/ui/routes/graph/calls';
import { Details, shownFields } from '../src/ui/routes/graph/details';
import { directOf, withYou } from '../src/ui/routes/graph/map';
import { Matrix } from '../src/ui/routes/graph/matrix';
import {
  momentOf,
  type PastRecord,
  pastQuery,
  recordAtQuery,
} from '../src/ui/routes/graph/past';
import { sayFor } from '../src/ui/routes/graph/picture';
import { Types } from '../src/ui/routes/graph/types';
import { isGone, wordFor } from '../src/ui/routes/graph/words';
import type { Collection, StoredRecord } from '../src/ui/types';

type Say = (name: string, values: object) => OwnAnswer;
let heard: [string, object][] = [];
let say: Say = () => ({ ok: false, why: 'failed' });
const pretend = {
  window: {
    tuturuuu: {
      call: async (name: string, values: object) => {
        heard.push([name, values]);
        return say(name, values);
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

const field = (key: string, type: string) => ({ key, label: key, type });
const bakes = {
  id: 'bakes',
  kind: 'dataset',
  name: 'Bakes',
  fields: [
    field('name', 'text'),
    field('note', 'longtext'),
    field('flour', 'relation'),
    field('sold', 'boolean'),
    field('empty', 'text'),
  ],
  createdAt: 1,
  updatedAt: 2,
  count: 1,
} as Collection;
const bread = {
  id: 'bread',
  collectionId: 'bakes',
  data: {
    name: 'Bread',
    note: '<img src=x onerror=alert(1)> https://example.com',
    flour: 'rye',
    sold: false,
    empty: '',
  },
  createdAt: 1,
  updatedAt: 2,
} as StoredRecord;
const node = (id: string) => ({
  id,
  collectionId: 'bakes',
  title: id,
  degree: 0,
});
const whole: WholeGraph = {
  collections: [bakes],
  graph: { nodes: ['bread', 'rye'].map(node), edges: [], truncated: false },
  direct: [
    { id: 'a', source: 'bread', target: 'rye', label: 'needs' },
    { id: 'b', source: 'rye', target: 'bread', label: '' },
    { id: 'c', source: 'bread', target: 'bread', label: 'itself' },
    { id: 'd', source: 'bread', target: 'hidden', label: 'not on the map' },
  ],
};
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });
const good: Record<string, unknown> = {
  'graph.collections': whole.collections,
  'graph.map': whole.graph,
  'graph.edges': { edges: whole.direct },
};
const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error instanceof ApiError ? error.code : 'another error';
  }
  return null;
};

test('the graph comes whole, for one dataset or for all', async () => {
  say = (name) => ({ ok: true, value: { value: good[name] } });
  expect(await client().fetchQuery(wholeQuery())).toEqual(whole);
  expect(await client().fetchQuery(wholeQuery('bakes'))).toEqual(whole);
  expect(heard).toEqual([
    ['graph.collections', {}],
    ['graph.map', {}],
    ['graph.edges', {}],
    ['graph.collections', {}],
    ['graph.map', { collection: 'bakes' }],
    ['graph.edges', { collection: 'bakes' }],
  ]);
});

test('a graph with a part missing is an error, not a smaller graph', async () => {
  for (const missing of Object.keys(good)) {
    say = (name) => ({
      ok: true,
      value: name === missing ? { code: 'timeout' } : { value: good[name] },
    });
    expect(await codeOf(client().fetchQuery(wholeQuery()))).toBe('timeout');
  }
  say = () => ({ ok: false, why: 'unknown' });
  expect(await codeOf(client().fetchQuery(wholeQuery()))).toBe('not_done');
});

test('every trouble has words, and a project that is gone says so', () => {
  expect(wordFor(new ApiError('workspace_deleted'))).toBe('workspace_deleted');
  // The engine calls it so when the project goes away during a read.
  expect(wordFor(new ApiError('workspace_missing'))).toBe('workspace_deleted');
  for (const code of [
    'workspace_deleted',
    'workspace_missing',
    'project_database_unavailable',
  ])
    expect(isGone(new ApiError(code))).toBe(true);
  for (const error of [null, new ApiError('timeout'), new ApiError('offline')])
    expect(isGone(error)).toBe(false);
  expect(en.workspace_deleted).toContain('no longer exists');
  expect(vi.workspace_deleted).toContain('không còn nữa');
  for (const code of ['not_done', 'loading', 'toString', ''])
    expect(wordFor(new ApiError(code))).toBe('failed');
  expect(wordFor(new Error('offline'))).toBe('failed');
  for (const words of [en, vi])
    for (const text of Object.values(words)) expect(text.trim()).toBe(text);
});

test('direct links are seen from both ends, and only to records on the map', () => {
  const seen = (id: string) =>
    directOf(id, whole).map(({ key, record }) => [key, record.id]);
  expect(seen('bread')).toEqual([
    ['a', 'rye'],
    ['b', 'rye'],
  ]);
  expect(seen('rye')).toEqual([
    ['a', 'bread'],
    ['b', 'bread'],
  ]);
});

test('a record shows what it holds, not its title again and no ids', () => {
  const keys = shownFields(bakes, bread).map(({ key }) => key);
  expect(keys).toEqual(['note', 'sold']);
  expect(shownFields(undefined, bread)).toEqual([]);
});

test('what stands in a record is text and never a part of the page', () => {
  const known = client();
  const found: WholeRecord = {
    record: bread,
    links: {
      outgoing: [
        { field: 'flour', label: 'rye', kind: 'relation', record: null },
      ],
      incoming: [],
    },
  };
  known.setQueryData(recordQuery('bread').queryKey, found);
  const html = renderToStaticMarkup(
    <I18nProvider>
      <QueryClientProvider client={known}>
        <Details
          node={{ ...node('bread'), title: '<b>Bread</b>' }}
          collections={[bakes]}
          order={['bakes']}
          direct={directOf('bread', whole)}
          onOpen={() => {}}
          onClose={() => {}}
        />
      </QueryClientProvider>
    </I18nProvider>
  );
  expect(html).toContain('&lt;img src=x');
  expect(html).toContain('&lt;b&gt;Bread');
  expect(html).not.toMatch(/<(?:img|b|a|script)[\s/>]/i);
  expect(html).toContain(en.missing);
  expect(html).toContain('needs');
});

test('the own record says so, and nothing else changes', async () => {
  say = () => ({ ok: true, value: { value: { record: { id: 'rye' } } } });
  expect(await client().fetchQuery(youQuery)).toBe('rye');
  say = () => ({ ok: true, value: { value: { record: null } } });
  expect(await client().fetchQuery(youQuery)).toBeNull();
  const named = (title: string) => `You (${title})`;
  expect(withYou(whole, undefined, named)).toBe(whole);
  expect(withYou(whole, 'not on the map', named)).toBe(whole);
  const { graph, direct } = withYou(whole, 'rye', named);
  expect(graph.nodes.map(({ title }) => title)).toEqual(['bread', 'You (rye)']);
  expect(direct).toBe(whole.direct);
  expect(whole.graph.nodes[1]?.title).toBe('rye');
});

test('the matrix names datasets as text, and leaves out unknown ones', () => {
  const known = client();
  known.setQueryData(flowsQuery.queryKey, [
    { source: 'bakes', target: 'shops', count: 7 },
    { source: 'bakes', target: 'secret-id', count: 9 },
  ]);
  const html = renderToStaticMarkup(
    <I18nProvider>
      <QueryClientProvider client={known}>
        <Matrix
          names={
            new Map([
              ['bakes', '<b>Bakes</b>'],
              ['shops', 'Shops'],
            ])
          }
          onOpen={() => {}}
        />
      </QueryClientProvider>
    </I18nProvider>
  );
  expect(html).toContain('&lt;b&gt;Bakes');
  expect(html).toContain('>7</td>');
  expect(html).not.toContain('secret-id');
});

test('an earlier time asks for that moment, and now only for the beginning', async () => {
  const frame = {
    start: 1,
    at: 5,
    baseline: { at: 3, ids: ['rye'] },
    graph: { nodes: [node('bread')], edges: [], truncated: false },
    edges: [],
  };
  say = () => ({ ok: true, value: { value: frame } });
  await client().fetchQuery(pastQuery(undefined, undefined, 'bakes'));
  await client().fetchQuery(pastQuery(5, 0, ''));
  await client().fetchQuery(pastQuery(5, 3, 'bakes'));
  expect(heard).toEqual([
    ['graph.past', {}],
    ['graph.past', { at: 5, since: 0 }],
    ['graph.past', { at: 5, since: 3, collection: 'bakes' }],
  ]);
  // A record that is gone since then is read from the time when it was there.
  expect(momentOf(frame, 'rye')).toBe(3);
  expect(momentOf(frame, 'bread')).toBe(5);
});

test('a record of the past never shows what it holds now', () => {
  const known = client();
  known.setQueryData(recordQuery('bread').queryKey, {
    record: bread,
    links: { outgoing: [], incoming: [] },
  });
  const old: PastRecord = {
    collection: bakes,
    data: { name: 'Bread', note: 'as it was' },
    synthetic: false,
  };
  const html = (at: number) =>
    renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={known}>
          <Details
            node={node('bread')}
            collections={[bakes]}
            order={['bakes']}
            direct={[]}
            at={at}
            onOpen={() => {}}
            onClose={() => {}}
          />
        </QueryClientProvider>
      </I18nProvider>
    );
  expect(html(5)).not.toContain('example.com');
  expect(html(5)).toContain(en.loading);
  known.setQueryData(recordAtQuery('bread', 5).queryKey, old);
  expect(html(5)).toContain('as it was');
  expect(html(5)).not.toContain('example.com');
});

test('a picture is only called saved when it is', () => {
  expect(sayFor('saved')).toEqual({ word: 'imageSaved', isGood: true });
  // Somebody who closed the window knows it.
  expect(sayFor('cancelled')).toBeUndefined();
  for (const saved of [
    'unknown',
    'failed',
    'busy',
    'wrong_ending',
    'too_large',
    'disk_full',
  ] as const) {
    const said = sayFor(saved);
    expect(said).toBeDefined();
    expect(said?.isGood).toBeUndefined();
    expect(said?.word).not.toBe('imageSaved');
  }
});

test('the list of datasets shows each one, and what is hidden', () => {
  const choices = {
    types: [
      { value: 'bakes', count: 2 },
      { value: 'shops', count: 1 },
    ],
    projects: [],
    tags: [],
    statuses: [],
    links: [],
  };
  const shown = (filter: GraphFilter, looks = new Map<string, number>()) =>
    renderToStaticMarkup(
      <I18nProvider>
        <Types
          choices={choices}
          filter={filter}
          onChange={() => {}}
          names={
            new Map([
              ['bakes', '<b>Bakes</b>'],
              ['shops', 'Shops'],
            ])
          }
          order={['bakes', 'shops']}
          collections={[bakes]}
          looks={looks}
          hubs={false}
        />
      </I18nProvider>
    );
  // Without a measured width no dataset fits, so the menu counts all of them.
  const all = shown(NO_FILTER);
  // Static markup has no hydration separators between adjacent text nodes.
  expect(all).toContain('>+2</span>');
  expect(all).not.toContain('Clear filters');
  expect(all).not.toContain('<b>');
  expect(shown({ ...NO_FILTER, types: ['shops'] })).toContain('Clear filters');
});

test('the page asks the app only, never the engine or the internet', async () => {
  const folder = new URL('../src/ui/routes/graph/', import.meta.url).pathname;
  const files = await Array.fromAsync(new Glob('*').scan({ cwd: folder }));
  expect(files.length).toBeGreaterThan(4);
  for (const file of files) {
    const text = await Bun.file(folder + file).text();
    expect(`${file} ${text}`).not.toMatch(
      /\bfetch\(|\bapi\(|XMLHttpRequest|WebSocket|EventSource|token/i
    );
    // With `live` on, Lumen's parts read more by a way that this app doesn't have.
    expect(`${file} ${text}`).not.toMatch(/\slive(?!=\{false\})[\s=>]/);
  }
});
