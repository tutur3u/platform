import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { engineControl, passive } from '../src/main/settings/engine.ts';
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
    maySend: () => false,
    maySendKey: () => false,
    askKey: async () => assert.fail('unexpected key prompt'),
    askRemoval: async () => assert.fail('unexpected removal prompt'),
    chat: { chosen: null, choose: () => assert.fail('unexpected write') },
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
    'models.state',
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
  assert.equal((await ask('settings.startEngine')).ok, false);
  assert.equal(
    (await ask('settings.startEngine', true, { unexpected: true })).ok,
    false
  );
  assert.equal(starts, 0);
  assert.deepEqual(await ask('settings.startEngine', true), {
    ok: true,
    value: true,
  });
  assert.equal(starts, 1);
});
