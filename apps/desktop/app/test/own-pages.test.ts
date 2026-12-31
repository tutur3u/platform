import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { type FakeContents, own, seen, session } from './fake-electron.ts';
import { SideLists } from '../src/main/side/lists.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createOwnPages } = await import('../src/main/pages/own-pages.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

function thePages() {
  const now = { changes: 0 };
  const pages = createOwnPages({
    side: new SideLists(),
    apps: ['notes'],
    colour: '#ffffff',
    calls: async () => ({ ok: true, value: null }),
    openLink() {},
    leaves: () => false,
    closes: async () => false,
    changed() {
      now.changes += 1;
    },
  });
  const contents = () => seen.contents.at(-1) as FakeContents;
  /** The page says where it is. */
  const arrive = (place: string) => {
    const url = `${PAGES_ORIGIN}/#${place}`;
    contents().emit('did-navigate-in-page', {}, url, true);
  };
  const asked = () => contents().last.get('pages:go')?.[0];
  return { arrive, asked, contents, now, pages };
}

test('the bar marks where the page is, not where it was asked to go', async () => {
  const { arrive, asked, now, pages } = thePages();
  pages.go('/notes');
  assert.equal(pages.place, null);
  await pages.open();
  assert.equal(pages.item, 'notes');
  assert.equal(pages.place, '/notes');
  arrive('/notes/one');
  assert.equal(pages.place, '/notes/one');
  // Something isn't saved, so the page stays.
  pages.go('/contacts');
  assert.equal(asked(), '/contacts');
  assert.equal(pages.item, 'notes');
  // The next click asks again.
  pages.go('/notes');
  pages.go('/contacts');
  assert.equal(asked(), '/contacts');
  const before = now.changes;
  arrive('/contacts/new');
  assert.equal(pages.item, 'contacts');
  assert.equal(now.changes, before + 1);
  await pages.close();
});

test('a place chosen while the page loads is gone to', async () => {
  const { asked, pages } = thePages();
  const opened = pages.open();
  pages.go('/notes/one');
  assert.equal(pages.item, 'notes');
  await opened;
  assert.equal(asked(), '/notes/one');
  await pages.close();
});

test('at the lock a page is told to clear itself, also while it still loads', async () => {
  const { contents, pages } = thePages();
  const opened = pages.open();
  assert.equal(pages.state, 'starting');
  // Its document is there, and may have asked for a text.
  contents().arrive(`${PAGES_ORIGIN}/#/notes`);
  setLocked(true);
  assert.ok(contents().told.includes('pages:clear'));
  setLocked(false);
  await opened;
  contents().told.length = 0;
  setLocked(true);
  assert.deepEqual(contents().told, ['pages:clear']);
  setLocked(false);
  assert.deepEqual(contents().told, ['pages:clear', 'pages:change']);
  await pages.close();
});

test('an app that failed opens again where the person has left it', async () => {
  const { arrive, contents, pages } = thePages();
  pages.go('/notes');
  await pages.open();
  arrive('/notes/one');
  const urls: string[] = [];
  let isThere = false;
  contents().loadURL = async (url) => {
    urls.push(url);
    if (!isThere) throw new Error('not there');
  };
  contents().emit('render-process-gone');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pages.state, 'failed');
  pages.go('/notes');
  const again = pages.open();
  // Chosen while it was loading, and kept although that failed.
  pages.go('/contacts');
  await again;
  assert.equal(pages.state, 'failed');
  isThere = true;
  await pages.open();
  assert.deepEqual(
    urls.map((url) => url.replace(PAGES_ORIGIN, '')),
    ['/#/notes/one', '/#/notes/one', '/#/contacts']
  );
  await pages.close();
});

