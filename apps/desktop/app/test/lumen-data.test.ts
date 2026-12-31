import assert from 'node:assert/strict';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { nativeContract } from '../src/main/engine/contract.ts';
import { mayBackUp } from '../src/main/lumen-data/words.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';
import { CONTENT, EXPORT, fixture, folder, id, No } from './lumen-data-host.ts';

const NAMES = [
  'lumenData.export',
  'lumenData.exportAll',
  'lumenData.backup',
  'lumenData.addFiles',
] as const;
const EXPORT_STEPS = [
  'project',
  'GET /api/workspaces',
  'ask',
  'choose Example DAY.json',
  'GET /api/data/export',
];
const BACKUP_STEPS = [
  'project',
  'GET /api/workspaces',
  'GET /api/backups',
  'ask',
  'maySend',
  'GET /api/backups',
  'POST /api/backups',
  'GET /api/backups',
];

test('only Settings reaches them, after a click, with no value at all', async (t) => {
  const { run, steps, table } = fixture(t);
  assert.deepEqual(table.names, NAMES);
  assert.deepEqual(table.afterClick, NAMES);
  assert.deepEqual(table.asks, NAMES);
  for (const name of [
    ...NAMES,
    ...['restore', 'x'].map((call) => `lumenData.${call}`),
  ]) {
    const isKnown = NAMES.some((known) => known === name);
    assert.equal(mayAsk('settings', 'settings', name, {}), isKnown);
    for (const app of [
      ...APP_IDS,
      'home',
      'apps',
      'notifications',
      'team',
    ] as const)
      assert.equal(mayAsk('apps', app, name, {}), false, app);
    assert.equal(mayAsk('search', 'search', name, {}), false);
    for (const value of [null, 'x', [], { path: '/x' }, { project: id }])
      assert.deepEqual(await run(name, value), { code: 'invalid_request' });
  }
  assert.deepEqual(await run('lumenData.x'), { code: 'invalid_request' });
  assert.deepEqual(steps, []);
});

