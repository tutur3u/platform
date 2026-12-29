import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { Failed } from '../src/main/engine/calls.ts';
import { createReads, type ReadHost } from '../src/main/engine/reads.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { TABLE } from '../src/main/pages/table.ts';
import { createRememberedTable } from '../src/main/remembered/table.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
const TURN = '44444444-4444-4444-8444-444444444444';
const one = (id: string) => `${id.repeat(8)}-0000-4000-8000-000000000000`;
/** Must be in no answer to the page. */
const HIDDEN = 'only-the-engine-knows';
const PATHS = {
  saved: '/api/studio',
  waiting: '/api/learning/review',
  learning: '/api/learning/settings',
  learned: `/api/learning/turns/${TURN}`,
  use: '/api/mind/status',
};
/** Everything else takes no value at all. */
const VALUES: Partial<Record<string, object>> = { learned: { turn: TURN } };
type Name = keyof typeof PATHS;
const NAMES = Object.keys(PATHS) as Name[];

const note = {
  id: 'n1',
  title: 'Flour',
  body: 'The baker likes rye.',
  origin: 'user',
  editedBy: null,
  createdAt: 1,
  updatedAt: 2,
};
const item = (id: string, kind: string, payload: object, more = {}) => ({
  id: one(id),
  kind,
  status: 'proposed',
  stale: false,
  threadTitle: 'Bread',
  question: 'What about bread?',
  threadId: HIDDEN,
  turnId: TURN,
  origin: 'model',
  result: null,
  payload: { ...payload, sentence: HIDDEN },
  records: {
    bread: { id: 'bread', collectionId: HIDDEN, title: 'Bread' },
    gone: null,
  },
  ...more,
});
const GOOD: Record<string, unknown> = {
  [PATHS.saved]: {
    revision: HIDDEN,
    enabled: { duplicates: true },
    builtinOff: [HIDDEN],
    entries: [
      { ...note, kind: 'memory', path: HIDDEN },
      { ...note, id: 's1', kind: 'skill', body: HIDDEN },
    ],
  },
  [PATHS.waiting]: {
    items: [
      item('a', 'link', {
        sourceId: 'bread',
        targetId: 'gone',
        label: 'made of',
      }),
      item('b', 'fact', { text: 'Rye is dark.', subjects: [HIDDEN] }),
      item('c', 'concept', { title: 'Oven' }, { threadTitle: '' }),
      item('d', 'clarify', { mention: 'Lan', options: ['bread', 'gone'] }),
    ],
  },
  [PATHS.learning]: { mode: 'review', model: true, collectionId: HIDDEN },
  [PATHS.learned]: {
    ...{ mode: 'auto', model: true, modelUsed: HIDDEN },
    items: [
      item(
        'a',
        'clarify',
        { mention: 'Lan', options: ['bread'] },
        {
          status: 'undone',
          result: {
            ...{ choice: 'bread', existing: true, records: [HIDDEN] },
            ...{ kept: ['bread'], keptLinks: ['bread'] },
          },
        }
      ),
      item(
        'b',
        'fact',
        { text: 'Rye' },
        { status: 'accepted', result: { records: ['bread'] } }
      ),
      item(
        'c',
        'fact',
        { text: 'Oat' },
        { status: 'auto', result: { records: ['gone'], auto: true } }
      ),
      item(
        'd',
        'link',
        { sourceId: 'bread', targetId: 'bread', label: 'made of' },
        {
          status: 'accepted',
          result: {
            relationships: [HIDDEN],
            relationshipRevisions: [
              { id: HIDDEN, label: 'baked in', updatedAt: 1 },
            ],
          },
        }
      ),
    ],
  },
  [PATHS.use]: {
    current: HIDDEN,
    ai: { provider: HIDDEN },
    settings: { recall: true, autonomy: HIDDEN },
  },
};
const kept = { turn: TURN, status: 'proposed', stale: false };
const about = { ...kept, chat: 'Bread' };
const SEEN: Record<Name, unknown> = {
  saved: [note],
  waiting: [
    {
      ...{ ...about, id: one('a'), kind: 'link' },
      ...{ from: 'Bread', to: null, label: 'made of' },
    },
    { ...about, id: one('b'), kind: 'fact', text: 'Rye is dark.' },
    {
      ...about,
      id: one('c'),
      kind: 'concept',
      text: 'Oven',
      chat: 'What about bread?',
    },
    {
      ...{ ...about, id: one('d'), kind: 'clarify', text: 'Lan' },
      options: [{ id: 'bread', title: 'Bread' }],
    },
  ],
  learning: { mode: 'review' },
  learned: {
    mode: 'auto',
    items: [
      {
        ...{ ...kept, id: one('a'), kind: 'clarify', text: 'Lan' },
        ...{ status: 'undone', choice: 'Bread', existing: true, kept: 2 },
        ...{ options: [{ id: 'bread', title: 'Bread' }], made: null },
      },
      // Named as they were saved, not as they were offered.
      {
        ...{ ...kept, id: one('b'), kind: 'fact', text: 'Rye' },
        ...{ status: 'accepted', made: 'Bread' },
      },
      {
        ...{ ...kept, id: one('c'), kind: 'fact', text: 'Oat' },
        ...{ status: 'auto', made: null },
      },
      {
        ...{ ...kept, id: one('d'), kind: 'link', status: 'accepted' },
        ...{ from: 'Bread', to: 'Bread', label: 'baked in' },
      },
    ],
  },
  use: { recall: true },
};

