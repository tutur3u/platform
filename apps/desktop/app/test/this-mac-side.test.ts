import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { WebContents } from 'electron';
import { setLocked } from '../src/main/lock/state.ts';
import { SideLists, type SidePage } from '../src/main/side/lists.ts';
import { PageSide } from '../src/main/this-mac/side.ts';
import type { SideList } from '../src/shared/side/list.ts';

// Notes has moved to the sidebar, so it stands for Tasks and Calendar here.
const listOf = (app: SideList['app'], text = 'Private'): SideList => ({
  ...{ app, name: app },
  groups: [{ id: 'all', rows: [{ id: 'one', text }] }],
});
const PRESS = { is: 'open', id: 'one' };

function thePage(t: TestContext) {
  t.after(() => setLocked(false));
  let time = 0;
  const lists = new SideLists(() => (time += 1_000));
  const heard: [event: unknown, number: number][] = [];
  const mainFrame = {};
  const contents = {
    ipc: new EventEmitter(),
    isDestroyed: () => false,
    send: (_channel: string, event: unknown, number: number) =>
      heard.push([event, number]),
  };
  const side = new PageSide(
    contents as unknown as WebContents,
    lists,
    ({ senderFrame }) => (senderFrame as object) === mainFrame
  );
  const show = (list: unknown, number: unknown, from: object = mainFrame) =>
    contents.ipc.emit('this-mac:side', { senderFrame: from }, list, number);
  /** The number of the last ask. */
  const asked = () => heard.findLast(([event]) => event === null)?.[1];
  const title = () => lists.now?.list?.groups[0]?.rows[0]?.text;
  return { asked, heard, lists, show, side, title };
}

test('nobody is asked before the document and its planner are there', (t) => {
  const { asked, heard, show, side, title } = thePage(t);
  side.at('notes');
  show(listOf('notes'), 1);
  assert.deepEqual([heard, title()], [[], undefined]);
  side.ready();
  show(listOf('notes'), asked());
  assert.equal(title(), 'Private');
});

test('another frame, a wrong app and a wrong number are not heard', (t) => {
  const { asked, show, side, title } = thePage(t);
  side.ready();
  side.at('notes');
  const number = asked();
  show(listOf('notes'), number, {});
  show(listOf('chat'), number);
  for (const wrong of [undefined, null, String(number), Number(number) - 1])
    show(listOf('notes'), wrong);
  assert.equal(title(), undefined);
  show(listOf('notes'), number);
  assert.equal(title(), 'Private');
});

test('a list or a press from before a switch means nothing after it', (t) => {
  const { asked, heard, lists, show, side, title } = thePage(t);
  side.ready();
  side.at('notes');
  const before = asked();
  show(listOf('notes'), before);
  side.at('chat');
  show(listOf('notes', 'Late'), before);
  show(listOf('chat', 'Late'), before);
  assert.equal(title(), undefined);
  show(listOf('chat'), asked());
  heard.length = 0;
  assert.equal(lists.did(before, PRESS), false);
  assert.deepEqual(heard, []);
  assert.equal(lists.did(asked() ?? lists.now?.number, PRESS), true);
  assert.deepEqual(heard, [[PRESS, lists.now?.number]]);
});

test('lock, a new document and Home each empty the list', (t) => {
  const { asked, lists, show, side, title } = thePage(t);
  side.ready();
  side.at('notes');
  const fill = () => {
    show(listOf('notes'), asked());
    assert.equal(title(), 'Private');
  };
  fill();
  setLocked(true);
  assert.equal(title(), undefined);
  show(listOf('notes'), asked());
  setLocked(false);
  assert.equal(title(), undefined);
  fill();
  // A reload, a crash and another planner all come this way.
  const old = asked();
  side.gone();
  show(listOf('notes', 'Old'), old);
  show(listOf('notes', 'Old'), lists.now?.number);
  assert.equal(title(), undefined);
  side.ready();
  fill();
  side.at('home');
  assert.equal(lists.now, null);
});

test('only the page in front has the sidebar', (t) => {
  const { asked, heard, lists, show, side, title } = thePage(t);
  const told: unknown[] = [];
  const own: SidePage = {
    isNumbered: false,
    ask() {},
    tell: (event) => told.push(event),
  };
  side.ready();
  side.at('chat');
  show(listOf('chat'), asked());
  lists.at(own, 'notes');
  assert.equal(title(), undefined);
  // The one that has left reports late, and takes nothing away.
  lists.heard(own, 'notes', 'show', listOf('notes', 'Mine'));
  side.at('home');
  side.gone();
  assert.equal(title(), 'Mine');
  heard.length = 0;
  assert.equal(lists.did(lists.now?.number, PRESS), true);
  assert.deepEqual([told, heard], [[PRESS], []]);
});
