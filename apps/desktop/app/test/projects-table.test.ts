import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import type { EngineNow } from '../src/main/engine/calls.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { createProjectsTable } from '../src/main/projects/table.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';
import { removalQuestion } from '../src/main/projects/words.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';

const WS = '11111111-1111-4111-8111-111111111111';
const ROOT = '22222222-2222-4222-8222-222222222222';
const TWO = '33333333-3333-4333-8333-333333333333';
const OLD = '44444444-4444-4444-8444-444444444444';
const NEW = '55555555-5555-4555-8555-555555555555';
const NAMES = ['create', 'rename', 'open', 'delete', 'restore'];

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

type One = { id: string; name: string };
/** An engine that keeps made-up projects as the real one does. */
async function setup(t: TestContext) {
  const state = {
    projects: [
      { id: ROOT, name: 'Garden' },
      { id: TWO, name: 'Bakery' },
    ] as One[],
    deleted: [{ id: OLD, name: 'Old', deletedAt: 5 }] as (One & {
      deletedAt: number;
      first?: true;
    })[],
    start: null as string | null,
    holds: { records: 4, chats: 2, memories: 1 },
    /** Answers this path in a way of its own. */
    instead: {} as Record<string, () => { status: number; body: unknown }>,
    open: true,
    here: true,
    same: true,
    files: true,
    saves: true,
    answer: 1,
    /** Its files are missing: it can be chosen, and another one opens. */
    missing: null as string | null,
    /** Runs while the question stands over the window. */
    asking: () => {},
    /** Runs when the app's files are looked at, right before a change. */
    checking: () => {},
  };
  const sent: string[] = [];
  const questions: { message: string; detail: string; buttons: string[] }[] =
    [];
  const now = { moved: 0, saved: 0, starts: 0 };
  const listed = (id: string) => state.projects.some((one) => one.id === id);
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const body = text ? JSON.parse(text) : undefined;
    const { method, url = '' } = request;
    // The list belongs to every project, so none is named.
    assert.equal(request.headers['x-lumen-project'], undefined);
    if (method !== 'GET') sent.push(`${method} ${url} ${text}`);
    const reply = (value: unknown, status = 200) => {
      response.writeHead(status);
      response.end(JSON.stringify(value));
    };
    const own = state.instead[`${method} ${url}`]?.();
    if (own) return reply(own.body, own.status);
    const [, id = ''] = /^\/api\/[a-z-]+\/([^/]+)/.exec(url) ?? [];
    if (`${method} ${url}` === 'GET /api/workspaces')
      return reply({
        root: ROOT,
        current: ROOT,
        opens:
          state.start && listed(state.start) && state.start !== state.missing
            ? state.start
            : ROOT,
        ...(state.start && { start: state.start }),
        workspaces: [
          {
            id: WS,
            name: 'Home',
            projects: state.projects.map((one) => ({
              ...one,
              workspaceId: WS,
            })),
          },
        ],
      });
    if (url === '/api/deleted-projects')
      return reply({
        days: 30,
        projects: state.deleted.map((one) => ({
          ...one,
          workspaceId: WS,
          workspace: 'Home',
        })),
      });
    if (url === '/api/workspaces/start') {
      state.start = body.project;
      return reply({ ok: true });
    }
    if (url.endsWith('/contents')) return reply(state.holds);
    if (url.endsWith('/delete')) {
      const one = state.projects.find((project) => project.id === id);
      if (!one || one.name !== body.name)
        return reply({ error: 'workspace_confirm' }, 400);
      state.projects = state.projects.filter((project) => project !== one);
      state.deleted.push({ ...one, deletedAt: 9 });
      return reply({ ids: [id] });
    }
    if (url.endsWith('/restore')) {
      state.deleted = state.deleted.filter((one) => one.id !== id);
      state.projects.push({ id, name: 'Old' });
      return reply({ id, name: 'Old', workspaceId: WS });
    }
    if (method === 'PATCH') {
      if (state.projects.some((one) => one.name === body.name))
        return reply({ error: 'workspace_duplicate' }, 409);
      for (const one of state.projects) if (one.id === id) one.name = body.name;
      return reply({ id, name: body.name });
    }
    if (method === 'POST' && url === '/api/workspaces') {
      state.projects.push({ id: NEW, name: body.name });
      return reply({ id: NEW, name: body.name, workspaceId: WS });
    }
    return reply({ error: 'not_found' }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const engine: { now: EngineNow | null } = {
    now: {
      origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      secret: 'made-up',
      contract: nativeContract,
    },
  };
  const table = createProjectsTable({
    engine: () => engine.now,
    isOpen: () => state.open,
    turn: () => () => state.same,
    async maySend() {
      state.checking();
      return state.files;
    },
    async ask(question) {
      questions.push(question);
      state.asking();
      return state.answer;
    },
    language: () => 'en',
    async save() {
      now.saved += 1;
      return state.saves;
    },
    moved: () => void (now.moved += 1),
  });
  const page = { project: null, isCurrent: () => state.here };
  const own = createOwnCalls([table], () => state.open);
  const click = { was: true };
  const call = (name: string, value: unknown) =>
    own(`projects.${name}`, value, { page, wasClicked: () => click.was });
  /** The code, or null for a change that was made. */
  const code = async (name: string, value: unknown) => {
    const answer = await call(name, value);
    assert.ok(answer.ok, JSON.stringify(answer));
    const said = answer.value as { code?: string };
    if (said.code) return said.code;
    assert.deepEqual(answer.value, { value: null });
    return null;
  };
  const names = () => state.projects.map((one) => one.name);
  return {
    ...{ state, sent, questions, now, engine },
    ...{ click, call, code, names, table },
  };
}

test('only Settings reaches the five changes, and only after a click', async (t) => {
  const { call, click, sent } = await setup(t);
  for (const part of [...NAMES, 'erase', 'move']) {
    const name = `projects.${part}`;
    const isOne = NAMES.includes(part);
    assert.equal(mayAsk('settings', 'settings', name, {}), isOne);
    for (const app of [...APP_IDS, 'home', 'apps', 'team'] as const)
      assert.equal(mayAsk('apps', app, name, {}), false);
    assert.equal(mayAsk('apps', 'notes', name, {}, 'chat'), false);
    assert.equal(mayAsk('search', 'search', name, {}), false);
  }
  click.was = false;
  for (const part of NAMES)
    assert.equal((await call(part, { id: TWO })).ok, false);
  assert.deepEqual(sent, []);
});

test('a value of another form is refused and sends nothing', async (t) => {
  const { code, sent } = await setup(t);
  for (const [name, value] of [
    ['create', { name: 'A' }],
    ['create', { workspace: WS, name: 'A', project: 'B' }],
    ['rename', { id: '../x', name: 'A' }],
    ['open', { id: 'last' }],
    ['delete', { id: TWO, name: 'Bakery' }],
    ['restore', null],
  ] as const)
    assert.equal(await code(name, value), 'invalid_request');
  for (const name of ['', '   ', 'x'.repeat(73), 'a\u0000b', 'a\u202eb'])
    for (const part of ['create', 'rename'])
      assert.equal(
        await code(
          part,
          part === 'create' ? { workspace: WS, name } : { id: TWO, name }
        ),
        'workspace_invalid_name'
      );
  assert.deepEqual(sent, []);
});

test('an id that the engine does not list is never sent', async (t) => {
  const { code, sent, questions } = await setup(t);
  // The id of a workspace too: the engine would delete all that is in it.
  for (const id of [WS, OLD, NEW])
    for (const [name, value] of [
      ['rename', { id, name: 'A' }],
      ['open', { id }],
      ['delete', { id }],
    ] as const)
      assert.equal(await code(name, value), 'workspace_missing');
  assert.equal(await code('restore', { id: TWO }), 'workspace_missing');
  assert.equal(
    await code('create', { workspace: TWO, name: 'A' }),
    'workspace_missing'
  );
  assert.deepEqual([sent, questions], [[], []]);
});

test('create and rename send the cleaned name and move no page', async (t) => {
  const { code, names, now, sent } = await setup(t);
  assert.equal(await code('create', { workspace: WS, name: ' Vườn ' }), null);
  assert.equal(await code('rename', { id: TWO, name: 'Tiệm bánh' }), null);
  assert.deepEqual(names(), ['Garden', 'Tiệm bánh', 'Vườn']);
  assert.equal(
    await code('rename', { id: TWO, name: 'Garden' }),
    'workspace_duplicate'
  );
  assert.equal(now.moved, 0);
  const before = sent.length;
  assert.equal(await code('rename', { id: TWO, name: 'Tiệm bánh' }), null);
  assert.equal(sent.length, before, 'the same name needs no change');
});

test('opening saves first, then moves the pages once', async (t) => {
  const { code, now, sent, state } = await setup(t);
  state.saves = false;
  assert.equal(await code('open', { id: TWO }), 'unsaved');
  assert.deepEqual([sent, now.moved], [[], 0]);
  state.saves = true;
  assert.equal(await code('open', { id: TWO }), null);
  assert.equal(state.start, TWO);
  assert.equal(now.moved, 1);
  assert.equal(await code('open', { id: TWO }), null);
  assert.deepEqual([sent.length, now.moved, now.saved], [1, 1, 2]);
});

test('opening is only said to be done once that project opens', async (t) => {
  const { code, now, sent, state } = await setup(t);
  state.missing = TWO;
  assert.equal(await code('open', { id: TWO }), 'project_unavailable');
  assert.equal(now.moved, 0);
  // The choice from before is back.
  assert.equal(state.start, ROOT);
  assert.equal(sent.length, 2);
  state.missing = null;
  state.instead['POST /api/workspaces/start'] = () => ({
    status: 200,
    body: { ok: 'yes' },
  });
  assert.equal(await code('open', { id: TWO }), 'unknown');
  assert.equal(now.moved, 1);
  delete state.instead['POST /api/workspaces/start'];
  // It was chosen, and then nobody can say what opens.
  state.checking = () => {
    state.instead['GET /api/workspaces'] = () => ({ status: 500, body: {} });
  };
  assert.equal(await code('open', { id: TWO }), 'unknown');
  assert.equal(now.moved, 2);
});

test('a choice that may not be back is never said to be back', async (t) => {
  const POST = 'POST /api/workspaces/start';
  const fine = { status: 200, body: { ok: true } };
  const broken = { status: 500, body: {} };
  for (const end of ['lost', 'unread', 'other'] as const) {
    const { code, now, sent, state } = await setup(t);
    state.missing = TWO;
    let posts = 0;
    state.instead[POST] = () => {
      posts += 1;
      if (posts === 1) {
        state.start = TWO;
        return fine;
      }
      if (end === 'lost') return broken;
      if (end === 'unread') {
        state.start = ROOT;
        state.instead['GET /api/workspaces'] = () => broken;
      }
      // Otherwise the first project opens, and the missing one stays chosen.
      return fine;
    };
    assert.equal(await code('open', { id: TWO }), 'unknown', end);
    assert.equal(now.moved, 1, end);
    assert.equal(sent.length, 2, 'nothing is tried again');
  }
});

test('text that is not saved stops whatever may load the pages anew', async (t) => {
  const { code, names, now, sent, state } = await setup(t);
  // Chosen, then deleted: the engine opens it again once it is restored.
  state.start = OLD;
  state.saves = false;
  assert.equal(await code('restore', { id: OLD }), 'unsaved');
  assert.equal(await code('delete', { id: TWO }), 'unsaved');
  assert.deepEqual([sent, now.moved], [[], 0]);
  assert.deepEqual(names(), ['Garden', 'Bakery']);
  state.saves = true;
  assert.equal(await code('restore', { id: OLD }), null);
  assert.equal(now.moved, 1);
});

test('the question names what goes, and no means nothing is sent', async (t) => {
  const { code, questions, sent, state, names } = await setup(t);
  state.answer = 0;
  assert.equal(await code('delete', { id: TWO }), 'cancelled');
  assert.deepEqual(sent, []);
  assert.deepEqual(names(), ['Garden', 'Bakery']);
  const [{ message, detail, buttons } = assert.fail()] = questions;
  assert.equal(message, 'Delete the project “Bakery”?');
  assert.match(detail, /Records: 4 · Chats: 2 · Memories: 1/);
  assert.match(
    detail,
    /restore it in Settings, Projects, for at least 30 days/
  );
  assert.doesNotMatch(detail, /using this project now/);
  assert.deepEqual(buttons, ['Cancel', 'Delete']);
});

test('a yes deletes this one project, and it can come back', async (t) => {
  const { code, names, now, sent } = await setup(t);
  assert.equal(await code('delete', { id: TWO }), null);
  assert.deepEqual(names(), ['Garden']);
  assert.deepEqual(sent, [
    `POST /api/workspaces/${TWO}/delete {"name":"Bakery"}`,
  ]);
  assert.equal(now.moved, 0, 'the project in use is another one');
  assert.equal(await code('restore', { id: TWO }), null);
  assert.equal(names().length, 2);
});

test('the only project stays, and nobody is asked about it', async (t) => {
  const { code, questions, sent, state } = await setup(t);
  state.projects.pop();
  assert.equal(await code('delete', { id: ROOT }), 'workspace_last');
  assert.deepEqual([sent, questions], [[], []]);
});

test('with the project in use gone, another one opens', async (t) => {
  const { code, now, questions, sent, state } = await setup(t);
  assert.equal(await code('delete', { id: ROOT }), null);
  assert.match(questions[0]?.detail ?? '', /at any time/);
  assert.match(questions[0]?.detail ?? '', /using this project now/);
  // The engine still names the deleted one, so the next in the list is chosen.
  assert.equal(state.start, TWO);
  assert.equal(sent.length, 2);
  assert.deepEqual([now.moved, now.saved], [1, 1]);
});

test('what changed during the question is not deleted', async (t) => {
  for (const change of ['name', 'holds', 'opens'] as const) {
    const { code, sent, state } = await setup(t);
    state.asking = () => {
      if (change === 'name') state.projects[1] = { id: TWO, name: 'Other' };
      if (change === 'holds') state.holds = { ...state.holds, records: 5 };
      if (change === 'opens') state.start = TWO;
    };
    assert.equal(await code('delete', { id: TWO }), 'project_changed');
    assert.deepEqual(sent, []);
  }
});

test('a change while the app looks at its own files stops it too', async (t) => {
  const { code, sent, state } = await setup(t);
  state.checking = () => {
    state.holds = { ...state.holds, memories: 2 };
  };
  assert.equal(await code('delete', { id: TWO }), 'project_changed');
  assert.deepEqual(sent, []);
});

test('a lock, another account, page or engine after the yes stops it', async (t) => {
  for (const at of ['asking', 'checking'] as const)
    for (const what of ['open', 'same', 'here', 'engine'] as const) {
      const { call, engine, sent, state } = await setup(t);
      state[at] = () => {
        if (what !== 'engine') state[what] = false;
        else if (engine.now) engine.now = { ...engine.now, secret: 'next' };
      };
      await call('delete', { id: TWO });
      assert.deepEqual(sent, [], `${at} ${what}`);
    }
});

test('changed files of the app, no engine or another one send nothing', async (t) => {
  const { code, engine, sent, state } = await setup(t);
  state.files = false;
  assert.equal(await code('open', { id: TWO }), 'failed');
  const { now } = engine;
  assert.ok(now);
  engine.now = { ...now, contract: null };
  assert.equal(await code('open', { id: TWO }), 'other_version');
  engine.now = null;
  assert.equal(await code('open', { id: TWO }), 'not_running');
  assert.deepEqual(sent, []);
});

test('an end that nobody knows is said to be unknown, and the pages look anew', async (t) => {
  const { code, now, state } = await setup(t);
  const broken = () => ({ status: 500, body: { error: 'internal_error' } });
  state.instead[`POST /api/workspaces/${TWO}/delete`] = broken;
  assert.equal(await code('delete', { id: TWO }), 'unknown');
  assert.equal(now.moved, 1);
  state.instead['POST /api/workspaces'] = () => ({ status: 200, body: {} });
  assert.equal(await code('create', { workspace: WS, name: 'A' }), 'unknown');
  // The engine's own no: then nothing changed, and no page moves.
  state.instead[`POST /api/workspaces/${TWO}/delete`] = () => ({
    status: 409,
    body: { error: 'project_database_unavailable' },
  });
  assert.equal(await code('delete', { id: TWO }), 'failed');
  assert.equal(now.moved, 1);
});

test('one change at a time', async (t) => {
  const { code, sent } = await setup(t);
  const both = await Promise.all([
    code('open', { id: TWO }),
    code('create', { workspace: WS, name: 'A' }),
  ]);
  assert.deepEqual(both, [null, 'busy']);
  assert.equal(sent.length, 1);
});

test('the question is whole in Vietnamese too', () => {
  const removal = {
    ...{ name: 'Vườn', workspace: 'Nhà', days: null, isInUse: true },
    ...{ records: 0, chats: 0, memories: 0 },
  };
  const vi = removalQuestion(removal, 'vi');
  const en = removalQuestion(removal, 'en');
  assert.equal(vi.message, 'Xóa dự án “Vườn”?');
  assert.deepEqual(vi.buttons, ['Hủy', 'Xóa']);
  assert.equal(vi.detail.split('\n').length, en.detail.split('\n').length);
});

test('leaving Projects, or a lock, ends a change that still waits', async (t) => {
  const changes: [string, object][] = [
    ['create', { workspace: WS, name: 'Kitchen' }],
    ['rename', { id: TWO, name: 'Kitchen' }],
    ['open', { id: TWO }],
    ['delete', { id: TWO }],
    ['restore', { id: OLD }],
  ];
  for (const what of ['stay', 'leave', 'lock'] as const)
    for (const [name, value] of changes) {
      const { sent, state, table } = await setup(t);
      const view = createPagesView({
        ...{ kind: 'settings', colour: '#ffffff', passing: false },
        bridge: {
          version: '0.7.0',
          engine: () => null,
          isOpen: () => true,
          maySend: () => true,
          mayLetOut: async () => false,
        },
        own: createOwnCalls([table], () => true),
        leaves: () => true,
        openLink() {},
        toOld() {},
        moved() {},
        lost() {},
      });
      const contents = seen.contents.at(-1) as FakeContents;
      await view.show('/settings/projects');
      const { mainFrame } = contents;
      // While the app's own files are looked at, right before it is sent.
      state.checking = () => {
        if (what === 'leave') {
          mainFrame.url = `${PAGES_ORIGIN}/#/settings/profile`;
          contents.emit('did-navigate-in-page', {}, mainFrame.url, true);
        } else if (what === 'lock') {
          // Open again at once, for the same person.
          setLocked(true);
          setLocked(false);
        }
      };
      contents.emit('before-mouse-event', {}, { type: 'mouseDown' });
      await contents.ipc.handlers.get('pages:own')?.(
        { senderFrame: mainFrame },
        `projects.${name}`,
        value
      );
      assert.equal(sent.length, what === 'stay' ? 1 : 0, `${name} ${what}`);
    }
});
