import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setLocked } from '../src/main/lock/state.ts';
import { sideListOf } from '../src/main/side/check.ts';
import { type SidePage, SideLists } from '../src/main/side/lists.ts';
import {
  SIDE_COLOURS,
  type SideEvent,
  type SideList,
} from '../src/shared/side/list.ts';

/** Longer than the pause between two lists. */
const PAUSE = 150;
const OPEN: SideEvent = { is: 'open', id: 'row' };

const list = (app: 'notes' | 'chat', colour?: string): unknown => ({
  app,
  name: 'List',
  groups: [{ id: 'all', rows: [{ id: 'row', text: 'Row', colour }] }],
});

function fake(isNumbered: boolean) {
  const asks: number[] = [];
  const told: [SideEvent, number][] = [];
  const page: SidePage = {
    isNumbered,
    ask: (number) => asks.push(number),
    tell: (event, number) => told.push([event, number]),
  };
  return { page, asks, told };
}

/** Two pages: one as the app's own pages, one as the pages of this Mac. */
function both() {
  let time = 0;
  const lists = new SideLists(() => (time += 1_000));
  return { lists, own: fake(false), mac: fake(true) };
}

test('only the page in front is heard, and only it can give up its place', () => {
  const { lists, own, mac } = both();
  lists.at(own.page, 'notes');
  lists.heard(mac.page, 'notes', 'show', list('notes'), lists.now?.number);
  assert.equal(lists.now?.list, null);
  lists.heard(own.page, 'notes', 'show', list('notes'));
  assert.ok(lists.now?.list);
  lists.at(mac.page, null);
  lists.gone(mac.page);
  lists.renew(mac.page);
  assert.ok(lists.now?.list);
  assert.deepEqual(mac.asks, []);
  lists.at(own.page, null);
  assert.equal(lists.now, null);
});

test('the same app on another page is another list', () => {
  const { lists, own, mac } = both();
  lists.at(own.page, 'notes');
  lists.heard(own.page, 'notes', 'show', list('notes'));
  const before = lists.now!.number;
  lists.at(mac.page, 'notes');
  assert.equal(lists.now?.list, null);
  assert.notEqual(lists.now?.number, before);
  assert.deepEqual(mac.asks, [lists.now?.number]);
});

test('a late list or press of before a switch does nothing', () => {
  const { lists, own, mac } = both();
  lists.at(mac.page, 'chat');
  const early = mac.asks.at(-1);
  lists.heard(mac.page, 'chat', 'show', list('chat'));
  assert.equal(lists.now?.list, null, 'no number');
  lists.heard(mac.page, 'chat', 'show', list('chat'), early);
  assert.ok(lists.now?.list);

  lists.at(own.page, 'notes');
  assert.equal(lists.did(early, OPEN), false);
  lists.heard(own.page, 'notes', 'show', list('notes'));
  const inNotes = lists.now!.number;

  lists.at(mac.page, 'chat');
  assert.equal(lists.did(inNotes, OPEN), false);
  lists.heard(mac.page, 'chat', 'show', list('chat'), early);
  assert.equal(lists.now?.list, null);
  const late = mac.asks.at(-1);
  lists.heard(mac.page, 'chat', 'show', list('chat'), late);
  assert.equal(lists.did(late, OPEN), true);
  assert.deepEqual(mac.told, [[OPEN, late]]);
  assert.deepEqual(own.told, []);
});

test('a list that waits its turn goes with the switch', async () => {
  const lists = new SideLists(() => 0);
  const own = fake(false);
  const mac = fake(true);
  lists.at(own.page, 'notes');
  lists.heard(own.page, 'notes', 'show', list('notes'));
  lists.heard(own.page, 'notes', 'show', list('notes'));
  lists.at(mac.page, 'notes');
  await sleep(PAUSE);
  assert.equal(lists.now?.list, null);
});

test('an app that keeps its own list still takes the place', () => {
  const { lists, own, mac } = both();
  lists.at(own.page, 'notes');
  lists.heard(own.page, 'notes', 'show', list('notes'));
  lists.at(mac.page, 'lms');
  assert.equal(lists.now, null);
  lists.heard(own.page, 'notes', 'show', list('notes'));
  assert.equal(lists.now, null);
});

test('gone asks nothing, renew asks again, and a lock empties', (t) => {
  t.after(() => setLocked(false));
  const { lists, mac } = both();
  lists.at(mac.page, 'chat');
  lists.gone(mac.page);
  assert.equal(mac.asks.length, 1);
  lists.renew(mac.page);
  assert.equal(mac.asks.at(-1), lists.now?.number);
  lists.heard(mac.page, 'chat', 'show', list('chat'), mac.asks.at(-1));
  setLocked(true);
  assert.equal(lists.now?.list, null);
  lists.heard(mac.page, 'chat', 'show', list('chat'), lists.now?.number);
  assert.equal(lists.now?.list, null);
  setLocked(false);
  assert.equal(mac.asks.length, 3);
});

test('the keyboard moves only for the number of the last ask', () => {
  const { lists, mac } = both();
  const moved: string[] = [];
  lists.listen(
    () => {},
    (where) => moved.push(where)
  );
  lists.at(mac.page, 'chat');
  const number = mac.asks.at(-1)!;
  lists.heard(mac.page, 'chat', 'show', list('chat'), number);
  lists.heard(mac.page, 'chat', 'focus', 'search', number - 1);
  lists.heard(mac.page, 'chat', 'focus', 'selected', number);
  assert.deepEqual(moved, ['selected']);
});

test('a row has one of the six colours, or none', () => {
  for (const colour of [undefined, ...SIDE_COLOURS])
    assert.ok(sideListOf(list('notes', colour), 'notes'), colour);
  for (const colour of ['pink', '#ff0000', ''])
    assert.equal(sideListOf(list('notes', colour), 'notes'), null, colour);
});
