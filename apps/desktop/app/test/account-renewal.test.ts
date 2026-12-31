import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  accountWeb,
  LEFT_MS,
  pageGone,
  pageLoads,
  pageSeen,
} from '../src/main/account-renewal.ts';
import { readAccountAt } from '../src/main/account-web.ts';
import { identityOf } from '../src/main/identity.ts';
import { KnownChoices } from '../src/main/notices/known.ts';
import { noticesTable } from '../src/main/notices/table.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { CHOICES, type Choices } from '../src/shared/notices/calls.ts';
import { activeStore } from './account-store.ts';
import type { FakeContents } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { account } = await import('../src/main/active-account.ts');
const { WebPage } = await import('../src/main/web-page.ts');

const HOUR = 3_600_000;
/** Lets everything run that waits for no timer. */
const soon = async () => {
  for (let turn = 0; turn < 10; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** The website, with somebody whose sign-in holds for this long. */
function aWebsite(t: test.TestContext, lasts: number) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const asked: string[] = [];
  const answers: ((answer: Response) => void)[] = [];
  const now = { isCurrent: true, isOffline: false, value: '' };
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const signIn = (person: string, forMs: number) => {
    const exp = (Date.now() + forMs) / 1000;
    const claims = { sub: person, session_id: person, exp };
    now.value = `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
  };
  signIn('anna', lasts);
  const cookies = {
    get: async () =>
      now.value ? [{ name: 'sb-test-auth-token', value: now.value }] : [],
  };
  // The pages of these tests live in the store that they ask.
  const { key } = account.store();
  const site = {
    cookies,
    fetch: (url: string, init: RequestInit = {}) => {
      asked.push(url.replace('https://tuturuuu.com/api/', ''));
      return new Promise<Response>((resolve, reject) => {
        answers.push(resolve);
        init.signal?.addEventListener('abort', () => reject(new Error('Over')));
      });
    },
  };
  const active = activeStore(site, key);
  const webFor = accountWeb(active, () => now.isOffline);
  const web = webFor('anna', () => now.isCurrent);
  const page = { store: key };
  t.after(() => pageGone(page));
  return {
    ...{ active, asked, now, signIn, webFor },
    // Only an address that stays as it is when it is read may be asked.
    ask: (name: string, stop?: AbortSignal) =>
      readAccountAt(web, `/api/${name.replaceAll(' ', '-')}`, stop),
    answer: async (value: unknown = {}) => {
      answers.shift()?.(Response.json(value));
      await soon();
    },
    see: (isSeen: boolean) => pageSeen(page, isSeen),
    load: (loads: boolean) => pageLoads(page, loads),
    async wait(ms: number) {
      // In steps, because each look begins its own wait.
      for (let gone = 0; gone < ms; gone += 500) {
        t.mock.timers.tick(500);
        await soon();
      }
    },
  };
}

test('with a sign-in that lasts, requests go at once and together', async (t) => {
  const { answer, ask, asked, see } = aWebsite(t, LEFT_MS + 5000);
  see(true);
  const both = Promise.all([ask('one'), ask('two')]);
  await soon();
  assert.deepEqual(asked, ['one', 'two']);
  await answer();
  await answer();
  await both;
});

test('near its end, and with no page in sight, one request goes alone', async (t) => {
  const { answer, ask, asked, signIn } = aWebsite(t, 60_000);
  const all = Promise.all([ask('one'), ask('two'), ask('three')]);
  await soon();
  assert.deepEqual(asked, ['one']);
  // This answer didn't renew it, so the next one goes alone as well.
  await answer();
  assert.deepEqual(asked, ['one', 'two']);
  signIn('anna', HOUR);
  await answer();
  assert.deepEqual(asked, ['one', 'two', 'three']);
  await answer();
  await all;
});

test('a request that fails does not hold up the others', async (t) => {
  const { answer, ask, asked, wait } = aWebsite(t, 60_000);
  const first = assert.rejects(ask('one'));
  await soon();
  await wait(5000);
  const second = ask('two');
  await soon();
  assert.deepEqual(asked, ['one']);
  // The first one has had its ten seconds.
  await wait(5000);
  await first;
  assert.deepEqual(asked, ['one', 'two']);
  await answer();
  await answer();
  await second;
});

test('a page that somebody sees renews it, and the request waits', async (t) => {
  const { answer, ask, asked, now, see, signIn, wait } = aWebsite(t, 60_000);
  see(true);
  const one = ask('one');
  await soon();
  await wait(1000);
  assert.deepEqual(asked, []);
  // While a page renews it, the cookie is gone for a moment.
  now.value = '';
  await wait(500);
  assert.deepEqual(asked, []);
  signIn('anna', HOUR);
  await wait(500);
  assert.deepEqual(asked, ['one']);
  await answer();
  await one;
});

test('if the page in sight does not renew it, one request goes alone', async (t) => {
  const { answer, ask, asked, see, signIn, wait } = aWebsite(t, 60_000);
  see(true);
  const both = Promise.all([ask('one'), ask('two')]);
  await soon();
  await wait(4500);
  assert.deepEqual(asked, []);
  await wait(500);
  assert.deepEqual(asked, ['one']);
  signIn('anna', HOUR);
  await answer();
  assert.deepEqual(asked, ['one', 'two']);
  await answer();
  await both;
});

test('nothing is asked while the website has not answered a page', async (t) => {
  const { answer, ask, asked, load, signIn, wait } = aWebsite(t, 60_000);
  load(true);
  const one = assert.rejects(ask('one'), /about to run out/);
  await soon();
  await wait(5000);
  await one;
  assert.deepEqual(asked, []);

  const two = ask('two');
  await soon();
  await wait(1000);
  assert.deepEqual(asked, []);
  // The answer brings the next sign-in and then the page.
  signIn('anna', HOUR);
  load(false);
  await wait(500);
  assert.deepEqual(asked, ['two']);
  await answer();
  await two;
});

test('a page may be hidden before its answer is there', async (t) => {
  const { answer, ask, asked, see, signIn, wait } = aWebsite(t, 60_000);
  see(true);
  see(false);
  const one = ask('one');
  await soon();
  await wait(2500);
  assert.deepEqual(asked, []);
  signIn('anna', HOUR);
  await wait(500);
  assert.deepEqual(asked, ['one']);
  await answer();
  await one;
});

test('a page may come and go while a request waits', async (t) => {
  const { answer, ask, asked, see, wait } = aWebsite(t, 60_000);
  const both = Promise.all([ask('one'), ask('two')]);
  await soon();
  assert.deepEqual(asked, ['one']);
  see(true);
  await answer();
  assert.deepEqual(asked, ['one']);
  await wait(1000);
  assert.deepEqual(asked, ['one']);
  see(false);
  await wait(2500);
  assert.deepEqual(asked, ['one']);
  await wait(500);
  assert.deepEqual(asked, ['one', 'two']);
  await answer();
  await both;
});

test('a request that nobody wants any more is not sent', async (t) => {
  const { ask, asked, now, see, signIn, wait } = aWebsite(t, 60_000);
  see(true);
  const stop = new AbortController();
  const stopped = assert.rejects(ask('stopped', stop.signal));
  await soon();
  stop.abort();
  await stopped;
  signIn('anna', HOUR);
  await wait(500);
  assert.deepEqual(asked, []);

  // Somebody else has signed in on the page.
  signIn('anna', 60_000);
  const annas = assert.rejects(ask('annas'), /no longer wanted/);
  await soon();
  signIn('ben', HOUR);
  await wait(500);
  await annas;
  assert.deepEqual(asked, []);

  signIn('anna', 60_000);
  const offline = assert.rejects(ask('offline'), /no longer wanted/);
  await soon();
  now.isOffline = true;
  signIn('anna', HOUR);
  await wait(500);
  await offline;
  assert.deepEqual(asked, []);

  // The page that asked is gone, or the app is locked.
  now.isOffline = false;
  signIn('anna', 60_000);
  const over = assert.rejects(ask('over'), /no longer wanted/);
  await soon();
  now.isCurrent = false;
  signIn('anna', HOUR);
  await wait(500);
  await over;
  assert.deepEqual(asked, []);
});

test('nothing is sent for whoever comes next, or for nobody', async (t) => {
  const { ask, asked, now, signIn, wait } = aWebsite(t, 60_000);
  // Anna has made the choice, and is gone at the first look.
  now.value = '';
  const annas = assert.rejects(ask('annas'), /no longer wanted/);
  await soon();
  signIn('ben', HOUR);
  await wait(500);
  await annas;
  now.value = '';
  const nobodys = assert.rejects(ask('nobodys'), /about to run out/);
  await soon();
  await wait(5000);
  await nobodys;
  assert.deepEqual(asked, []);
});

test('a choice that could not be saved is not shown as saved', async (t) => {
  const { active, asked, load, now, wait, webFor } = aWebsite(t, 60_000);
  const folder = mkdtempSync(join(tmpdir(), 'renewal-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const known = new KnownChoices(join(folder, 'notices.json'));
  const choices = Object.fromEntries(
    CHOICES.map((choice) => [choice, true])
  ) as Choices;
  known.keep('anna', choices);
  const table = noticesTable({
    ...{ known, webFor },
    person: async () => identityOf(await active.store().read()),
    isOffline: () => now.isOffline,
    isHere: () => false,
  });
  load(true);
  const page: Page = { project: null, isCurrent: () => true };
  const save = async () =>
    table.run(
      'notices.set',
      { choice: CHOICES[0], on: false },
      () => true,
      page
    );
  const saved = assert.rejects(save(), /about to run out/);
  await soon();
  await wait(5000);
  await saved;
  assert.deepEqual(asked, []);
  assert.deepEqual(known.of('anna'), choices);
});

test('the app knows which page may renew the sign-in', async (t) => {
  const { answer, ask, asked, wait } = aWebsite(t, 60_000);
  const open = () => {
    const nothing = () => {};
    const page = new WebPage({
      ...{ locale: 'en', hasLumen: false, colour: '#fff' },
      bringToFront: nothing,
      events: {
        ...{ arrived: nothing, popup: nothing, hover: nothing },
        ...{ title: nothing, colour: nothing, stayed: nothing },
        ...{ closed: nothing, failed: () => true, mayDiscard: () => true },
        ...{ mayNavigate: () => true, mayRedirect: () => true },
      },
    });
    const contents = page.contents as unknown as FakeContents;
    t.after(() => contents.close());
    const tell = (isSeen: unknown, frameId = 1) =>
      contents.ipc.emit('page:seen', { processId: 1, frameId }, isSeen);
    return { contents, page, tell };
  };
  /** How long a request waits for the pages. Null: it is never sent. */
  const waits = async (name: string) => {
    const before = asked.length;
    const done = ask(name).then(
      () => true,
      () => false
    );
    await soon();
    let gone = 0;
    for (; asked.length === before && gone < 5000; gone += 500) await wait(500);
    const isSent = asked.length > before;
    if (isSent) await answer();
    assert.equal(await done, isSent);
    return isSent ? gone : null;
  };
  const AFTER = 3000;
  const LIMIT = 5000;
  const { contents, page, tell } = open();
  assert.equal(await waits('before'), 0);

  // The website does not answer yet.
  const { loadURL } = contents;
  contents.loadURL = () => new Promise(() => {});
  void page.loadHidden('https://tuturuuu.com/personal/tasks');
  assert.equal(await waits('loading'), null);
  // A part of the page before has stopped, and this one still loads.
  contents.loading = true;
  contents.emit('did-stop-loading');
  assert.equal(await waits('still loading'), null);
  contents.loading = false;
  contents.arrive('https://tuturuuu.com/personal/tasks');
  // Loaded out of sight, so it says that nobody sees it.
  tell(false);
  assert.equal(await waits('has loaded'), AFTER);
  assert.equal(await waits('out of sight'), 0);

  // Somebody clicks a link that turns out to be a file.
  contents.emit('did-start-navigation', { isMainFrame: true });
  assert.equal(await waits('a link'), null);
  contents.emit('did-stop-loading');
  assert.equal(await waits('a file'), AFTER);
  for (const other of [
    { isMainFrame: false },
    { isMainFrame: true, isSameDocument: true },
  ])
    contents.emit('did-start-navigation', other);
  assert.equal(await waits('no new page'), 0);
  // The page keeps its unsaved text and stays.
  contents.loadURL = async () => {
    throw new Error('ERR_ABORTED');
  };
  page.load('https://tuturuuu.com/personal/calendar');
  await soon();
  assert.equal(await waits('stayed'), AFTER);
  contents.loadURL = loadURL;

  tell(true);
  assert.equal(await waits('in front'), LIMIT);
  tell(false);
  assert.equal(await waits('behind'), AFTER);
  tell('yes');
  assert.equal(await waits('wrong word'), 0);
  // The next page is there before the last word of the one before.
  tell(true);
  tell(true, 2);
  tell(false);
  assert.equal(await waits('next page'), LIMIT);
  tell(false, 2);
  assert.equal(await waits('next page behind'), AFTER);
  tell(true);
  contents.arrive('data:text/html,offline');
  tell(false, 3);
  assert.equal(await waits('offline page'), AFTER);

  tell(true);
  contents.emit('render-process-gone');
  assert.equal(await waits('crashed'), 0);
  const second = open();
  second.tell(true);
  second.contents.close();
  assert.equal(await waits('closed'), 0);
});

test('a request that may not renew the sign-in ends near its end', async (t) => {
  const { answer, asked, now, signIn, webFor } = aWebsite(t, 60_000);
  const web = webFor('anna', () => true, false);
  const ask = (name: string) => readAccountAt(web, `/api/${name}`);
  await assert.rejects(ask('one'));
  now.value = '';
  await assert.rejects(ask('two'));
  assert.deepEqual(asked, []);
  signIn('anna', HOUR);
  const done = ask('three');
  await soon();
  await answer();
  await done;
  assert.deepEqual(asked, ['three']);
});
