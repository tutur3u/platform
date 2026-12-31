import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mayAsk, mayAskPlace } from '../src/main/pages/apart.ts';
import { placeTurns } from '../src/main/places/window.ts';
import { withBoth } from './covers-help.ts';
import { at, sidebar, tick } from './window-help.ts';

/** A window in which Forms has our page for a workspace, and Mail has none. */
async function withPlaces(t: TestContext, isOn = true) {
  const words: (string | null)[] = [];
  sidebar.places = {
    opens: (app) => isOn && app === 'forms',
    at(word) {
      if (words.at(-1) !== word || words.length === 0) words.push(word);
    },
  };
  t.after(() => {
    sidebar.places = undefined;
  });
  return { ...(await withBoth(t)), words };
}

test('an app opens our page in a workspace, and the website while it is off', async (t) => {
  const out = await withPlaces(t);
  const before = out.web().length;
  out.press('forms');
  await tick();
  assert.deepEqual(out.pages.places, ['/forms']);
  assert.equal(out.top(), out.pages.view);
  const { active, here, saves } = out.marked();
  // It is no page of this Mac, and what is made in it isn't saved here.
  assert.deepEqual([active, here, saves], ['forms', false, null]);
  assert.equal(out.web().length, before);
  assert.deepEqual(out.words, ['personal']);
  // An app without a page of ours goes to the website, as before.
  out.press('mail');
  await tick();
  assert.match(out.web().at(-1)?.url ?? '', /\/mail\//);

  const off = await withPlaces(t, false);
  off.press('forms');
  await tick();
  assert.deepEqual(off.pages.places, []);
  assert.match(off.web().at(-1)?.url ?? '', /\/forms/);
});

test('a link to one entry opens on the website, a link to the app here', async (t) => {
  const out = await withPlaces(t);
  out.app.openAt(at('/forms/personal'), false);
  await tick();
  assert.deepEqual(out.pages.places, ['/forms']);
  const entry = at('/forms/personal/one');
  out.app.openAt(entry, true);
  await tick();
  assert.equal(out.web().at(-1)?.url, entry);
  assert.deepEqual(out.pages.places, ['/forms']);
});

test('what is typed for a workspace is saved before this Mac is chosen', async (t) => {
  const out = await withPlaces(t);
  out.press('forms');
  await tick();
  out.pages.saves = false;
  out.choose('Only on this Mac');
  await tick();
  assert.equal(out.pages.saved, 1);
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.pages.places.at(-1), '/forms');
  assert.equal(out.marked().here, false);
  assert.deepEqual(out.words, ['personal']);
  out.pages.saves = true;
  out.choose('Only on this Mac');
  await tick();
  assert.equal(out.pages.saved, 2);
  assert.equal(out.marked().here, true);
  assert.equal(out.words.at(-1), null);
});

test('the page is loaded anew for another place, once nothing is unsaved', async () => {
  const done: string[] = [];
  let isSaved = false;
  const pages = {
    item: 'forms',
    save: async () => isSaved,
    changed: (reason?: string) => void done.push(`tell ${reason}`),
    loadAnew: (item: string) => void done.push(`load ${item}`),
  };
  let heard = 0;
  const turns = placeTurns({
    opens: (app) => app === 'forms',
    pages: () => pages,
    changed: () => void (heard += 1),
  });
  turns.at('personal');
  turns.at('personal');
  await tick();
  assert.deepEqual([turns.word, heard, done], ['personal', 1, []]);
  turns.at('team');
  await tick();
  // The text of the person stays, and so does the page it is in.
  assert.deepEqual([turns.word, heard, done], ['team', 2, []]);
  isSaved = true;
  turns.at('team');
  await tick();
  assert.deepEqual(done, ['tell changing', 'load forms']);
  turns.at('team');
  await tick();
  assert.equal(done.length, 2);
  // A page that is only for this Mac stays as it is.
  pages.item = 'notes';
  turns.at(null);
  await tick();
  assert.deepEqual([turns.word, done.length], [null, 2]);
});

