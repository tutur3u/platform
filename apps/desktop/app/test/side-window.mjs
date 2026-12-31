// Usage: electron test/side-window.mjs light|dark <folder for pictures>, after
// `bun run build`, on a computer with a screen. It opens the sidebar's own page
// with its real script and channels, in a folder that is thrown away. The test
// stands in for the page of the open app, which here is Notes.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';

const [theme, pictures] = process.argv.slice(-2);
mkdirSync(pictures, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'side-window-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('user-data-dir', root);
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 60_000);

const TITLE = '<img src=x> "Plans" & <b>more</b>';
/** Longer than the pause between two lists. */
const PAUSE = 180;
const notes = (count, more = {}) => ({
  app: 'notes',
  name: 'Notes',
  create: { id: 'new', text: 'New note' },
  search: { label: 'Search notes', answers: '' },
  groups: [
    {
      id: 'today',
      text: 'Today',
      rows: Array.from({ length: count }, (_, at) => ({
        id: `note-${at}`,
        text: at ? `Note ${at}` : TITLE,
        icon: 'notes',
        menu: 'note',
        end: { shown: '14:05', said: 'changed at 14:05' },
      })),
    },
  ],
  selected: 'note-1',
  menus: { note: [{ id: 'delete', text: 'Delete', isDelete: true }] },
  ...more,
});

