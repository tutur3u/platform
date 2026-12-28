import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  createBridge,
  type EngineNow,
  type Page,
} from '../src/main/pages/bridge.ts';
import { TABLE } from '../src/main/pages/table.ts';

const ROOT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';
const SECRET = 'made-up-secret-that-no-page-may-see-0000000';

const directory = (opens = ROOT) => ({
  root: ROOT,
  current: ROOT,
  opens,
  workspaces: [
    {
      id: ROOT,
      name: 'Bakery',
      projects: [ROOT, OTHER]
        .filter((id) => opens === ROOT || id !== ROOT)
        .map((id) => ({ id, name: `Project ${id[0]}`, workspaceId: ROOT })),
    },
  ],
});
const RECORD = {
  id: 'rice',
  collectionId: 'stock',
  data: { title: 'Rice' },
  createdAt: 1,
  updatedAt: 2,
};

type Heard = {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
};
type Reply = (response: ServerResponse, request: Heard) => void;

/** An engine that is not one: it notes what arrives and says what it is told. */
async function standIn(t: test.TestContext) {
  const heard: Heard[] = [];
  const state = { list: directory() as object, reply: null as Reply | null };
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      const { method = '', url = '', headers } = request;
      const one = { method, url, headers, body };
      if (url === '/api/workspaces')
        return response.end(JSON.stringify(state.list));
      heard.push(one);
      if (state.reply) return state.reply(response, one);
      response.end(JSON.stringify(RECORD));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { heard, state, origin, server };
}

async function setUp(t: test.TestContext, samples = false) {
  const engine = await standIn(t);
  const now = {
    engine: {
      origin: engine.origin,
      secret: SECRET,
      version: '0.6.5',
    } as EngineNow | null,
    open: true,
    files: true,
    letOut: true,
    asked: [] as string[],
    onAsk: () => {},
  };
  const bridge = createBridge({
    version: '0.6.5',
    engine: () => now.engine,
    samples,
    isOpen: () => now.open,
    maySend: async () => now.files,
    async mayLetOut(project) {
      now.asked.push(project);
      now.onAsk();
      return now.letOut;
    },
  });
  const aPage = (project: string | null = null) => {
    const page = {
      project,
      there: true,
      isCurrent: () => page.there,
    };
    return page satisfies Page;
  };
  const page = aPage();
  let number = 0;
  const call = (name: unknown, values: unknown = {}, from: Page = page) => {
    number += 1;
    return bridge.call(from, number, name, values);
  };
  return { ...engine, now, bridge, page, aPage, call, last: () => number };
}
const no = (code: string, status = 0) => ({ ok: false, status, code });
const json =
  (value: unknown): Reply =>
  (response) =>
    void response.end(JSON.stringify(value));
