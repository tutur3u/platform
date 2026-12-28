import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { Failed } from '../src/main/engine/calls.ts';
import { createGraphTable, type GraphHost } from '../src/main/graph/table.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
const NAMES = [
  'collections',
  'map',
  'edges',
  'record',
  'links',
  'you',
  'flows',
  'past',
  'recordAt',
];
const WITH_ID = ['record', 'links'];
const valuesFor = (name: string) =>
  name === 'recordAt'
    ? { id: 'bread', at: 5 }
    : WITH_ID.includes(name)
      ? { id: 'bread' }
      : {};

const node = { id: 'bread', collectionId: 'bakes', title: 'Bread', degree: 1 };
const map = {
  nodes: [node],
  edges: [{ source: 'bread', target: 'rye', field: 'flour' }],
  truncated: false,
};
const collection = {
  id: 'bakes',
  kind: 'custom',
  name: 'Bakes',
  fields: [{ key: 'title', label: 'Title', type: 'text' }],
  createdAt: 1,
  updatedAt: 2,
  count: 1,
};
const record = {
  id: 'bread',
  collectionId: 'bakes',
  data: { title: 'Bread' },
  createdAt: 1,
  updatedAt: 2,
};
const edge = { id: 'e1', source: 'bread', target: 'rye', label: 'needs' };
const title = { id: 'rye', collectionId: 'bakes', title: 'Rye' };
const links = {
  outgoing: [
    { field: 'flour', label: 'Flour', kind: 'relation', record: title },
  ],
  incoming: [],
};
const flow = { source: 'bakes', target: 'shops', count: 3 };
const then = {
  start: 1,
  at: 5,
  baseline: { at: 3, ids: ['rye'] },
  graph: { nodes: [node], edges: [], truncated: false },
  edges: [
    {
      source: 'bread',
      target: 'rye',
      field: 'flour',
      label: '',
      state: 'removed',
    },
  ],
};
const recordThen = {
  collection: {
    id: 'bakes',
    kind: 'custom',
    name: 'Bakes',
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
  },
  data: { title: 'Old bread' },
  synthetic: false,
};
const GOOD: Record<string, unknown> = {
  '/api/collections': [collection],
  '/api/graph': map,
  '/api/relationships/edges': { edges: [edge] },
  '/api/records/bread': record,
  '/api/records/bread/links': links,
  '/api/mind/identity': { record: { id: 'baker' } },
  '/api/mind/overview': { flows: [flow] },
  '/api/data/relationships': then,
  '/api/records/bread/history/at': recordThen,
};

type Heard = { method: string; url: string; headers: IncomingHttpHeaders };