test('with another planner the app opens at its list, once that is there', async () => {
  const { contents, pages } = thePages();
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  pages.go('/notes/one');
  await pages.open();
  const before = contents();
  let end: (value?: unknown) => void = () => {};
  const renewed = pages.renew(
    () =>
      new Promise((resolve) => {
        end = resolve;
      })
  );
  await turn();
  assert.equal(before.destroyed, true);
  assert.equal(pages.state, 'closed');
  const opened = pages.open();
  await turn();
  assert.equal(pages.state, 'starting');
  assert.equal(contents().url, '');
  end();
  await Promise.all([renewed, opened]);
  assert.equal(contents().url, `${PAGES_ORIGIN}/#/notes`);
  // It may fail. Then the app opens with the planner from before.
  const fails = pages.renew(async () => {
    throw new Error('no');
  });
  await assert.rejects(fails);
  await pages.open();
  assert.equal(pages.state, 'open');
  await pages.close();
  // Nothing is typed where nothing is open.
  assert.equal(await pages.save(), true);
});

/** Counts what the open page is told. */
function told(contents: FakeContents) {
  const all: unknown[][] = [];
  const send = contents.send.bind(contents);
  contents.send = (channel: string, ...given: unknown[]) => {
    if (channel === 'pages:change') all.push(given);
    send(channel, ...given);
  };
  return all;
}

test('account change during load clears and refreshes', async () => {
  const { contents, pages } = thePages();
  const opened = pages.open();
  assert.equal(pages.state, 'starting');
  const page = contents();
  page.arrive(`${PAGES_ORIGIN}/#/notes`);
  const changes = told(page);
  pages.changed('account');
  assert.deepEqual(page.last.get('pages:clear'), ['account']);
  assert.equal(changes.length, 0);
  await opened;
  assert.equal(changes.length, 1);
  await pages.close();
});

test('only an account change clears the field before the page refreshes', async () => {
  const { contents, pages } = thePages();
  await pages.open();
  const page = contents();
  page.told.length = 0;
  pages.changed();
  assert.deepEqual(page.told, ['pages:change']);
  page.told.length = 0;
  pages.changed('account');
  assert.deepEqual(page.told, ['pages:clear', 'pages:change']);
  assert.deepEqual(page.last.get('pages:clear'), ['account']);
  await pages.close();
});

test('the page asks again after an unlock, and hears nothing at the lock', async () => {
  const { contents, pages } = thePages();
  await pages.open();
  const all = told(contents());
  setLocked(true);
  assert.equal(all.length, 0);
  setLocked(false);
  assert.equal(all.length, 1);
  assert.deepEqual(
    all[0]?.filter((one) => one !== undefined),
    []
  );
  await pages.close();
});

test('unlocked while the page loads: it asks again once it is there', async () => {
  const { contents, pages } = thePages();
  setLocked(true);
  const opened = pages.open();
  const all = told(contents());
  setLocked(false);
  assert.equal(all.length, 0);
  await opened;
  assert.equal(all.length, 1);
  await pages.close();
});

test('unlocked and locked again while the page loads: only the next unlock counts', async () => {
  const { contents, pages } = thePages();
  setLocked(true);
  const opened = pages.open();
  const all = told(contents());
  setLocked(false);
  setLocked(true);
  await opened;
  assert.equal(all.length, 0);
  setLocked(false);
  assert.equal(all.length, 1);
  await pages.close();
});

test('a closed page hears nothing of an unlock', async () => {
  const { contents, pages } = thePages();
  await pages.open();
  const all = told(contents());
  await pages.close();
  setLocked(true);
  setLocked(false);
  assert.equal(all.length, 0);
});