test('an export asks first, and then the file is there and only the person can read it', async (t) => {
  const { run, steps, questions, state } = fixture(t);
  assert.deepEqual(await run('lumenData.export'), { value: null });
  assert.deepEqual(steps, EXPORT_STEPS);
  assert.equal(questions.length, 1);
  assert.match(questions[0]?.detail ?? '', /anyone who has the file can read/);
  assert.deepEqual(readdirSync(folder), ['Example.json']);
  const path = state.path as string;
  assert.equal(readFileSync(path, 'utf8'), CONTENT);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('a no, a closed window and a wrong ending leave nothing behind', async (t) => {
  const { run, steps, state } = fixture(t);
  state.yes = false;
  assert.deepEqual(await run('lumenData.export'), { code: 'cancelled' });
  assert.ok(!steps.some((step) => step.startsWith('choose')));
  state.yes = true;
  state.path = null;
  assert.deepEqual(await run('lumenData.export'), { code: 'cancelled' });
  state.path = join(folder, 'Example.txt');
  assert.deepEqual(await run('lumenData.export'), { code: 'wrong_ending' });
  assert.ok(!steps.includes('GET /api/data/export'));
  assert.deepEqual(readdirSync(folder), []);
});

test('what is no export, or can’t be written, leaves the old file as it was', async (t) => {
  const { run, state } = fixture(t);
  const path = state.path as string;
  writeFileSync(path, 'old');
  const [dataset] = EXPORT.collections;
  for (const content of [
    '{"format":"something-else"}',
    // Cut off at the end, and in the middle of a record.
    CONTENT.slice(0, -1),
    CONTENT.slice(0, CONTENT.indexOf('One')),
    ...[
      { ...EXPORT, collections: undefined },
      { ...EXPORT, collections: {} },
      { ...EXPORT, exportedAt: undefined },
      { ...EXPORT, version: 2 },
      { ...EXPORT, facts: 'none' },
      { ...EXPORT, collections: [{ ...dataset, records: undefined }] },
      { ...EXPORT, collections: [{ ...dataset, records: [] }] },
      { ...EXPORT, collections: [{ ...dataset, fields: [{}] }] },
    ].map((one) => JSON.stringify(one)),
  ]) {
    state.content = content;
    const answer = await run('lumenData.export');
    assert.deepEqual(answer, { code: 'bad_answer' }, content);
    assert.deepEqual(readdirSync(folder), ['Example.json']);
    assert.equal(readFileSync(path, 'utf8'), 'old');
  }
  state.content = CONTENT;
  state.at['GET /api/data/export'] = () => new No(500, 'internal_error');
  assert.deepEqual(await run('lumenData.export'), { code: 'internal_error' });
  state.at = {};
  // A folder stands where the file should go, so the last step fails.
  state.path = join(folder, 'folder.json');
  mkdirSync(join(state.path, 'full'), { recursive: true });
  assert.deepEqual(await run('lumenData.export'), { code: 'not_saved' });
  assert.deepEqual(readdirSync(folder).sort(), ['Example.json', 'folder.json']);
  assert.equal(readFileSync(path, 'utf8'), 'old');
});

test('a lock while the file is written leaves the old one', async (t) => {
  const { run, steps, state } = fixture(t);
  const path = state.path as string;
  writeFileSync(path, 'old');
  // It locks as soon as the new file lies beside the old one.
  let wasBeside = false;
  Object.defineProperty(state, 'open', {
    get: () => {
      wasBeside ||= readdirSync(folder).length > 1;
      return !wasBeside;
    },
  });
  assert.deepEqual(await run('lumenData.export'), { code: 'cancelled' });
  assert.ok(wasBeside);
  assert.deepEqual(steps, EXPORT_STEPS);
  assert.deepEqual(readdirSync(folder), ['Example.json']);
  assert.equal(readFileSync(path, 'utf8'), 'old');
});

const CHANGES = {
  'the app locks': (state) => {
    state.open = false;
  },
  'somebody else signs in': (state) => {
    state.same = false;
  },
  'the page goes': (state) => {
    state.here = false;
  },
  'the engine starts anew': (state) => {
    if (state.engine) state.engine = { ...state.engine, secret: 'fake-other' };
  },
} satisfies Record<
  string,
  (state: ReturnType<typeof fixture>['state']) => void
>;
for (const [what, change] of Object.entries(CHANGES))
  test(`nothing more happens once ${what}, at any step`, async (t) => {
    const code = what === 'the engine starts anew' ? 'offline' : 'cancelled';
    for (const at of EXPORT_STEPS) {
      const { run, steps, state } = fixture(t);
      const path = state.path as string;
      writeFileSync(path, 'old');
      state.at[at] = () => change(state);
      assert.deepEqual(await run('lumenData.export'), { code }, at);
      assert.equal(steps.at(-1), at);
      assert.deepEqual(readdirSync(folder), ['Example.json']);
      assert.equal(readFileSync(path, 'utf8'), 'old');
      t.mock.restoreAll();
    }
    for (const at of ['project', 'GET /api/backups', 'ask', 'maySend']) {
      const { run, steps, state } = fixture(t);
      state.at[at] = () => change(state);
      assert.deepEqual(await run('lumenData.backup'), { code }, at);
      assert.ok(!steps.includes('POST /api/backups'));
      t.mock.restoreAll();
    }
    // Once it was sent, nobody can say that nothing was changed.
    const { run, state } = fixture(t);
    state.at['POST /api/backups'] = () => change(state);
    assert.deepEqual(await run('lumenData.backup'), { code: 'unknown' });
  });

test('a backup asks first, and counts once it is in the list', async (t) => {
  const { run, steps, questions, state } = fixture(t);
  state.times = [1_000, 2_000, 3_000];
  assert.deepEqual(await run('lumenData.backup'), { value: null });
  assert.deepEqual(steps, BACKUP_STEPS);
  assert.equal(questions.length, 1);
  state.times = [1_000];
  state.at['POST /api/backups'] = () => ({ name: 'hidden' });
  assert.deepEqual(await run('lumenData.backup'), { code: 'unknown' });
});

test('before the oldest backup goes, it asks and names it', async (t) => {
  const { run, steps, questions, state } = fixture(t);
  const day = (n: number) => Date.UTC(2026, 0, n, 12);
  // In no order, as a list may come.
  state.times = [day(3), day(1), day(5), day(2), day(4)];
  state.yes = false;
  assert.deepEqual(await run('lumenData.backup'), { code: 'cancelled' });
  assert.ok(!steps.includes('POST /api/backups'));
  assert.match(questions[0]?.detail ?? '', /backup from January 1, 2026 at/);
  state.yes = true;
  // Another one is made while the question is open.
  state.at.ask = () => {
    state.times = [...state.times.slice(1), day(6)];
  };
  assert.deepEqual(await run('lumenData.backup'), { code: 'changed' });
  assert.ok(!steps.includes('POST /api/backups'));
  state.at = {};
  assert.deepEqual(await run('lumenData.backup'), { value: null });
  assert.ok(steps.includes('POST /api/backups'));
  state.times = [1, 2, 3, 4, 5, 6, 7].map(day);
  await run('lumenData.backup');
  assert.match(questions.at(-1)?.detail ?? '', /the 3 oldest .* January 3/);
});

test('one made by somebody else never costs an old one unasked', async (t) => {
  const day = (n: number) => Date.UTC(2026, 0, n, 12);
  for (const count of [0, 1, 2, 3, 4, 5]) {
    const { run, steps, questions, state } = fixture(t);
    state.times = [1, 2, 3, 4, 5].slice(0, count).map(day);
    // After the question, and right before it would be sent.
    state.at.maySend = () => {
      state.times = [...state.times, day(6)].slice(-5);
    };
    assert.deepEqual(await run('lumenData.backup'), { code: 'changed' });
    assert.ok(!steps.includes('POST /api/backups'));
    assert.equal(questions.length, 1);
    t.mock.restoreAll();
  }
});

test('with any number there, a no makes none, and the question says what can go', async (t) => {
  const day = (n: number) => Date.UTC(2026, 0, n, 12);
  for (const count of [0, 1, 2, 3, 4, 5]) {
    const { run, steps, questions, state } = fixture(t);
    const there = [1, 2, 3, 4, 5].slice(0, count).map(day);
    state.times = there;
    state.yes = false;
    assert.deepEqual(await run('lumenData.backup'), { code: 'cancelled' });
    assert.ok(!steps.includes('POST /api/backups'));
    assert.deepEqual(state.times, there);
    assert.equal(questions.length, 1);
    const goes = count === 5 ? 1 : 0;
    const vi = mayBackUp('vi', 'Example', there, goes);
    const en = questions[0]?.detail ?? '';
    assert.deepEqual(questions[0], mayBackUp('en', 'Example', there, goes));
    assert.match(questions[0]?.message ?? '', /“Example”/);
    assert.match(vi.message, /“Example”/);
    // This one can delete, not only a later one.
    assert.match(
      en,
      goes ? /is permanently deleted/ : /making this one permanently deletes/
    );
    assert.match(en, /made at the same moment/);
    assert.match(vi.detail, /xóa vĩnh viễn/);
    assert.match(vi.detail, /được tạo cùng lúc/);
    assert.equal(/January 1, 2026 at/.test(en), count > 0);
    assert.equal(/1 tháng 1/.test(vi.detail), count > 0);
    t.mock.restoreAll();
  }
});

test('the engine’s no is a no, and anything unclear is not', async (t) => {
  const { run, state } = fixture(t);
  const at = 'POST /api/backups';
  state.at[at] = () => new No(409, 'backup_unavailable');
  assert.deepEqual(await run('lumenData.backup'), {
    code: 'backup_unavailable',
  });
  state.at[at] = () => new No(503, 'backup_unavailable');
  assert.deepEqual(await run('lumenData.backup'), { code: 'unknown' });
  // It was made, and then the list is refused. That is no no to the backup.
  let isMade = false;
  state.at = {
    [at]: () => {
      isMade = true;
    },
    'GET /api/backups': () => (isMade ? new No(409, 'locked') : undefined),
  };
  assert.deepEqual(await run('lumenData.backup'), { code: 'unknown' });
});

test('changed files of the app stop a backup', async (t) => {
  const { run, steps, state } = fixture(t);
  state.maySend = false;
  assert.deepEqual(await run('lumenData.backup'), { code: 'unprotected' });
  assert.ok(!steps.includes('POST /api/backups'));
});

test('the engine starts for it, and another version is left alone', async (t) => {
  const { run, steps, state, engine } = fixture(t);
  state.engine = null;
  assert.deepEqual(await run('lumenData.backup'), { value: null });
  assert.deepEqual(steps, ['start', ...BACKUP_STEPS]);
  state.engine = null;
  state.mayStart = false;
  assert.deepEqual(await run('lumenData.backup'), { code: 'offline' });
  steps.length = 0;
  // Its number says nothing. Only what it promises counts, and all of it.
  for (const contract of [
    undefined,
    null,
    {},
    { ...nativeContract, writeFormat: 24 },
    { ...nativeContract, readFormats: [22, 23] },
    { ...nativeContract, features: ['chat', 'models', 'web-state'] },
    { ...nativeContract, protections: [] },
    { ...nativeContract, more: true },
  ]) {
    state.engine = { ...engine, contract };
    for (const name of NAMES)
      assert.deepEqual(await run(name), { code: 'other_version' });
  }
  assert.deepEqual(steps, []);
});

test('nobody waits for the engine once the page, the account or the app is gone', async (t) => {
  for (const flag of ['here', 'same', 'open'] as const) {
    const { run, steps, state } = fixture(t);
    state.engine = null;
    state.at.start = () => {
      state[flag] = false;
    };
    assert.deepEqual(await run('lumenData.export'), { code: 'cancelled' });
    // The start was given up, so nothing runs that nobody needs.
    assert.equal(state.engine, null, flag);
    assert.deepEqual(steps, ['start']);
    t.mock.restoreAll();
  }
});