const until = async (probe: () => boolean) => {
  for (let turn = 0; turn < 400 && !probe(); turn += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(probe());
};

const READS = [
  ...['choices', 'projects', 'collections', 'local', 'changes', 'all'],
  ...['matches', 'find', 'titles', 'record', 'links', 'graph', 'edges'],
  'overview',
];
const CHANGES = [
  ...['setLocal', 'setChoices', 'newCollection', 'newRecord', 'undoNew'],
  ...['change', 'delete', 'undoDelete', 'duplicate'],
];

test('the table is this list, with these marks', () => {
  // A new row needs a security review. Then it is added here by hand.
  assert.deepEqual([...TABLE.keys()], [...READS, ...CHANGES]);
  const marked = (mark: 'changes' | 'samples' | 'everywhere') =>
    [...TABLE].filter(([, row]) => row[mark]).map(([name]) => name);
  assert.deepEqual(marked('changes'), CHANGES);
  assert.deepEqual(marked('samples'), [...READS, 'setChoices']);
  assert.deepEqual(marked('everywhere'), ['choices', 'projects', 'setChoices']);
  assert.deepEqual(
    [...TABLE].filter(([, row]) => row.letsOut).map(([name]) => name),
    ['setLocal']
  );
});

test('a page sends a name and values, and the app makes the request', async (t) => {
  const { call, heard } = await setUp(t);
  const answer = await call('change', {
    id: 'rice',
    changes: { title: 'Rice' },
    base: { title: null },
  });
  assert.deepEqual(answer, { ok: true, value: RECORD });
  assert.equal(heard.length, 1);
  const [one] = heard;
  assert.equal(one?.method, 'PUT');
  assert.equal(one?.url, '/api/records/rice');
  assert.equal(one?.headers['x-lumen-token'], SECRET);
  assert.equal(one?.headers['x-lumen-project'], ROOT);
  assert.deepEqual(JSON.parse(one?.body ?? ''), {
    changes: { title: 'Rice' },
    base: { title: null },
  });
});

test('nothing odd reaches the engine', async (t) => {
  const { call, heard } = await setUp(t);
  const wrong: [name: unknown, values: unknown][] = [
    ...[
      '',
      'nothing',
      'constructor',
      '__proto__',
      'toString',
      '/api/keys',
      null,
      1,
      ['all'],
    ].map((name): [unknown, unknown] => [name, {}]),
    ...[
      ...['a/b', '%2f', '..', '%2e%2e', 'a?b', 'a#b', 'a\nb', 'a'.repeat(81)],
      ...['', '-a', null, 1, ['rice'], {}],
    ].map((id): [unknown, unknown] => ['record', { id }]),
    ['record', { id: 'rice', extra: 1 }],
    ['record', { id: 'rice', method: 'DELETE' }],
    ['record', { id: 'rice', path: '/api/keys' }],
    ['record', { id: 'rice', headers: {} }],
    ['record', { id: 'rice', project: OTHER }],
    ['record', JSON.parse('{"id":"rice","__proto__":{"a":1}}')],
    ['record', null],
    ['record', 'rice'],
    ['record', ['rice']],
    ['record', {}],
    ['all', { limit: 1 }],
    ['matches', { q: 'a'.repeat(501) }],
    ['matches', { q: ['a'] }],
    ['titles', { q: 'a', limit: 101 }],
    ['titles', { q: 'a', limit: 0.5 }],
    ['graph', { first: Array(201).fill('a') }],
    ['newRecord', { collection: 'stock', data: { Title: 'a' } }],
    ['newRecord', { collection: 'stock', data: { title: {} } }],
    ['newRecord', { collection: 'stock', data: { title: Number.NaN } }],
    ['newRecord', { collection: 'stock', data: { title: 'a'.repeat(20_001) } }],
    ['newRecord', { collection: '../keys', data: {} }],
    ['newCollection', { name: 'A', fields: [] }],
    ['change', { id: 'rice', changes: { a: 1 }, base: {} }],
    ['change', { id: 'rice', changes: { a: 1 }, base: { b: 1 } }],
    ['delete', { ids: [] }],
    ['delete', { ids: Array(101).fill('a') }],
    ['undoDelete', { items: [{ id: 'rice', version: 0 }] }],
    ['setLocal', { here: 'no' }],
    ['setLocal', {}],
    ['setChoices', {}],
    ['setChoices', { 'lumen.token': 'a' }],
    ['setChoices', { 'lumen.model': 'a' }],
    ['setChoices', { 'lumen.theme': 'pink' }],
    ['setChoices', { 'lumen.theme': 'dark', 'lumen.voice.microphone': 'a' }],
    ['setChoices', { [`project.${OTHER}.lumen.sidebar`]: 'a' }],
    ['setChoices', { 'lumen.sidebar': 'a'.repeat(16_385) }],
  ];
  for (const [name, values] of wrong)
    assert.deepEqual(
      await call(name, values),
      no('invalid_request'),
      JSON.stringify([name, values])?.slice(0, 200)
    );
  assert.equal(heard.length, 0);
});

test('a page can neither pretend to be a model nor erase for good', async (t) => {
  const { call, heard, state } = await setUp(t);
  const values = {
    newRecord: { collection: 'stock', data: { title: 'Rice' } },
    change: { id: 'rice', changes: { a: 1 }, base: { a: 2 } },
    delete: { ids: ['rice'] },
    duplicate: { ids: ['rice'] },
  };
  for (const [name, good] of Object.entries(values))
    for (const field of ['source', 'model', 'synthetic', 'origins', 'withUndo'])
      assert.deepEqual(
        await call(name, { ...good, [field]: false }),
        no('invalid_request')
      );
  assert.equal(heard.length, 0);
  state.reply = json({ deleted: 1, undo: [{ id: 'rice', version: 3 }] });
  await call('delete', values.delete);
  assert.deepEqual(JSON.parse(heard[0]?.body ?? ''), {
    ids: ['rice'],
    withUndo: true,
  });
});

test('a page gets the fields of the table and no other', async (t) => {
  const { call, state } = await setUp(t);
  state.reply = json({ here: true, keys: ['openai'], folder: '/Users/anna' });
  assert.deepEqual(await call('local'), { ok: true, value: { here: true } });
  state.reply = json({
    ...RECORD,
    folder: '/Users/anna',
    data: { title: '<b>' },
  });
  assert.deepEqual(await call('record', { id: 'rice' }), {
    ok: true,
    value: { ...RECORD, data: { title: '<b>' } },
  });
  state.reply = json({
    'lumen.theme': 'dark',
    'lumen.token': SECRET,
    'lumen.model': 'a',
    [`project.${ROOT}.lumen.explorerViews`]: '[]',
    [`project.${OTHER}.lumen.explorerViews`]: '[]',
  });
  assert.deepEqual(await call('choices'), {
    ok: true,
    value: {
      'lumen.theme': 'dark',
      [`project.${ROOT}.lumen.explorerViews`]: '[]',
    },
  });
  for (const wrong of [
    { ...RECORD, id: 1 },
    { ...RECORD, data: null },
    [],
    null,
    'a',
  ]) {
    state.reply = json(wrong);
    assert.deepEqual(await call('record', { id: 'rice' }), no('bad_answer'));
  }
});

test('the version comes from the app, without a question to the engine', async (t) => {
  const { call, heard } = await setUp(t);
  assert.deepEqual(await call('meta'), {
    ok: true,
    value: { version: '0.6.5', features: [], providers: [] },
  });
  assert.equal(heard.length, 0);
});

test('an error is a short code and says nothing else', async (t) => {
  const { call, now, origin, server, state } = await setUp(t);
  const secrets = [SECRET, origin, new URL(origin).port, '/Users'];
  const says = async (code: string, status: number, body: unknown) => {
    state.reply = (response) => {
      response.statusCode = status;
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    assert.deepEqual(await call('record', { id: 'rice' }), no(code, status));
  };
  await says('record_missing', 404, {
    error: 'record_missing',
    detail: '/Users/anna',
  });
  await says('internal_error', 500, { error: `Failed at ${origin}` });
  await says('internal_error', 400, { error: 'a'.repeat(65) });
  state.reply = (response) => void response.end('<html>');
  assert.deepEqual(await call('record', { id: 'rice' }), no('bad_answer'));
  state.reply = (response) => {
    response.writeHead(302, { location: 'http://127.0.0.1:1/' });
    response.end();
  };
  assert.deepEqual(await call('record', { id: 'rice' }), no('offline'));
  // Also when something would answer there.
  state.reply = (response, { url }) => {
    if (url === '/elsewhere') return json(RECORD)(response, {} as Heard);
    response.writeHead(302, { location: `${origin}/elsewhere` });
    response.end();
  };
  assert.deepEqual(await call('record', { id: 'rice' }), no('offline'));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  for (const name of ['all', 'choices', 'projects']) {
    const text = JSON.stringify(await call(name));
    assert.match(text, /offline/);
    for (const secret of secrets) assert.ok(!text.includes(secret), text);
  }
  now.engine = null;
  assert.deepEqual(await call('all'), no('offline'));
});

test('the main address stays with the first project that opens', async (t) => {
  const { aPage, bridge, call, heard, state } = await setUp(t);
  state.list = directory(OTHER);
  await call('record', { id: 'rice' });
  assert.equal(heard[0]?.headers['x-lumen-project'], OTHER);
  // The person has another one open now, and this page still shows the last.
  state.list = directory();
  await call('projects');
  await call('record', { id: 'rice' });
  assert.equal(heard.at(-1)?.headers['x-lumen-project'], OTHER);
  await call('record', { id: 'rice' }, aPage(ROOT));
  assert.equal(heard.at(-1)?.headers['x-lumen-project'], ROOT);
  const before = heard.length;
  assert.deepEqual(
    await call('record', { id: 'rice' }, aPage(GONE)),
    no('workspace_deleted', 410)
  );
  assert.equal(heard.length, before);
  assert.equal(await bridge.hasProject(OTHER), true);
  assert.equal(await bridge.hasProject(GONE), false);
});

test('the list of projects and the choices open no project', async (t) => {
  const { call, heard, state } = await setUp(t);
  state.reply = json({});
  await call('choices');
  await call('setChoices', { 'lumen.theme': 'dark' });
  assert.deepEqual(
    heard.map(({ headers }) => headers['x-lumen-project']),
    [undefined, undefined]
  );
});

test('an answer reaches only the page that asked', async (t) => {
  const { aPage, bridge, call, heard, state } = await setUp(t);
  let gone = 0;
  state.reply = (response) => void response.on('close', () => (gone += 1));
  const page = aPage();
  const slow = call('record', { id: 'rice' }, page);
  await until(() => heard.length === 1);
  page.there = false;
  bridge.end(page);
  assert.deepEqual(await slow, no('cancelled'));
  // The engine hears that nobody waits any more.
  await until(() => gone === 1);
  assert.deepEqual(await call('record', { id: 'rice' }, page), no('cancelled'));
  assert.equal(heard.length, 1);

  // Without the signal, the second look still keeps it back.
  const other = aPage();
  let finish = () => {};
  state.reply = (response) => {
    finish = () => void response.end(JSON.stringify(RECORD));
  };
  const late = call('record', { id: 'rice' }, other);
  await until(() => heard.length === 2);
  other.there = false;
  finish();
  assert.deepEqual(await late, no('cancelled'));
});

test('a call of the last engine never reaches the next one', async (t) => {
  const { call, heard, now, state } = await setUp(t);
  let finish = () => {};
  state.reply = (response) => {
    finish = () => void response.end(JSON.stringify(RECORD));
  };
  const late = call('record', { id: 'rice' });
  await until(() => heard.length === 1);
  now.engine = { ...(now.engine as EngineNow) };
  finish();
  assert.deepEqual(await late, no('offline'));
  now.engine = { ...now.engine, version: '0.7.0' };
  assert.deepEqual(await call('record', { id: 'rice' }), no('other_version'));
  assert.deepEqual(await call('meta'), no('other_version'));
  assert.equal(heard.length, 1);
});

test('a page can stop its own call and no other', async (t) => {
  const { aPage, bridge, call, heard, last, page, state } = await setUp(t);
  state.reply = () => {};
  const slow = call('record', { id: 'rice' });
  await until(() => heard.length === 1);
  bridge.stop(aPage(), last());
  bridge.stop(page, 'all');
  await new Promise((resolve) => setTimeout(resolve, 20));
  bridge.stop(page, last());
  assert.deepEqual(await slow, no('cancelled'));
});

test('too many calls, and too much of an answer', async (t) => {
  const { bridge, call, heard, page, state } = await setUp(t);
  state.reply = () => {};
  const slow = Array.from({ length: 16 }, () => call('record', { id: 'rice' }));
  assert.deepEqual(await call('record', { id: 'rice' }), no('busy'));
  await until(() => heard.length === 16);
  bridge.end(page);
  await Promise.all(slow);
  // Said beforehand, and found out on the way.
  const large = JSON.stringify({ ...RECORD, data: { a: 'a'.repeat(600_000) } });
  state.reply = (response) => void response.end(large);
  assert.deepEqual(await call('record', { id: 'rice' }), no('too_large'));
  state.reply = (response) => {
    response.write(large.slice(0, 1_000));
    response.end(large.slice(1_000));
  };
  assert.deepEqual(await call('record', { id: 'rice' }), no('too_large'));
  state.reply = null;
  assert.equal((await call('record', { id: 'rice' })).ok, true);
});

test('an engine that says nothing is not waited for', async (t) => {
  const { call, heard, state } = await setUp(t);
  await call('projects');
  state.reply = () => {};
  t.mock.method(AbortSignal, 'timeout', () => {
    const late = new AbortController();
    setTimeout(() => late.abort(new DOMException('late', 'TimeoutError')), 40);
    return late.signal;
  });
  assert.deepEqual(await call('record', { id: 'rice' }), no('timeout'));
  assert.deepEqual(await call('duplicate', { ids: ['rice'] }), no('unknown'));
  assert.equal(heard.length, 2);
});

test('nothing is changed while the files of the app are in doubt', async (t) => {
  const { call, heard, now, state } = await setUp(t);
  now.files = false;
  assert.deepEqual(
    await call('duplicate', { ids: ['rice'] }),
    no('unprotected')
  );
  assert.equal(heard.length, 0);
  assert.equal((await call('record', { id: 'rice' })).ok, true);
  now.files = true;
  state.reply = json([RECORD]);
  assert.equal((await call('duplicate', { ids: ['rice'] })).ok, true);
});

test('among samples only the marked rows are there', async (t) => {
  const { call, heard, state } = await setUp(t, true);
  assert.deepEqual(
    await call('duplicate', { ids: ['rice'] }),
    no('not_with_samples')
  );
  assert.deepEqual(
    await call('setLocal', { here: true }),
    no('not_with_samples')
  );
  assert.equal(heard.length, 0);
  state.reply = json({});
  assert.equal((await call('setChoices', { 'lumen.theme': 'dark' })).ok, true);
});

test('a locked app answers nothing, also to a call that is under way', async (t) => {
  const { call, heard, now, state } = await setUp(t);
  let finish = () => {};
  state.reply = (response) => {
    finish = () => void response.end(JSON.stringify(RECORD));
  };
  const late = call('record', { id: 'rice' });
  await until(() => heard.length === 1);
  now.open = false;
  finish();
  assert.deepEqual(await late, no('locked'));
  assert.deepEqual(await call('all'), no('locked'));
  assert.deepEqual(await call('meta'), no('locked'));
  assert.equal(heard.length, 1);
});

test('only the person lets a project use services again', async (t) => {
  const { aPage, call, heard, now, state } = await setUp(t);
  state.reply = (response, { body }) => void response.end(body);
  now.letOut = false;
  assert.deepEqual(await call('setLocal', { here: false }), no('cancelled'));
  assert.deepEqual(now.asked, ['Project 1']);
  // The page is gone while the question is there.
  now.letOut = true;
  const page = aPage();
  now.onAsk = () => {
    page.there = false;
  };
  assert.deepEqual(
    await call('setLocal', { here: false }, page),
    no('cancelled')
  );
  assert.equal(heard.length, 0);
  now.onAsk = () => {};
  assert.deepEqual(await call('setLocal', { here: false }), {
    ok: true,
    value: { here: false },
  });
  assert.equal(now.asked.length, 3);
  // The other way needs no question.
  await call('setLocal', { here: true });
  assert.equal(now.asked.length, 3);
});

test('a change without a clear answer is unknown, and is sent once', async (t) => {
  const { aPage, bridge, call, heard, state } = await setUp(t);
  const change = (from?: Page) => call('duplicate', { ids: ['rice'] }, from);
  const replies: [string, Reply][] = [
    [
      'too much',
      (response) => void response.end('a'.repeat(33 * 1_024 * 1_024)),
    ],
    ['broken', (response) => void response.end('[')],
    ['other', json({ done: true })],
    ['cut off', (response) => void response.destroy()],
    [
      'its own error',
      (response) => {
        response.statusCode = 500;
        response.end('{"error":"internal_error"}');
      },
    ],
  ];
  for (const [what, reply] of replies) {
    heard.length = 0;
    state.reply = reply;
    assert.deepEqual(await change(), no('unknown'), what);
    assert.equal(heard.length, 1, what);
  }
  heard.length = 0;
  state.reply = () => {};
  const page = aPage();
  const left = change(page);
  await until(() => heard.length === 1);
  bridge.end(page);
  assert.deepEqual(await left, no('unknown'));
  // A clear no of the engine is certain.
  state.reply = (response) => {
    response.statusCode = 409;
    response.end('{"error":"record_changed"}');
  };
  assert.deepEqual(await change(), no('record_changed', 409));
});