test('a page counts as drawn once it says so, for the last place only', async () => {
  const { contents, now, pages } = thePages();
  const opened = pages.open();
  contents().busy = true;
  await opened;
  assert.equal(pages.isDrawn, false);
  const number = () => contents().last.get('pages:draw')?.[0];
  const drawn = async (which: unknown) => {
    contents().ipc.emit('pages:drawn', {}, which);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const first = number();
  pages.go('/notes');
  assert.deepEqual(contents().last.get('pages:draw')?.[1], 'notes');
  await drawn(first);
  assert.equal(pages.isDrawn, false);
  const before = now.changes;
  await drawn(number());
  assert.equal(pages.isDrawn, true);
  assert.equal(now.changes, before + 1);
  await pages.close();
});

/** From here on the test says when a time is over. */
const withClock = (t: TestContext) =>
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('nothing waits for a page that was lost twice', async (t) => {
  withClock(t);
  const { contents, now, pages } = thePages();
  await pages.open();
  await settled();
  assert.equal(pages.isDrawn, true);
  // It comes back by itself the first time, and is lost while it loads.
  contents().loadURL = () => new Promise(() => {});
  contents().emit('render-process-gone');
  assert.equal(pages.state, 'starting');
  assert.equal(pages.isDrawn, false);
  const before = now.changes;
  contents().emit('render-process-gone');
  assert.equal(pages.state, 'failed');
  assert.equal(pages.isDrawn, true);
  assert.equal(now.changes, before + 1);
  await pages.close();
});

test('a page that never stops loading is waited for only for a while', async (t) => {
  withClock(t);
  const { contents, now, pages } = thePages();
  await pages.open();
  await settled();
  contents().loadURL = () => new Promise(() => {});
  contents().emit('render-process-gone');
  t.mock.timers.tick(1_999);
  assert.equal(pages.isDrawn, false);
  const before = now.changes;
  t.mock.timers.tick(1);
  assert.equal(pages.isDrawn, true);
  assert.equal(now.changes, before + 1);
  await pages.close();
});

test('an app opened while the last page closes waits for the planner too', async () => {
  const { contents, pages } = thePages();
  await pages.open();
  let end: (value?: unknown) => void = () => {};
  const renewed = pages.renew(
    () =>
      new Promise((resolve) => {
        end = resolve;
      })
  );
  const opened = pages.open();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pages.state, 'starting');
  assert.equal(contents().url, '');
  end();
  await Promise.all([renewed, opened]);
  assert.equal(contents().url, `${PAGES_ORIGIN}/#/apps`);
  await pages.close();
});

test('the window waits for no page that went with its planner', async (t) => {
  withClock(t);
  const { contents, pages } = thePages();
  const opened = pages.open();
  contents().busy = true;
  await opened;
  assert.equal(pages.isDrawn, false);
  const renewed = pages.renew(async () => {});
  assert.equal(pages.view, null);
  assert.equal(pages.isDrawn, true);
  await renewed;
  await pages.close();
});

test('Home is loaded anew where it is, and no other page with it', async () => {
  const { contents, pages } = thePages();
  let loads = 0;
  const watch = () => {
    contents().reload = () => {
      loads += 1;
      contents().emit('did-start-navigation', { isMainFrame: true });
      contents().emit('did-navigate', {}, contents().url);
      contents().emit('did-finish-load');
    };
  };
  pages.loadAnew('home');
  pages.go('/home');
  const opened = pages.open();
  watch();
  // It was still loading, and may have asked already.
  pages.loadAnew('home');
  assert.equal(loads, 0);
  await opened;
  assert.equal(loads, 1);
  const { view } = pages;
  pages.loadAnew('home');
  assert.equal(loads, 2);
  assert.equal(pages.view, view, 'the window keeps what it shows');
  assert.equal(pages.place, '/home');
  await pages.close();
  pages.go('/notes');
  await pages.open();
  watch();
  pages.loadAnew('home');
  assert.equal(loads, 2);
  await pages.close();
});

