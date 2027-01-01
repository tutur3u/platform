import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { SideLists } from '../src/main/side/lists.ts';
import type { SideList } from '../src/shared/side/list.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const LIST: SideList = {
  app: 'calendar',
  name: 'Calendar',
  groups: [{ id: 'all', rows: [{ id: 'open', text: 'Private' }] }],
};

/** Nobody is signed in, and the app has no other pages of its own. */
async function withTasks(t: TestContext) {
  sidebar.side = new SideLists();
  t.after(() => {
    sidebar.side = undefined;
    setLocked(false);
  });
  const made = await openWindow(t, null, undefined, null);
  made.press('calendar');
  await tick();
  const [screens] = made.own();
  assert.ok(screens);
  const state = () =>
    made.bar.last.get('side:state')?.[0] as {
      app: string | null;
      number: number;
      list: SideList | null;
    };
  const show = (number = state().number) =>
    screens.ipc.emit(
      'this-mac:side',
      { senderFrame: screens.mainFrame },
      LIST,
      number
    );
  return { ...made, screens, show, state };
}

test('Calendar of this Mac shows its list in the sidebar', async (t) => {
  const { bar, screens, show, state } = await withTasks(t);
  assert.equal(state().app, 'calendar');
  assert.deepEqual(screens.last.get('this-mac:side'), [null, state().number]);
  show();
  assert.deepEqual(state().list?.groups, LIST.groups);
  const event = { is: 'open', id: 'open' };
  bar.ipc.emit('side:event', {}, state().number, event);
  assert.deepEqual(screens.last.get('this-mac:side'), [event, state().number]);
});

test('the list goes with the lock, and with another screen', async (t) => {
  const { press, screens, show, state } = await withTasks(t);
  show();
  const before = state().number;
  setLocked(true);
  assert.equal(state().list, null);
  setLocked(false);
  show(before);
  assert.equal(state().list, null);
  assert.deepEqual(screens.last.get('this-mac:side'), [null, state().number]);
  press('mac');
  await tick();
  assert.deepEqual([state().app, state().list], [null, null]);
});
