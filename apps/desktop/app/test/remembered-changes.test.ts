import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import type { EngineNow } from '../src/main/engine/calls.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { createRememberedChanges } from '../src/main/remembered/changes.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const TEA = '22222222-2222-4222-8222-222222222222';
const SKILL = '33333333-3333-4333-8333-333333333333';
const NEW = '44444444-4444-4444-8444-444444444444';
const REVISION = '0'.repeat(32);
type Entry = { id: string; kind: string; title: string; updatedAt: number };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FACT = '77777777-7777-4777-8777-777777777777';
const CHAT = '55555555-5555-4555-8555-555555555555';
const TURN = '66666666-6666-4666-8666-666666666666';
/** Each begins with a click. `look` follows an answer by itself. */
const NAMES = ['add', 'save', 'remove', 'bringBack', 'setMode', 'answer'];

async function setup(t: TestContext) {
  const state = {
    entries: [
      { id: TEA, kind: 'memory', title: 'Trà', updatedAt: 5 },
      { id: SKILL, kind: 'skill', title: 'Trà', updatedAt: 5 },
    ] as Entry[],
    writes: 0,
    ...{ mode: 'review', status: 'proposed' },
    instead: null as null | { status: number; body: unknown },
    ...{ open: true, here: true, same: true, files: true, answer: 1 },
    /** The person is still at Memory, and nothing was locked since the call. */
    place: true,
    asking: () => {},
    checking: () => {},
  };
  const gone: Entry[] = [];
  const library = () => ({
    revision: String(state.writes).padStart(32, '0'),
    entries: state.entries.map((one) => ({ ...one, body: 'private' })),
  });
  const sent: unknown[] = [];
  const questions: string[] = [];
  const now = { starts: 0 };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const { method, url } = request;
    assert.equal(request.headers['x-lumen-project'], PROJECT);
    const reply = (value: unknown, status = 200) => {
      response.writeHead(status);
      response.end(JSON.stringify(value));
    };
    const { mode, status } = state;
    const item = {
      ...{ id: FACT, turnId: TURN, kind: 'fact', status, stale: false },
      ...{ payload: { text: 'Rye' }, records: {}, result: null },
    };
    const learned = { mode, items: [item] };
    if (method === 'GET')
      return reply(
        url === '/api/learning/settings'
          ? { mode }
          : url === `/api/learning/turns/${TURN}`
            ? learned
            : url === '/api/studio'
              ? library()
              : null
      );
    const body = text ? JSON.parse(text) : null;
    sent.push([method, url, body]);
    if (state.instead) return reply(state.instead.body, state.instead.status);
    if (url === '/api/learning/settings') return reply({ mode: body.mode });
    if (url?.startsWith('/api/learning/items/')) {
      const wasOpen = ['skipped', 'undone'].includes(status);
      const next = url.endsWith('/accept')
        ? 'accepted'
        : url.endsWith('/skip')
          ? 'skipped'
          : wasOpen
            ? 'proposed'
            : 'undone';
      return reply({ ...item, status: next });
    }
    if (url?.startsWith('/api/learning/')) return reply(learned);
    // As Lumen does it.
    const { entries } = state;
    state.writes += 1;
    if (method === 'DELETE') {
      gone.push(...entries.filter(({ id }) => id === TEA));
      state.entries = entries.filter(({ id }) => id !== TEA);
    } else if (method === 'PUT')
      state.entries = entries.map((one) =>
        one.id === TEA
          ? { ...one, title: body.title, updatedAt: one.updatedAt + 1 }
          : one
      );
    else if (url?.endsWith('/restore'))
      state.entries = [...entries, ...gone.splice(0)];
    else
      state.entries = [
        { id: NEW, kind: 'memory', title: body.title, updatedAt: 9 },
        ...entries,
      ];
    return reply(library());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const session: EngineNow = {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ...{ secret: 'made-up', contract: nativeContract },
  };
  const engine = { now: null as EngineNow | null };
  const table = createRememberedChanges({
    engine: () => engine.now,
    async start() {
      now.starts += 1;
      engine.now = session;
      return true;
    },
    project: async () => PROJECT,
    isOpen: () => state.open,
    turn: () => () => state.same,
    async maySend() {
      state.checking();
      return state.files;
    },
    async ask({ message }) {
      questions.push(message);
      state.asking();
      return state.answer;
    },
    language: () => 'vi',
  });
  const page = { project: null, isCurrent: () => state.here };
  const click = { was: true };
  const own = createOwnCalls([table], () => state.open);
  const call = (name: string, value: unknown, from = page) =>
    own(`remembered.${name}`, value, {
      ...{ page: from, wasClicked: () => click.was },
      isInPlace: () => state.place,
    });
  return { call, click, engine, library, now, questions, sent, session, state };
}
const code = (value: string) => ({ ok: true, value: { code: value } });
const done = { ok: true, value: { value: null } };
/** What the page saw of the tea. */
const tea = { id: TEA, seen: 5 };
type Call = Awaited<ReturnType<typeof setup>>['call'];
/** Deletes the tea, and says how long Undo can work. */
async function removed(call: Call): Promise<number> {
  const answer = await call('remove', tea);
  assert.ok(answer.ok);
  return (answer.value as { value: { undoMs: number } }).value.undoMs;
}
const text = { title: 'Trà', body: 'Không đường' };

