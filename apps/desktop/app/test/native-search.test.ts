import assert from 'node:assert/strict';
import test from 'node:test';
import { searchTable } from '../src/main/search/table.ts';

test('search redirects old shortcuts only when the local page exists', async () => {
  const opened: string[] = [];
  const pins = ['lumen', 'chat', 'tasks'] as const;
  let local = false;
  const table = searchTable({
    mac: {
      situation: async () => {
        throw new Error('unexpected store access');
      },
      store: null,
    },
    isOn: () => true,
    has: () => local,
    open: () => assert.fail('unexpected entry'),
    close: () => assert.fail('unexpected close'),
    pins: () => pins,
    openApp: (app) => opened.push(app),
  });
  const ask = (name: string, value: unknown) =>
    table.run(name, value, () => true, {
      project: null,
      isCurrent: () => true,
    });
  for (const app of ['research', 'lumen'])
    assert.deepEqual(await ask('search.app', { app }), {
      ok: false,
      why: 'not-allowed',
    });
  assert.deepEqual(await ask('search.pins', {}), {
    ok: true,
    value: ['chat', 'tasks'],
  });
  assert.deepEqual(pins, ['lumen', 'chat', 'tasks']);
  local = true;
  for (const app of ['lumen', 'research', 'chat', 'mira', 'rewise'])
    assert.deepEqual(await ask('search.app', { app }), {
      ok: true,
      value: null,
    });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, ['lumen', 'lumen', 'chat', 'lumen', 'lumen']);
});
