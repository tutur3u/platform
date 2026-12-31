import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { PageState } from '../src/main/this-mac/calls.ts';
import { hitOf } from '../src/main/this-mac/hit.ts';
import { aMac, event, note, task } from './this-mac-help.ts';
import { openWindow, tick } from './window-help.ts';

const NOBODY = '00000000-0000-4000-8000-000000000000';

/** The window with a planner that holds one entry of each kind. */
async function withEntries(t: TestContext, person: string | null) {
  const mac = await aMac(t);
  const start = person ? undefined : null;
  const made = await openWindow(t, start, undefined, person, mac);
  const store = await made.thisMac.storeToWrite();
  const list = store.lists()[0]?.id ?? '';
  const ids = {
    list,
    task: store.add('task', task(list, 'Rice')).id,
    event: store.add('event', event('Dentist')).id,
    note: store.add('note', note('Private')).id,
  };
  await tick();
  /** What the page itself asks for. */
  const call = async (name: string, given: object) => {
    const screens = made.own().find(({ url }) => url.endsWith('//this-mac/'));
    assert.ok(screens);
    const from = { senderFrame: screens.mainFrame };
    const ask = screens.ipc.handlers.get('this-mac:call');
    return (await ask?.(from, name, given)) as { value: unknown };
  };
  const state = async () => (await call('state', {})).value as PageState;
  return { ...made, call, ids, state, store };
}

test('only an entry of this screen that is still there can be opened', async (t) => {
  const { ids, store } = await withEntries(t, null);
  const { list, task, event, note } = ids;
  assert.deepEqual(hitOf(store, 'tasks', task), { kind: 'task', id: task });
  assert.deepEqual(hitOf(store, 'tasks', list), { kind: 'list', id: list });
  assert.deepEqual(hitOf(store, 'calendar', event), {
    kind: 'event',
    id: event,
  });
  for (const [screen, id] of [
    ['tasks', event],
    ['calendar', task],
    ['home', task],
    ['tasks', note],
    ['tasks', NOBODY],
    ['tasks', '../notes'],
    ['tasks', undefined],
  ] as const)
    assert.equal(hitOf(store, screen, id), null, `${screen} ${id}`);
  store.remove('task', task);
  assert.equal(hitOf(store, 'tasks', task), null);
  assert.equal(hitOf(null, 'tasks', list), null);
});

for (const person of [null, 'anna'])
  test(`a hit opens once, with ${person ?? 'nobody'} signed in`, async (t) => {
    const { app, ids, state } = await withEntries(t, person);
    app.apps.showHere('calendar', ids.event);
    await tick();
    const first = await state();
    assert.equal(first.screen, 'calendar');
    assert.deepEqual(first.hit, { kind: 'event', id: ids.event });
    assert.equal('hit' in (await state()), false);
  });

test('another screen chosen meanwhile opens without the hit', async (t) => {
  const { app, call, ids, press, state } = await withEntries(t, null);
  app.apps.showHere('calendar', ids.event);
  press('platform');
  await tick();
  const now = await state();
  assert.equal(now.screen, 'home');
  assert.equal('hit' in now, false);
  // The same with a click in the page.
  app.apps.showHere('calendar', ids.event);
  await call('show', { screen: 'home' });
  assert.equal('hit' in (await state()), false);
  // An ID that nobody has opens the app alone.
  app.apps.showHere('calendar', NOBODY);
  await tick();
  assert.equal((await state()).screen, 'calendar');
  assert.equal('hit' in (await state()), false);
});