/** Graph with an engine that is not one: it notes what arrives. */
async function aGraph(t: TestContext) {
  const heard: Heard[] = [];
  const say = {
    /** Answers that are not the usual ones, by address. */
    other: new Map<string, (to: ServerResponse) => void>(),
  };
  const server = createServer((request, response) => {
    const { method = '', url = '', headers } = request;
    heard.push({ method, url, headers });
    const other = say.other.get(url);
    if (typeof other === 'function') return other(response);
    response.end(JSON.stringify(GOOD[url.split('?')[0] ?? ''] ?? null));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const engine = { origin, secret: SECRET, version: '0.7.0' };
  const now = {
    engine: engine as typeof engine | null,
    isOpen: true,
    starts: 0,
    onStart: async () => false,
    account: 'baker',
    onProject: async (): Promise<string> => PROJECT,
  };
  const host: GraphHost = {
    engine: () => now.engine,
    start() {
      now.starts += 1;
      return now.onStart();
    },
    project: () => now.onProject(),
    isOpen: () => now.isOpen,
    turn() {
      const { account } = now;
      return () => now.account === account;
    },
  };
  const table = createGraphTable(host);
  const own = createOwnCalls([table], () => now.isOpen);
  const page = { project: null, there: true, isCurrent: () => page.there };
  /** What the page gets: `{ value }`, `{ code }`, or null for a plain no. */
  const call = async (name: string, values: unknown = valuesFor(name)) => {
    const answer = await own(`graph.${name}`, values, {
      wasClicked: () => false,
      page: page satisfies Page,
    });
    assert.ok(!JSON.stringify(answer).includes(SECRET));
    return answer.ok
      ? (answer.value as { value?: unknown; code?: string })
      : null;
  };
  return { heard, say, engine, now, table, page, call };
}

test('the table is this list, and it only reads', async (t) => {
  // A new name needs a security review. Then it is added here by hand.
  const { table, call, heard } = await aGraph(t);
  assert.deepEqual(
    table.names,
    NAMES.map((name) => `graph.${name}`)
  );
  assert.equal(table.afterClick, undefined);
  assert.equal(table.asks, undefined);
  for (const name of NAMES) assert.ok((await call(name))?.value, name);
  assert.deepEqual(
    heard.map(({ method, url }) => [method, url.split('?')[0]]),
    Object.keys(GOOD).map((url) => ['GET', url])
  );
  for (const { headers } of heard) {
    assert.equal(headers['x-lumen-token'], SECRET);
    assert.equal(headers['x-lumen-project'], PROJECT);
  }
});

test('the app writes the address, and what a page sends stays one value', async (t) => {
  const { call, heard } = await aGraph(t);
  await call('map', { collection: 'bakes', first: ['bread', 'rye'] });
  await call('edges', { collection: 'bakes' });
  await call('past');
  await call('past', { at: 5, since: 3, collection: 'bakes' });
  await call('recordAt');
  assert.deepEqual(
    heard.map(({ url }) => url),
    [
      '/api/graph?collection=bakes&first=bread%2Crye',
      '/api/relationships/edges?collection=bakes',
      '/api/data/relationships?only=start',
      '/api/data/relationships?at=5&since=3&collection=bakes',
      '/api/records/bread/history/at?at=5',
    ]
  );
});

test('only named fields come back', async (t) => {
  const { call, say } = await aGraph(t);
  const more = { secret: SECRET, path: '/Users/baker' };
  const says = (url: string, value: unknown) =>
    say.other.set(url, (to) => void to.end(JSON.stringify(value)));
  says('/api/graph', { ...map, ...more, nodes: [{ ...node, ...more }] });
  says('/api/records/bread', { ...record, ...more });
  says('/api/collections', [{ ...collection, ...more }]);
  // Both of these hold much more in the engine, such as names and advice.
  says('/api/mind/identity', {
    record: { ...title, id: 'baker', ...more },
    names: ['Baker'],
    result: { found: 1 },
  });
  says('/api/mind/overview', {
    flows: [{ ...flow, ...more }],
    profile: { name: 'Baker' },
    brief: { text: 'Bake more bread' },
  });
  assert.deepEqual(await call('you'), { value: { record: { id: 'baker' } } });
  assert.deepEqual(await call('flows'), { value: { flows: [flow] } });
  says('/api/data/relationships?only=start', { ...then, ...more });
  says('/api/records/bread/history/at?at=5', { ...recordThen, ...more });
  assert.deepEqual(await call('past'), { value: then });
  assert.deepEqual(await call('recordAt'), { value: recordThen });
  says('/api/mind/identity', { record: null, names: [] });
  assert.deepEqual(await call('you'), { value: { record: null } });
  assert.deepEqual(await call('map'), { value: map });
  assert.deepEqual(await call('record'), { value: record });
  assert.deepEqual(await call('collections'), { value: [collection] });
});

test('wrong and extra values start nothing and reach nobody', async (t) => {
  const { call, heard, now } = await aGraph(t);
  now.engine = null;
  const wrong: [string, unknown][] = [
    ['map', { project: PROJECT }],
    ['map', { collection: '../records' }],
    ['map', { first: 'bread' }],
    ['map', { first: Array.from({ length: 201 }, () => 'bread') }],
    ['edges', { collection: 'bakes', path: '/api/workspaces' }],
    ['collections', { project: PROJECT }],
    ['record', {}],
    ['record', { id: '../../keys' }],
    ['record', { id: 'bread', method: 'DELETE' }],
    ['links', { id: 'bread?x=1' }],
    ['links', null],
    ['you', { record: 'baker' }],
    ['past', { at: '5&only=start' }],
    ['past', { at: -1 }],
    ['past', { at: 5, record: 'bread' }],
    ['recordAt', { id: 'bread' }],
    ['recordAt', { id: '../bread', at: 5 }],
    ['flows', { collection: 'bakes' }],
  ];
  for (const [name, values] of wrong)
    assert.deepEqual(
      await call(name, values),
      { code: 'invalid_request' },
      `${name} ${JSON.stringify(values)}`
    );
  // These are not in the table at all.
  for (const name of ['delete', 'change', 'newRecord', 'projects', 'graph'])
    assert.equal(await call(name, {}), null, name);
  assert.deepEqual([heard, now.starts], [[], 0]);
});

test('Graph never looks for a project, and takes no other one', async (t) => {
  const { call, heard, now } = await aGraph(t);
  assert.ok((await call('map'))?.value);
  heard.length = 0;
  now.onProject = async () => {
    throw new Failed('workspace_deleted');
  };
  for (const name of NAMES)
    assert.deepEqual(await call(name), { code: 'workspace_deleted' }, name);
  assert.deepEqual(heard, []);
});

test('the engine starts when Graph opens, once, and not for a record', async (t) => {
  const { call, now, engine } = await aGraph(t);
  now.engine = null;
  for (const name of [...WITH_ID, 'you', 'flows', 'past', 'recordAt'])
    assert.deepEqual(await call(name), { code: 'offline' }, name);
  assert.equal(now.starts, 0);
  assert.deepEqual(await call('map'), { code: 'offline' });
  assert.equal(now.starts, 1);
  now.onStart = async () => {
    throw new Error('/Users/baker has no engine');
  };
  assert.deepEqual(await call('map'), { code: 'offline' });
  now.starts = 0;
  now.onStart = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    now.engine = engine;
    return true;
  };
  const opens = ['collections', 'map', 'edges'];
  const all = await Promise.all(opens.map((name) => call(name)));
  assert.ok(all.every((answer) => answer?.value));
  assert.equal(now.starts, 1);
});

test('a lock, another account, a page that is gone and a restart end what was asked', async (t) => {
  const { call, heard, now, page, say, engine } = await aGraph(t);
  const lock = (isOpen: boolean) => () => {
    now.isOpen = isOpen;
  };
  const show = (there: boolean) => () => {
    page.there = there;
  };
  const signIn = (account: string) => () => {
    now.account = account;
  };
  const run = (one: typeof now.engine) => () => {
    now.engine = one;
  };
  const other = { ...engine, secret: 'another-made-up-secret' };
  const offline = { code: 'offline' };
  const ends: [string, () => void, () => void, unknown][] = [
    ['lock', lock(false), lock(true), null],
    ['page', show(false), show(true), null],
    ['account', signIn('miller'), signIn('baker'), { code: 'cancelled' }],
    ['restart', run(other), run(engine), offline],
    ['stop', run(null), run(engine), offline],
  ];
  for (const [what, end, undo, expected] of ends) {
    // While the engine answers.
    say.other.set('/api/graph', (to) => {
      end();
      to.end(JSON.stringify(map));
    });
    assert.deepEqual(await call('map'), expected, what);
    undo();
    say.other.clear();
    // While the project is looked at: then nothing is sent.
    heard.length = 0;
    now.onProject = async () => {
      end();
      return PROJECT;
    };
    assert.deepEqual(await call('map'), expected, what);
    assert.deepEqual(heard, [], what);
    undo();
    now.onProject = async () => PROJECT;
  }
  // Another account while the engine starts: then nothing is sent either.
  heard.length = 0;
  now.engine = null;
  now.onStart = async () => {
    now.engine = engine;
    now.account = 'miller';
    return true;
  };
  assert.deepEqual(await call('map'), { code: 'cancelled' });
  assert.deepEqual(heard, []);
  // Who is there now gets an answer.
  assert.ok((await call('map'))?.value);
});

test('an answer that is wrong, and an error, say a short code only', async (t) => {
  const { call, say } = await aGraph(t);
  const answers: [number, string, string][] = [
    [200, 'no json', 'bad_answer'],
    [200, JSON.stringify({ ...map, nodes: [{ id: '../x' }] }), 'bad_answer'],
    [200, '[]', 'bad_answer'],
    [404, '{"error":"not_found","detail":"/Users/baker"}', 'not_found'],
    [410, '{"error":"workspace_deleted"}', 'workspace_deleted'],
    [500, '{"error":"SQL at /Users/baker"}', 'internal_error'],
  ];
  for (const [status, text, code] of answers) {
    say.other.set('/api/graph', (to) => {
      to.statusCode = status;
      to.end(text);
    });
    assert.deepEqual(await call('map'), { code }, text);
  }
});

test('sixteen calls at once, and the next one hears so', async (t) => {
  const { call, say } = await aGraph(t);
  const waiting: ServerResponse[] = [];
  say.other.set('/api/graph', (to) => void waiting.push(to));
  const all = Array.from({ length: 16 }, () => call('map'));
  while (waiting.length < 16)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(await call('collections'), { code: 'busy' });
  for (const to of waiting) to.end(JSON.stringify(map));
  for (const answer of await Promise.all(all))
    assert.deepEqual(answer, { value: map });
  assert.ok((await call('collections'))?.value);
});