test('only Chat reaches the changes, and only after a click', async (t) => {
  const { call, click, now, sent } = await setup(t);
  for (const part of [...NAMES, 'look']) {
    const name = `remembered.${part}`;
    for (const app of APP_IDS)
      assert.equal(mayAsk('apps', app, name, {}), app === 'chat', app);
    assert.equal(mayAsk('settings', 'settings', name, {}), false);
    assert.equal(mayAsk('search', 'search', name, {}), false);
  }
  click.was = false;
  for (const name of NAMES) assert.equal((await call(name, {})).ok, false);
  assert.deepEqual([sent, now.starts], [[], 0]);
});

test('a value of another form starts nothing', async (t) => {
  const { call, now, sent } = await setup(t);
  for (const [name, value] of [
    ['add', { title: ' ', body: 'a' }],
    ['add', { title: 'a'.repeat(81), body: 'a' }],
    ['add', { title: 'a', body: 'a'.repeat(1_201) }],
    ['add', { ...text, kind: 'skill' }],
    ['save', { id: '../x', seen: 5, ...text }],
    ['save', { id: TEA, ...text }],
    ['remove', { id: TEA }],
    ['remove', { ...tea, revision: REVISION }],
    ['bringBack', { id: `${TEA}/x` }],
    ['setMode', { mode: 'all' }],
    ['look', { chat: CHAT, turn: '../x' }],
    ['answer', { id: FACT, turn: TURN, verb: 'extract' }],
    ['answer', { id: FACT, turn: TURN, verb: 'skip', text: 'a' }],
    ['answer', { id: FACT, turn: TURN, verb: 'accept', collectionId: 'a' }],
  ] as const)
    assert.deepEqual(await call(name, value), code('invalid_request'));
  assert.deepEqual([sent, now.starts], [[], 0]);
});

test('each change sends exactly its request, and no text comes back', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + DAY });
  const undo = 5 * MINUTE;
  const { call, now, questions, sent } = await setup(t);
  assert.deepEqual(await call('add', text), done);
  assert.deepEqual(await call('save', { ...tea, ...text }), done);
  assert.deepEqual(await call('remove', { id: TEA, seen: 6 }), {
    ok: true,
    value: { value: { undoMs: undo } },
  });
  assert.deepEqual(await call('bringBack', { id: TEA }), done);
  const revision = (writes: number) => String(writes).padStart(32, '0');
  const body = { ...text, kind: 'memory' };
  const path = `/api/studio/entries/${TEA}`;
  assert.deepEqual(sent, [
    ['POST', '/api/studio/entries', { ...body, revision: revision(0) }],
    ['PUT', path, { ...body, revision: revision(1) }],
    ['DELETE', `${path}?revision=${revision(2)}`, null],
    ['POST', `${path}/restore`, {}],
  ]);
  assert.deepEqual(questions, ['Xóa “Trà”?']);
  assert.equal(now.starts, 1, 'the first change starts Lumen');
});

test('Undo brings back only what this page deleted, and once', async (t) => {
  const { call, sent } = await setup(t);
  const undo = (from?: { project: null; isCurrent: () => boolean }) =>
    call('bringBack', { id: TEA }, from);
  assert.deepEqual(await undo(), code('not_found'));
  await removed(call);
  sent.length = 0;
  const other = { project: null, isCurrent: () => true };
  assert.deepEqual(await undo(other), code('not_found'));
  assert.deepEqual(sent, []);
  assert.deepEqual(await undo(), done);
  assert.deepEqual(await undo(), code('not_found'));
  assert.equal(sent.length, 1);
});

test('a skill is never changed here', async (t) => {
  const { call, questions, sent } = await setup(t);
  const save = { id: SKILL, seen: 5, ...text };
  assert.deepEqual(await call('save', save), code('not_found'));
  assert.deepEqual(
    await call('remove', { id: SKILL, seen: 5 }),
    code('not_found')
  );
  assert.deepEqual([sent, questions], [[], []]);
});