const ENTRY = '00000000-0000-4000-8000-000000000001';

test('an entry of this Mac opens once the page has left the workspace', async (t) => {
  const out = await withPlaces(t);
  const waiting: (() => void)[] = [];
  assert.ok(sidebar.places);
  sidebar.places.turned = (then) => void waiting.push(then);
  out.press('forms');
  await tick();
  // What is typed for the workspace could not be saved, so its page stays.
  out.pages.saves = false;
  out.app.apps.showHere('forms', ENTRY);
  await tick();
  assert.equal(out.pages.places.at(-1), '/forms');
  assert.deepEqual([out.marked().here, waiting.length], [false, 0]);
  out.pages.saves = true;
  out.app.apps.showHere('forms', ENTRY);
  await tick();
  assert.equal(out.words.at(-1), null);
  assert.equal(out.marked().here, true);
  // The document of the workspace would take the entry for its own.
  assert.equal(out.pages.places.at(-1), '/forms');
  assert.equal(waiting.length, 1);
  waiting[0]?.();
  assert.equal(out.pages.places.at(-1), `/forms/${ENTRY}`);
});

test('whoever waits for the next place hears of it after the page is loaded', async () => {
  const done: string[] = [];
  let isSaved = true;
  const pages = {
    item: 'tasks',
    save: async () => isSaved,
    changed() {},
    loadAnew: (item: string) => void done.push(`load ${item}`),
  };
  const turns = placeTurns({
    opens: (app) => app === 'tasks',
    pages: () => pages,
    changed() {},
  });
  turns.at('team');
  turns.turned(() => done.push('at once'));
  assert.deepEqual(done.splice(0), ['at once']);
  turns.at(null);
  turns.turned(() => done.push('one'));
  turns.turned(() => done.push('two'));
  assert.equal(done.length, 0);
  await tick();
  assert.deepEqual(done.splice(0), ['load tasks', 'two']);
  // The page stays with what is typed in it, and so nothing else opens.
  isSaved = false;
  turns.at('team');
  turns.turned(() => done.push('three'));
  await tick();
  isSaved = true;
  turns.at('team');
  await tick();
  assert.deepEqual(done.splice(0), ['load tasks']);
  // The person has gone to a page meanwhile that belongs to no place.
  turns.at(null);
  pages.item = 'chat';
  turns.turned(() => done.push('four'));
  await tick();
  assert.deepEqual(done, ['four']);
});

test('entries of a workspace are for the page of that app alone', () => {
  const modes = { tasks: 'read', notes: 'save', tools: 'read' } as const;
  type App = 'tasks' | 'notes' | 'tools' | 'chat';
  const may = (app: App, open: App, name: string) =>
    mayAskPlace(app, open, name, modes);
  assert.equal(may('tasks', 'tasks', 'at.tasks.list'), true);
  assert.equal(may('tasks', 'tasks', 'at.notes.list'), false);
  assert.equal(may('tasks', 'tasks', 'at.tasks.other'), false);
  assert.equal(may('tasks', 'tasks', 'at.tasks'), false);
  // Notes has a document of its own, which no other page may borrow.
  assert.equal(may('notes', 'notes', 'at.notes.read'), true);
  assert.equal(may('tools', 'notes', 'at.notes.read'), false);
  assert.equal(may('notes', 'tools', 'at.notes.read'), false);
  // In a shared document, only the page whose address is open may ask.
  assert.equal(may('chat', 'tools', 'at.tools.read'), true);
  assert.equal(may('tools', 'chat', 'at.tools.read'), false);
  assert.equal(mayAskPlace('tasks', 'tasks', 'at.tasks.list', {}), false);
  for (const view of ['settings', 'search'] as const)
    assert.equal(mayAsk(view, 'tasks', 'at.tasks.list', {}), false);
});
