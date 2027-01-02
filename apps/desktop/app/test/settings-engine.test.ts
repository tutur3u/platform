import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  engineControl,
  passive,
  visibleForStart,
} from '../src/main/settings/engine.ts';
import { memoryPreferences } from '../src/main/remembered/table.ts';
import { lumenSettings } from '../src/main/lumen-settings/table.ts';
import { aiModelsTable } from '../src/main/ai-models/table.ts';

test('a stopped engine stays stopped across all Settings reads, including after stale facts', async () => {
  let starts = 0;
  const host = {
    start: async () => {
      starts++;
      return true;
    },
    engine: () => null,
    isOpen: () => true,
    turn: () => () => true,
    project: async () => assert.fail('no project should be opened'),
    lockTurn: () => 0,
    hasKeys: false,
    keyPlace: () => null,
    hasKeychain: async () => false,
    watchRemoval: async () => async () => false,
    maySend: () => false,
    maySendKey: () => false,
    askKey: async () => assert.fail('unexpected key prompt'),
    askRemoval: async () => assert.fail('unexpected removal prompt'),
    chat: { chosen: null, choose: () => assert.fail('unexpected write') },
    kept: {
      read: () => ({ waiting: true }) as never,
      write: () => assert.fail('unexpected write'),
    },
    changed: () => assert.fail('unexpected change'),
  };
  const calls = createOwnCalls(
    [
      memoryPreferences(passive(host)),
      lumenSettings(passive(host)),
      aiModelsTable(passive(host)),
      engineControl(host.start),
    ],
    () => true
  );
  const ask = (name: string, clicked = false, value = {}) =>
    calls(name, value, {
      wasClicked: () => clicked,
      page: { project: null, isCurrent: () => true },
    });
  for (const name of [
    'memoryPreferences.learning',
    'memoryPreferences.use',
    ...['projects', 'datasets', 'data', 'history', 'profile'].map(
      (part) => 'lumenSettings.' + part
    ),
  ]) {
    const result = await ask(name);
    const code = name.startsWith('lumenSettings.') ? 'not_running' : 'offline';
    assert.deepEqual(result, { ok: true, value: { code } }, name);
  }
  // The names of the keys are there without it.
  assert.deepEqual(await ask('models.local'), {
    ok: true,
    value: { value: { waiting: true } },
  });
  assert.equal((await ask('settings.startEngine')).ok, false);
  assert.equal(
    (await ask('settings.startEngine', true, { unexpected: true })).ok,
    false
  );
  assert.equal(starts, 0);
  const visible = {
    view: 'settings',
    isBehind: () => false,
    wasClicked: () => false,
    page: { project: null, isCurrent: () => true },
  };
  for (const context of [
    { ...visible, view: 'apps' },
    { ...visible, isBehind: () => true },
    { ...visible, page: { project: null, isCurrent: () => false } },
  ]) {
    assert.equal((await calls('settings.startEngine', {}, context)).ok, false);
  }
  for (const value of [null, [], { unexpected: true }, 'start'])
    assert.equal(
      (await calls('settings.startEngine', value, visible)).ok,
      false
    );
  assert.equal(starts, 0);
  assert.deepEqual(await calls('settings.startEngine', {}, visible), {
    ok: true,
    value: true,
  });
  assert.equal(starts, 1);
});

test('lock and loss of foreground retire an outstanding demand', async () => {
  for (const reason of ['lock', 'hidden']) {
    let open = true;
    let behind = false;
    let starts = 0;
    const calls = createOwnCalls(
      [
        engineControl(async () => {
          starts++;
          if (reason === 'lock') open = false;
          else behind = true;
          return true;
        }),
      ],
      () => open
    );
    const request = () =>
      calls(
        'settings.startEngine',
        {},
        {
          view: 'settings',
          isBehind: () => behind,
          wasClicked: () => false,
          page: { project: null, isCurrent: () => true },
        }
      );
    assert.equal((await request()).ok, false);
    assert.equal((await request()).ok, false);
    assert.equal(starts, 1);
  }
});

test('the app must have a visible window accepting new work', () => {
  const window = {
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => true,
  };
  const host = { window, acceptsQuestions: () => true };
  assert.equal(visibleForStart(host), true);
  assert.equal(visibleForStart(null), false);
  assert.equal(visibleForStart({ window }), false);
  assert.equal(
    visibleForStart({ window, acceptsQuestions: () => false }),
    false
  );
  for (const change of [
    { isDestroyed: () => true },
    { isMinimized: () => true },
    { isVisible: () => false },
  ]) {
    assert.equal(
      visibleForStart({ ...host, window: { ...window, ...change } }),
      false
    );
  }
});