test('a memory that changed elsewhere is neither overwritten nor deleted', async (t) => {
  const { call, questions, sent, state } = await setup(t);
  const save = { id: TEA, seen: 4, ...text };
  assert.deepEqual(await call('save', save), code('memory_changed'));
  // The same title, and a text that this page has not shown yet.
  const older = { ...tea, seen: 4 };
  assert.deepEqual(await call('remove', older), code('memory_changed'));
  assert.deepEqual(questions, []);
  state.answer = 0;
  assert.deepEqual(await call('remove', tea), code('cancelled'));
  state.answer = 1;
  state.asking = () => {
    state.entries = state.entries.map((one) => ({ ...one, updatedAt: 6 }));
  };
  assert.deepEqual(await call('remove', tea), code('memory_changed'));
  assert.deepEqual(sent, []);
});

test('an answer that doesn’t show the change is never taken for done', async (t) => {
  const { call, library, state } = await setup(t);
  const say = (more: object) => {
    state.instead = { status: 200, body: { ...library(), ...more } };
  };
  const revision = 'f'.repeat(32);
  const { entries } = library();
  const [first, skill] = entries;
  const fresh = { ...first, id: NEW };
  const save = { ...tea, ...text };
  const later = { ...first, updatedAt: 6 };
  for (const [name, value, answers] of [
    [
      'add',
      text,
      [
        {},
        { revision },
        { entries: [fresh, ...entries] },
        { revision, entries: [{ ...fresh, kind: 'skill' }, ...entries] },
      ],
    ],
    ['save', save, [{}, { revision }, { entries: [later, skill] }]],
    ['save', save, [{ revision, entries: [skill] }]],
    ['remove', tea, [{}, { revision }, { entries: [skill] }]],
  ] as const)
    for (const answer of answers) {
      say(answer);
      assert.deepEqual(await call(name, value), code('unknown'), name);
    }
  // None of them left a way back.
  state.instead = null;
  assert.deepEqual(await call('bringBack', { id: TEA }), code('not_found'));
  await removed(call);
  for (const answer of [
    {},
    { revision },
    { entries },
    { revision, entries: [{ ...first, kind: 'skill' }] },
  ]) {
    say(answer);
    assert.deepEqual(await call('bringBack', { id: TEA }), code('unknown'));
  }
  state.instead = null;
  assert.deepEqual(await call('bringBack', { id: TEA }), done);
});

test('Undo is offered only as long as Lumen holds every deletion', async (t) => {
  const start = Date.now() + 2 * DAY;
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { call } = await setup(t);
  const at = (minutes: number) =>
    t.mock.timers.setTime(start + minutes * MINUTE);
  const back = async () =>
    assert.deepEqual(await call('bringBack', { id: TEA }), done);
  assert.equal(await removed(call), 5 * MINUTE);
  at(1);
  await back();
  // The first deletion still ends at minute 5, and takes this one with it.
  at(4);
  assert.equal(await removed(call), MINUTE);
  await back();
  // Over by now. The second one still ends at minute 9.
  at(6);
  assert.equal(await removed(call), 3 * MINUTE);
  await back();
  at(20);
  assert.equal(await removed(call), 5 * MINUTE);
});

test('a lock, another account, page or engine after a wait stops it', async (t) => {
  for (const at of ['asking', 'checking'] as const)
    for (const what of ['open', 'same', 'here', 'place', 'engine'] as const) {
      const { call, engine, sent, session, state } = await setup(t);
      state[at] = () => {
        if (what === 'engine') engine.now = { ...session, secret: 'next' };
        else state[what] = false;
      };
      await call('remove', tea);
      assert.deepEqual(sent, [], `${at} ${what}`);
    }
});

test('what the engine refuses, and what nobody knows, are told apart', async (t) => {
  const { call, sent, state } = await setup(t);
  state.instead = { status: 409, body: { error: 'studio_full' } };
  assert.deepEqual(await call('add', text), code('studio_full'));
  state.instead = null;
  await removed(call);
  state.instead = { status: 404, body: { error: 'not_found' } };
  assert.deepEqual(await call('bringBack', { id: TEA }), code('not_found'));
  state.instead = { status: 500, body: { error: 'internal_error' } };
  assert.deepEqual(await call('add', text), code('unknown'));
  const before = sent.length;
  state.files = false;
  assert.deepEqual(await call('add', text), code('unprotected'));
  assert.equal(sent.length, before);
});