test('a page that is loaded anew still goes where it was asked to', async () => {
  const { arrive, asked, contents, pages } = thePages();
  pages.go('/notes');
  const opened = pages.open();
  contents().reload = () => {
    contents().told.length = 0;
    contents().emit('did-start-navigation', { isMainFrame: true });
    contents().emit('did-navigate', {}, contents().url);
    contents().emit('did-finish-load');
  };
  // Chosen while it was still loading, when it had to forget as well.
  pages.go('/home');
  pages.loadAnew('notes');
  await opened;
  assert.ok(contents().told.includes('pages:go'));
  assert.equal(asked(), '/home');
  // Once it is there, nothing takes it there again.
  arrive('/home');
  pages.loadAnew('home');
  assert.ok(!contents().told.includes('pages:go'));
  await pages.close();
});

test('an entry chosen while the page loads for another place is not lost', async () => {
  const { asked, contents, pages } = thePages();
  pages.go('/notes');
  const opened = pages.open();
  contents().reload = () => {
    contents().told.length = 0;
    contents().emit('did-start-navigation', { isMainFrame: true });
    contents().emit('did-navigate', {}, contents().url);
    contents().emit('did-finish-load');
  };
  pages.loadAnew('notes');
  pages.go('/notes/one');
  await opened;
  assert.ok(contents().told.includes('pages:go'));
  assert.equal(asked(), '/notes/one');
  await pages.close();
});

test('a cold Chat request ends on Settings, another route or leaving the cover', async () => {
  const { pages, arrive, contents } = thePages();
  pages.go('/chat');
  await pages.open();
  pages.setShown?.(true);
  const first = await pages.chatDemand();
  assert.ok(first());
  pages.setBehind(true);
  assert.equal(first(), false);
  contents().last.delete('pages:change');
  pages.setBehind(false);
  assert.ok(contents().last.has('pages:change'));
  assert.equal(first(), false);
  const second = await pages.chatDemand();
  assert.ok(second());
  arrive('/notes');
  assert.equal(second(), false);
  arrive('/chat');
  const third = await pages.chatDemand();
  assert.ok(third());
  pages.left?.();
  assert.equal(third(), false);
  await pages.close();
});

test('Chat returns from Settings before the old start finishes', async () => {
  const { pages } = thePages();
  pages.go('/chat');
  await pages.open();
  pages.setShown?.(true);
  const entered = Promise.withResolvers<void>();
  const end = Promise.withResolvers<void>();
  let attempts = 0;
  const result = pages.startForChat(
    () => true,
    async (live) => {
      attempts++;
      entered.resolve();
      await end.promise;
      return live();
    }
  );
  await entered.promise;
  pages.setBehind(true);
  pages.setBehind(false);
  end.resolve();
  assert.equal(await result, true);
  assert.equal(attempts, 2);
  await pages.close();
});

test('minimizing retires a pending start and restoring permits one renewal', async () => {
  const { pages } = thePages();
  pages.go('/chat');
  await pages.open();
  pages.setShown?.(true);
  let visible = true;
  let attempts = 0;
  const result = await pages.startForChat(
    () => visible,
    async (active) => {
      if (++attempts === 1) {
        visible = false;
        assert.equal(active(), false);
        visible = true;
        assert.equal(active(), false);
        return false;
      }
      return active();
    }
  );
  assert.equal(result, true);
  assert.equal(attempts, 2);
  await pages.close();
});

test('with another project Chat opens at its list in a new document', async () => {
  const { contents, pages } = thePages();
  let loads = 0;
  const watch = () => {
    contents().reload = () => {
      loads += 1;
      contents().emit('did-start-navigation', { isMainFrame: true });
      contents().emit('did-navigate', {}, contents().url);
      contents().emit('did-finish-load');
    };
  };
  // Closed: the address of a chat belongs to the project before it.
  pages.go('/chat/old');
  pages.otherProject();
  await pages.open();
  assert.equal(contents().url, `${PAGES_ORIGIN}/#/chat`);
  watch();
  pages.otherProject();
  assert.equal(loads, 1);
  await pages.close();
  // A page that never asks Lumen stays as it is, with all that is typed in it.
  pages.go('/docs');
  await pages.open();
  watch();
  pages.otherProject();
  assert.equal(loads, 1);
  await pages.close();
});