async function run() {
  const load = (name) => import(`../dist/main/${name}.js`);
  const [
    { createBarView },
    { SideFrame },
    { SideLists },
    { stringsFor },
    { setLocked, hasQuestion },
  ] = await Promise.all(
    ['bar-view', 'side/frame', 'side/lists', 'strings', 'lock/state'].map(load)
  );
  nativeTheme.themeSource = theme;
  const window = new BaseWindow({ width: 256, height: 640, show: false });
  let frame;
  const heard = [];
  const hints = [];
  const owner = {
    isNumbered: false,
    ask() {},
    tell: (event) => heard.push(event),
  };
  const lists = new SideLists();
  const bar = createBarView({
    text: stringsFor('en'),
    locale: 'en',
    hasLumen: true,
    hasPages: true,
    pins: () => undefined,
    rows: () => 3,
    hasSearch: () => true,
    open: (item) => frame.opening(item),
    press: (name) => name === 'back' && frame.back(),
    profile() {},
    hover() {},
    hint: (text) => hints.push(text),
  });
  const page = bar.view.webContents;
  const done = new Promise((resolve) => page.once('did-finish-load', resolve));
  window.contentView.addChildView(bar.view);
  const wide = (width) =>
    bar.view.setBounds({ x: 0, y: 0, width, height: 640 });
  wide(256);
  frame = new SideFrame({ window, bar: page, lists, toPage() {}, unfold() {} });
  await done;
  window.showInactive();
  bar.setProfile({ name: 'Test Person', unread: 0 });
  const state = {
    ...{ active: 'notes', signedIn: true, here: false },
    ...{ library: 'Personal', saves: null, leaving: false },
  };
  bar.update(state);
  const ask = (code) => page.executeJavaScript(code);
  /** What a person sees of it now. */
  const seen = (where) =>
    ask(
      `[...document.querySelectorAll(${JSON.stringify(where)})].filter((one) => one.checkVisibility()).length`
    );
  const click = async (where) => {
    await ask(`document.querySelector(${JSON.stringify(where)}).click()`);
    await sleep(80);
  };
  const key = async (keyCode) => {
    page.sendInputEvent({ type: 'keyDown', keyCode });
    page.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(60);
  };
  const focused = () =>
    ask(
      'document.activeElement.dataset.row ?? document.activeElement.localName'
    );
  const show = async (list) => {
    await sleep(PAUSE);
    lists.heard(owner, 'notes', 'show', list);
    await sleep(80);
  };
  /** Either the usual sidebar or the list of the app, and never both. */
  const only = async (isList, name) => {
    const back = '[data-press=back]';
    assert.equal(await seen(back), isList ? 1 : 0, `${name}: "Back"`);
    assert.equal(await seen('.side'), isList ? 1 : 0, `${name}: the list`);
    assert.equal(await seen('.apps'), isList ? 0 : 1);
    for (const usual of ['.library', '.search', '[data-app=settings]'])
      assert.equal(await seen(usual), 1, `${name}: ${usual}`);
    assert.equal(await seen('[data-profile]'), 1, `${name}: the person`);
    const wider = await ask(
      'document.documentElement.scrollWidth - innerWidth'
    );
    assert.ok(wider <= 0, `${name}: wider than the sidebar`);
    writeFileSync(
      join(pictures, `side-${theme}-${name}.png`),
      (await page.capturePage()).toPNG()
    );
    say(`ok    ${theme} ${name}`);
  };

  await sleep(300);
  await only(false, 'usual');
  const checkSearch = async (folded, long = false) => {
    const layout = await ask(`(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const library = box('.library');
      const search = box('.search');
      const fold = box('.fold');
      return {
        gap: search.top - library.bottom,
        beside: search.left >= library.right && Math.abs(search.top + search.height/2 - library.top - library.height/2) < 1,
        below: box('.workspace').bottom > Math.max(search.bottom, library.bottom),
        short: document.querySelector('.library span.online').scrollWidth > box('.library span.online').width,
        name: document.querySelector('.search').ariaLabel,
        offset: search.left + search.width / 2 - library.left - library.width / 2,
        line: getComputedStyle(document.querySelector('.workspace')).borderBottomWidth,
        fold: [fold.left, fold.top, fold.right],
      };
    })()`);
    assert.ok(
      folded ? layout.gap >= 0 && Math.abs(layout.offset) < 0.6 : layout.beside
    );
    assert.ok(layout.below);
    assert.equal(layout.name, 'Search');
    if (long) assert.ok(layout.short);
    assert.equal(layout.line, '1px');
    if (folded) {
      const [left, top, right] = layout.fold;
      assert.ok(
        top >= 52 && left >= 0 && right <= 72,
        'clear of window controls'
      );
      assert.equal(right - left, 32);
    } else assert.ok(layout.fold[0] >= 80 && layout.fold[2] <= 256);
    hints.length = 0;
    await ask(
      "document.querySelector('.search').blur(); document.querySelector('.search').focus()"
    );
    await sleep(60);
    assert.equal(hints.at(-1), 'Search ⌘K');
    assert.equal(await seen('[data-press=fold]'), 1);
    assert.equal(await seen('[data-press=auto]'), 0);
    assert.equal(
      await ask('document.documentElement.dataset.folded'),
      folded ? 'yes' : 'no'
    );
  };
  await checkSearch(false);
  bar.setFolded(true);
  wide(120);
  await sleep(120);
  await checkSearch(true);
  bar.setFolded(false);
  wide(256);

  bar.update({
    ...state,
    library: 'An exceptionally long workspace name '.repeat(4),
  });
  await ask("document.documentElement.style.fontSize = '24px'");
  await sleep(120);
  await checkSearch(false, true);
  await only(false, 'long');
  await ask("document.documentElement.style.removeProperty('font-size')");
  bar.update(state);
  lists.at(owner, 'notes');
  await sleep(80);
  assert.equal(await seen('.side-quiet'), 4);
  await only(true, 'loading');
  await show(notes(40));
  assert.equal(await seen('.side-quiet'), 0);
  assert.equal(await seen('.side-list img, .side-list b'), 0);
  assert.equal(
    await ask(`document.querySelector('[data-row=note-0] .words').textContent`),
    TITLE
  );
  assert.equal(await seen('[data-row][aria-current=page]'), 1);
  await only(true, 'list');
  const plus = await ask(`(() => {
    const use = document.querySelector('.side-act use');
    const { width, height } = use.getBBox();
    return use.getAttribute('href') === '#i-plus' && width > 0 && height > 0;
  })()`);
  assert.ok(plus, 'the new note button still draws its plus');

  await click('[data-row=note-3]');
  assert.deepEqual(heard.pop(), { is: 'open', id: 'note-3' });
  await click('.side-act');
  assert.deepEqual(heard.pop(), { is: 'do', action: 'new' });

  // The keyboard goes from row to row, and a new list leaves it where it is.
  window.focus();
  await click('.side-apps');
  lists.heard(owner, 'notes', 'focus', 'selected');
  await sleep(120);
  assert.equal(await seen('.apps'), 0);
  assert.equal(await seen('.side-list :focus'), 1);
  await key('Down');
  const at = await focused();
  await show(notes(40, { hint: 'These are the newest notes.' }));
  assert.equal(await focused(), at);
  await key('Delete');
  assert.deepEqual(heard.pop(), { is: 'menu', id: at, action: 'delete' });
  // Held, a key does its work once. The control is the first press.
  const held = async (keyCode, where, event) => {
    await ask(`document.querySelector('${where}').focus()`);
    heard.length = 0;
    page.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Return') page.sendInputEvent({ type: 'char', keyCode });
    for (let count = 0; count < 10; count += 1)
      page.sendInputEvent({
        ...{ type: 'keyDown', keyCode },
        modifiers: ['isautorepeat'],
      });
    page.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(120);
    assert.deepEqual(heard.splice(0), [event]);
  };
  const deleted = { is: 'menu', id: 'note-5', action: 'delete' };
  await held('Backspace', '[data-row=note-5]', deleted);
  await held('Return', '.side-act', { is: 'do', action: 'new' });
  await only(true, 'keyboard');

  await click('.side-apps');
  lists.heard(owner, 'notes', 'focus', 'search');
  await sleep(120);
  assert.equal(await focused(), 'input');
  for (const letter of 'plan')
    page.sendInputEvent({ type: 'char', keyCode: letter });
  await sleep(400);
  assert.deepEqual(heard.pop(), { is: 'search', text: 'plan' });
  const nothing = { text: 'No notes found' };
  await show(
    notes(0, {
      groups: [],
      search: { label: 'Search notes', answers: 'plan' },
      message: nothing,
    })
  );
  assert.equal(await seen('.side-note'), 1);
  await only(true, 'nothing-found');

  // The lock comes while words are typed and the menu of a row is open.
  await show(notes(40, { heard: 'Forty notes' }));
  lists.heard(owner, 'notes', 'focus', 'search');
  await sleep(120);
  for (const letter of 'secret')
    page.sendInputEvent({ type: 'char', keyCode: letter });
  await sleep(40);
  const left = () =>
    ask(`[...document.querySelectorAll('.side, .side *')].flatMap((one) => [
      one.value, one.title, one.placeholder, one.ariaLabel, one.dataset.row,
      ...[...one.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data),
    ]).filter((word) => /note|plans|secret|today/i.test(word ?? ''))`);
  assert.ok((await left()).includes('secret'), 'the words are typed');
  assert.ok((await left()).length > 40);
  const { x, y } = await ask(
    `(({ x, y }) => ({ x, y }))(document.querySelector('[data-row=note-1]').getBoundingClientRect())`
  );
  await ask(
    `document.querySelector('[data-row=note-1] .dots').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: ${x + 8}, clientY: ${y + 8} }))`
  );
  for (let time = 0; time < 40 && !hasQuestion(); time += 1) await sleep(50);
  assert.ok(hasQuestion(), 'the menu of the row is open');
  heard.length = 0;
  setLocked(true);
  for (let time = 0; time < 40 && hasQuestion(); time += 1) await sleep(50);
  assert.equal(hasQuestion(), false, 'the menu closes with the lock');
  lists.heard(owner, 'notes', 'show', notes(40));
  // Longer than the pause before typed words are sent.
  await sleep(400);
  assert.deepEqual(await left(), []);
  assert.deepEqual(heard, []);
  await only(true, 'locked');
  setLocked(false);
  await show(notes(40));
  assert.equal((await seen('[data-row]')) > 0, true);
  assert.equal(
    await ask(`document.querySelector('.side-find input').value`),
    ''
  );

  // "Back" and the way in again: each side stands where it was left.
  await show(notes(40));
  const list = `document.querySelector('.side-list')`;
  await ask(`${list}.scrollTop = 300`);
  await sleep(80);
  await click('.side-apps');
  assert.equal(await seen('.apps'), 1);
  assert.equal(await seen('.side-list'), 0);
  await key('Escape');
  assert.equal(await seen('.apps'), 0);
  assert.equal(await ask(`${list}.scrollTop`), 300);
  await click('[data-press=back]');
  await only(false, 'back');
  await click('.apps [data-app=notes]');
  assert.equal(await ask(`${list}.scrollTop`), 300);
  await only(true, 'again');

  await click('.side-apps');
  assert.equal(await seen('.apps'), 1);
  bar.setFolded(true);
  wide(120);
  await sleep(120);
  // Folded, only Back leads to the apps, and the list is there again.
  assert.equal(await seen('.side-apps, .apps'), 0);
  assert.equal(await seen('[data-press=back]'), 1);
  assert.equal(await seen('.side-find, .side-name, .side-end'), 0);
  assert.ok((await seen('[data-row]')) > 0);
  await only(true, 'folded');
  await click('[data-press=back]');
  assert.equal(await seen('.apps [data-app=apps]'), 1);
  await click('.apps [data-app=notes]');
  await only(true, 'folded again');
  bar.setFolded(false);
  wide(256);

  const start = performance.now();
  await sleep(PAUSE);
  lists.heard(owner, 'notes', 'show', notes(2_000));
  await ask(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
  );
  say(`note  2,000 rows: ${Math.round(performance.now() - start - PAUSE)} ms`);
  assert.equal(
    await ask(`document.querySelectorAll('[data-row]').length`),
    2_000
  );

  // Long titles, and a new list as often as one is taken.
  const long = (turn) => {
    const [group] = notes(2_000).groups;
    const rows = group.rows.map((row, at) => ({
      ...row,
      text: `Kế hoạch họp nhóm và những việc cần làm trong tuần ${turn}-${at} `
        .repeat(3)
        .slice(0, 190)
        .trim(),
    }));
    return notes(2_000, { groups: [{ ...group, rows }] });
  };
  await ask(`{
    window.gaps = [];
    let last = performance.now();
    const next = (now) => { gaps.push(now - last); last = now; requestAnimationFrame(next); };
    requestAnimationFrame(next);
  }`);
  const made = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(long);
  const taken = [];
  for (const one of made) {
    const from = performance.now();
    lists.heard(owner, 'notes', 'show', one);
    taken.push(performance.now() - from);
    await sleep(100);
  }
  await sleep(PAUSE);
  const worst = (all) => Math.round(Math.max(...all));
  say(
    `note  a new list of 2,000 long rows every 100 ms: the main process works ${worst(taken)} ms for one, and the sidebar stands still for ${worst(await ask('gaps'))} ms at most`
  );

  // Nothing to show is no loading, and no word of the last list is left.
  await show(null);
  assert.equal(await seen('.side-quiet'), 0);
  assert.equal(
    await ask(`document.body.textContent.includes('Note 1')`),
    false
  );
  lists.at(owner, 'lms');
  await sleep(80);
  await only(false, 'not-moved');
}

app.whenReady().then(async () => {
  let failed = false;
  try {
    await run();
  } catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
  }
  clearTimeout(stop);
  say(failed ? 'RESULT RED' : 'RESULT GREEN');
  for (const window of BaseWindow.getAllWindows()) window.destroy();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed ? 1 : 0);
});