test('a look follows an answer, respects the mode, and starts nothing', async (t) => {
  const { call, click, engine, now, sent, session, state } = await setup(t);
  click.was = false;
  const look = () => call('look', { chat: CHAT, turn: TURN });
  assert.deepEqual(await look(), code('offline'));
  assert.equal(now.starts, 0);
  engine.now = session;
  state.mode = 'off';
  assert.deepEqual(await look(), done);
  assert.deepEqual(sent, [], 'off: nothing is looked at');
  state.mode = 'review';
  const card = {
    ...{ id: FACT, turn: TURN, kind: 'fact', status: 'proposed' },
    ...{ stale: false, text: 'Rye' },
  };
  assert.deepEqual(await look(), {
    ok: true,
    value: { value: { mode: 'review', items: [card] } },
  });
  const path = `/api/learning/threads/${CHAT}/turns/${TURN}/scan`;
  assert.deepEqual(sent, [['POST', path, { apply: true }]]);
});

test('a look that waited while the app was locked sends nothing later', async (t) => {
  const { call, click, engine, sent, session, state } = await setup(t);
  t.after(() => setLocked(false));
  click.was = false;
  engine.now = session;
  const look = () => call('look', { chat: CHAT, turn: TURN });
  // Locked and open again, for the same account and with the same Lumen.
  state.checking = () => {
    setLocked(true);
    setLocked(false);
  };
  assert.deepEqual(await look(), code('cancelled'));
  assert.deepEqual(sent, []);
  // Somebody who only went to another page still gets it.
  state.checking = () => {
    state.place = false;
  };
  const answer = await look();
  assert.ok(answer.ok);
  assert.equal(sent.length, 1);
});

test('an answer is sent once, and only from where it still stands', async (t) => {
  const { call, sent, state } = await setup(t);
  const answer = (verb: string, more = {}) =>
    call('answer', { id: FACT, turn: TURN, verb, ...more });
  const path = `/api/learning/items/${FACT}`;
  for (const [verb, status, more] of [
    ['accept', 'proposed', { text: 'Dark rye' }],
    ['skip', 'proposed', {}],
    ['undo', 'accepted', {}],
    ['undo', 'auto', {}],
    ['again', 'skipped', {}],
    ['again', 'undone', {}],
  ] as const) {
    state.status = status;
    const said = await answer(verb, more);
    assert.ok(said.ok && 'value' in (said.value as object), verb);
    const way = verb === 'again' ? 'undo' : verb;
    assert.deepEqual(sent.pop(), ['POST', `${path}/${way}`, more]);
  }
  // Lumen would offer it again on a second undo, and keep it on a late skip.
  for (const [verb, status] of [
    ['undo', 'undone'],
    ['undo', 'proposed'],
    ['again', 'accepted'],
    ['accept', 'skipped'],
    ['skip', 'accepted'],
  ] as const) {
    state.status = status;
    assert.deepEqual(await answer(verb), code('answered'), verb);
  }
  assert.deepEqual(sent, []);
  // Left during the last look, so nothing is sent.
  state.status = 'proposed';
  state.checking = () => {
    state.place = false;
  };
  await answer('skip');
  assert.deepEqual(sent, []);
  state.checking = () => {};
  state.place = true;
  const other = { id: TEA, turn: TURN, verb: 'skip' };
  assert.deepEqual(await call('answer', other), code('not_found'));
});

test('learning that doesn’t show the change is never taken for done', async (t) => {
  const { call, state } = await setup(t);
  const item = {
    ...{ id: FACT, turnId: TURN, kind: 'fact', status: 'skipped' },
    ...{ stale: false, payload: { text: 'Rye' }, records: {}, result: null },
  };
  const skip = { id: FACT, turn: TURN, verb: 'skip' };
  const look = { chat: CHAT, turn: TURN };
  for (const [name, value, body] of [
    ['answer', skip, { ...item, status: 'proposed' }],
    ['answer', skip, { ...item, status: 'accepted' }],
    ['answer', skip, { ...item, id: NEW }],
    ['answer', skip, { ...item, turnId: CHAT }],
    ['setMode', { mode: 'off' }, { mode: 'auto' }],
    ['look', look, { mode: 'review', items: [{ ...item, turnId: CHAT }] }],
  ] as const) {
    state.instead = { status: 200, body };
    assert.deepEqual(await call(name, value), code('unknown'), name);
  }
  // An edited question: Lumen leaves it as it was.
  state.status = 'skipped';
  state.instead = { status: 200, body: item };
  const again = { ...skip, verb: 'again' };
  assert.deepEqual(await call('answer', again), code('answered'));
  state.status = 'proposed';
  assert.ok(
    'value' in ((await call('answer', skip)) as { value: object }).value
  );
});

test('the mode changes only by its own call', async (t) => {
  const { call, sent } = await setup(t);
  assert.deepEqual(await call('setMode', { mode: 'auto' }), done);
  const path = '/api/learning/settings';
  assert.deepEqual(sent, [['PUT', path, { mode: 'auto' }]]);
});