/** Memory with an engine that is not one: it notes what arrives. */
async function aMemory(t: TestContext) {
  const heard: [string, string, IncomingHttpHeaders][] = [];
  const other = new Map<string, unknown>();
  const now = {
    isOpen: true,
    runs: true,
    starts: 0,
    account: 'baker',
    onAnswer: () => {},
    onProject: async (): Promise<string> => PROJECT,
  };
  const server = createServer((request, response) => {
    const { method = '', url = '', headers } = request;
    heard.push([method, url, headers]);
    now.onAnswer();
    response.end(JSON.stringify(other.get(url) ?? GOOD[url] ?? null));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const engine = { origin, secret: SECRET, version: '0.7.0' };
  const host: ReadHost = {
    engine: () => (now.runs ? engine : null),
    async start() {
      now.starts += 1;
      return false;
    },
    project: () => now.onProject(),
    isOpen: () => now.isOpen,
    turn() {
      const { account } = now;
      return () => now.account === account;
    },
  };
  const table = createRememberedTable(host);
  const own = createOwnCalls([table], () => now.isOpen);
  const page = { project: null, isCurrent: () => true } satisfies Page;
  /** What the page gets: `{ value }`, `{ code }`, or null for a plain no. */
  const call = async (name: string, values: unknown = VALUES[name] ?? {}) => {
    const answer = await own(`remembered.${name}`, values, {
      wasClicked: () => false,
      page,
    });
    const text = JSON.stringify(answer);
    assert.ok(!text.includes(SECRET) && !text.includes(HIDDEN), text);
    return answer.ok ? answer.value : null;
  };
  return { heard, other, now, host, table, call };
}

test('the table is this list, it only reads, and only named fields come back', async (t) => {
  // A new name needs a security review. Then it is added here by hand.
  const { table, call, heard } = await aMemory(t);
  assert.deepEqual(
    table.names,
    ['saved', 'waiting', 'learning', 'learned', 'use'].map(
      (name) => `remembered.${name}`
    )
  );
  assert.equal(table.afterClick, undefined);
  assert.equal(table.asks, undefined);
  for (const name of NAMES)
    assert.deepEqual(await call(name), { value: SEEN[name] }, name);
  assert.deepEqual(
    heard.map(([method, url]) => [method, url]),
    Object.values(PATHS).map((url) => ['GET', url])
  );
  for (const [, , headers] of heard) {
    assert.equal(headers['x-lumen-token'], SECRET);
    assert.equal(headers['x-lumen-project'], PROJECT);
  }
});

test('any value and any other name is refused, and starts nothing', async (t) => {
  const { call, heard, now } = await aMemory(t);
  now.runs = false;
  for (const name of NAMES)
    for (const values of [{ project: PROJECT }, { limit: 1 }, null, [1]])
      assert.deepEqual(await call(name, values), { code: 'invalid_request' });
  for (const name of ['save', 'delete', 'answer', 'skills', 'look'])
    assert.equal(await call(name), null, name);
  assert.deepEqual([heard, now.starts], [[], 0]);
});

test('a project that is gone is not replaced, and nothing is asked', async (t) => {
  const { call, heard, now } = await aMemory(t);
  now.onProject = async () => {
    throw new Failed('workspace_deleted');
  };
  for (const name of NAMES)
    assert.deepEqual(await call(name), { code: 'workspace_deleted' }, name);
  assert.deepEqual(heard, []);
});

test('a lock while the engine answers shows nothing', async (t) => {
  const { call, now } = await aMemory(t);
  for (const name of NAMES) {
    now.isOpen = true;
    now.onAnswer = () => {
      now.isOpen = false;
    };
    assert.equal(await call(name), null, name);
  }
});

test('another account while the engine answers sees nothing of it', async (t) => {
  const { call, now } = await aMemory(t);
  for (const name of NAMES) {
    now.onAnswer = () => {
      now.account += ' and another';
    };
    assert.deepEqual(await call(name), { code: 'cancelled' }, name);
  }
});

test('an answer that is not as expected shows nothing of it', async (t) => {
  const { call, other } = await aMemory(t);
  const wrong: [Name, unknown][] = [
    ['saved', []],
    ['saved', { entries: [{ ...note, kind: 'note' }] }],
    ['saved', { entries: [{ ...note, kind: 'memory', origin: HIDDEN }] }],
    ['waiting', { items: [item('a', 'secret', {})] }],
    ['waiting', { items: [item('a', 'fact', {})] }],
    [
      'waiting',
      { items: [{ ...item('a', 'fact', { text: 'x' }), id: '../a' }] },
    ],
    ['waiting', { items: [null] }],
    ['learning', { mode: HIDDEN }],
    ['use', { settings: { recall: HIDDEN } }],
    ['use', {}],
  ];
  for (const [name, answer] of wrong) {
    other.set(PATHS[name], answer);
    assert.deepEqual(
      await call(name),
      { code: 'bad_answer' },
      `${name} ${JSON.stringify(answer)}`
    );
  }
});

test('a page that only reads cannot be given a row that changes something', async (t) => {
  const { host } = await aMemory(t);
  const rows = [...TABLE.values()];
  const changing = rows.find(({ changes }) => changes);
  const everywhere = rows.find((row) => row.everywhere && !row.changes);
  assert.ok(changing && everywhere);
  for (const row of [changing, everywhere])
    assert.throws(() => createReads('made-up', { one: { row } }, host));
});
