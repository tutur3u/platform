import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KnownAnswer } from '../src/main/known-answer.ts';
import { Libraries } from '../src/main/libraries/libraries.ts';
import { readLibraries } from '../src/main/libraries/list.ts';
import type { Keychain } from '../src/main/this-mac/keys.ts';
import { type FakeContents, seen } from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { LibraryPictures } = await import('../src/main/libraries/pictures.ts');
const { LOGO } = await import('../src/main/libraries/icons.ts');
const { smallPicture } = await import('../src/main/libraries/small-picture.ts');

const OWN = '33333333-3333-4333-8333-333333333333';
const TEAM = '11111111-1111-4111-8111-111111111111';
const CLUB = '22222222-2222-4222-8222-222222222222';
const FOLDER =
  'https://nzamlzqfdwaaxdefwraj.supabase.co/storage/v1/object/public/avatars/';
const TEAM_AT = `${FOLDER}workspaces/${TEAM}/avatar-1.webp`;
const NEW_AT = `${FOLDER}workspaces/${TEAM}/avatar-2.webp`;

/** What the page makes of the picture at this address. */
const small = (address: string) =>
  `data:image/png;base64,${Buffer.from(address).toString('base64')}`;
const row = (id: string, name: string, avatar_url: unknown = null) => ({
  ...{ id, name, avatar_url, personal: id === OWN },
});
const ROWS = [
  row(OWN, 'Anna'),
  row(TEAM, 'Garden Team', TEAM_AT),
  row(CLUB, 'Book Club'),
];
const is = (person: string) => ({ person, session: person });

/** Seals by turning the letters around, so nothing in the file reads as it is. */
const keychain: Keychain = {
  encryptStringAsync: async (text) => Buffer.from(text, 'utf8').reverse(),
  decryptStringAsync: async (sealed) => ({
    result: Buffer.from(sealed).reverse().toString('utf8'),
  }),
};

/** One Mac. Each `start` is one start of the app on it. */
function aMac(t: test.TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'library-pictures-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'library-pictures');
  const read: string[] = [];
  const now = {
    ...{ person: 'anna', isOffline: false, clock: 0 },
    rows: ROWS as unknown[],
    answer: async (address: string): Promise<string | null> => address,
    /** Ends the last request. */
    stop: null as AbortSignal | null,
  };
  const wait = async () => {
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise((resolve) => setImmediate(resolve));
  };
  const start = () => {
    const common = { isOffline: () => now.isOffline, clock: () => now.clock };
    const libraries = new Libraries({
      ...common,
      webFor: () => ({ fetch: async () => Response.json(now.rows) }),
      person: async () => is(now.person),
      known: new KnownAnswer(join(folder, 'libraries.json'), readLibraries),
      pictures: new LibraryPictures({
        ...{ ...common, path, keychain },
        read: (address, stop) => {
          read.push(address);
          now.stop = stop;
          return now.answer(address);
        },
      }),
    });
    libraries.drawWith(async (whole) => small(whole));
    libraries.staysHere(false);
    return libraries;
  };
  /** Signs this person in, and the sidebar names their library. */
  const settle = async (libraries: Libraries, person = now.person) => {
    now.person = person;
    libraries.signInSettled(is(person));
    libraries.shown();
    await wait();
  };
  const of = (libraries: Libraries, id = TEAM) => {
    const library = libraries.all.find((one) => one.id === id);
    return library && libraries.pictureOf(library);
  };
  return { now, of, path, read, settle, start, wait };
}

test('a library has its own picture, and one without any has none', async (t) => {
  const { of, read, settle, start } = aMac(t);
  const libraries = start();
  let heard = 0;
  libraries.onChange(() => (heard += 1));
  await settle(libraries);
  assert.equal(of(libraries), small(TEAM_AT));
  assert.equal(of(libraries, CLUB), '');
  assert.equal(of(libraries, OWN), '');
  assert.ok(heard > 0);
  // It is read once, however often the sidebar is drawn.
  await settle(libraries);
  assert.deepEqual(read, [TEAM_AT]);
});

test('the picture is there offline at the next start, and sealed', async (t) => {
  const { now, of, path, read, settle, start } = aMac(t);
  await settle(start());
  assert.doesNotMatch(readFileSync(path, 'utf8'), /anna|data:image|avatars/);
  now.isOffline = true;
  const later = start();
  await settle(later);
  assert.equal(of(later), small(TEAM_AT));
  assert.deepEqual(read, [TEAM_AT]);
});

test('offline, no new picture is asked for', async (t) => {
  const { now, of, read, settle, start } = aMac(t);
  const libraries = start();
  now.answer = async () => null;
  await settle(libraries);
  assert.equal(read.length, 1);
  now.clock += 60 * 60_000;
  now.isOffline = true;
  await settle(libraries);
  assert.deepEqual([read.length, of(libraries)], [1, '']);
});

test('the pictures go when the account is removed', async (t) => {
  const { of, path, settle, start, wait } = aMac(t);
  const libraries = start();
  await settle(libraries);
  assert.ok(existsSync(path));
  // A sign-in that can't be read for a moment is still somebody's.
  libraries.signInSettled(undefined);
  await wait();
  assert.ok(existsSync(path));
  libraries.signInSettled(null);
  await wait();
  assert.equal(existsSync(path), false);
  assert.equal(of(libraries), undefined);
});

test('nobody gets a picture of the account before', async (t) => {
  const { now, of, read, settle, start, wait } = aMac(t);
  const libraries = start();
  let answer = (_picture: string) => {};
  now.answer = () => new Promise((resolve) => (answer = resolve));
  await settle(libraries);
  assert.deepEqual(read, [TEAM_AT]);
  // Ben is in the same team, and Anna’s answer is still on its way.
  now.answer = async () => null;
  await settle(libraries, 'ben');
  answer(TEAM_AT);
  await wait();
  assert.equal(of(libraries), '');

  // What is kept of Anna is gone too, once Ben has been here.
  now.answer = async (address) => address;
  await settle(libraries, 'anna');
  assert.equal(of(libraries), small(TEAM_AT));
  now.answer = async () => null;
  await settle(libraries, 'ben');
  assert.equal(of(libraries), '');
  now.isOffline = true;
  const later = start();
  await settle(later, 'anna');
  assert.notEqual(of(later), small(TEAM_AT));
});

test('with this Mac chosen, no picture is read, also not by the open menu', async (t) => {
  const { now, of, read, settle, start, wait } = aMac(t);
  const libraries = start();
  libraries.staysHere(true);
  await settle(libraries);
  // The person opens the list, which asks for the names.
  now.clock += 60 * 60_000;
  libraries.opened();
  await wait();
  assert.equal(libraries.all.length, 3);
  assert.deepEqual(read, []);
  // A new window looks at nothing until it says which place is chosen.
  const stop = libraries.drawWith(async (whole) => small(whole));
  libraries.shown();
  await wait();
  assert.deepEqual(read, []);
  libraries.staysHere(false);
  libraries.shown();
  await wait();
  assert.deepEqual(read, [TEAM_AT]);
  assert.equal(of(libraries), small(TEAM_AT));
  // Once the window is closed, the next one starts with nothing allowed.
  stop?.();
  libraries.drawWith(async (whole) => small(whole));
  now.rows = [row(OWN, 'Anna'), row(TEAM, 'Garden Team', NEW_AT)];
  now.clock += 60 * 60_000;
  libraries.opened();
  await wait();
  assert.deepEqual(read, [TEAM_AT]);
  // What is kept on this Mac still shows.
  assert.equal(of(libraries), small(TEAM_AT));
});

test('choosing this Mac ends what is under way', async (t) => {
  const { now, of, read, settle, start, wait } = aMac(t);
  const libraries = start();
  let answer = (_picture: string) => {};
  now.answer = () => new Promise((resolve) => (answer = resolve));
  await settle(libraries);
  assert.deepEqual([read.length, now.stop?.aborted], [1, false]);
  libraries.staysHere(true);
  assert.equal(now.stop?.aborted, true);
  answer(TEAM_AT);
  await wait();
  assert.equal(of(libraries), '');
  assert.equal(read.length, 1);
  // Back at the account, it is asked for at once.
  now.answer = async (address) => address;
  libraries.staysHere(false);
  libraries.shown();
  await wait();
  assert.equal(of(libraries), small(TEAM_AT));
});

test('two libraries with the same address share one picture', async (t) => {
  const { now, of, read, settle, start, wait } = aMac(t);
  now.rows = [
    row(OWN, 'Anna'),
    row(TEAM, 'Garden Team', TEAM_AT),
    row(CLUB, 'Book Club', TEAM_AT),
  ];
  const libraries = start();
  await settle(libraries);
  for (const id of [TEAM, CLUB])
    assert.equal(of(libraries, id), small(TEAM_AT));
  assert.deepEqual(read, [TEAM_AT]);
  // One that gets the same address later need not wait or ask either.
  now.rows = [...(now.rows as object[]).slice(1), row(OWN, 'Anna', TEAM_AT)];
  now.clock += 60 * 60_000;
  libraries.opened();
  await wait();
  assert.equal(of(libraries, OWN), small(TEAM_AT));
  assert.deepEqual(read, [TEAM_AT]);
});

test('an address that is not ours is never asked', async (t) => {
  const { now, of, read, settle, start } = aMac(t);
  for (const address of [
    'https://avatar.vercel.sh/Garden%20Team.png',
    'https://evil.example/storage/v1/object/public/avatars/a.webp',
    `${FOLDER}../banners/a.webp`,
    TEAM_AT.replace('https:', 'http:'),
    `data:image/png;base64,${'A'.repeat(8)}`,
    { toString: () => TEAM_AT },
  ]) {
    now.rows = [row(OWN, 'Anna'), row(TEAM, 'Garden Team', address)];
    const libraries = start();
    await settle(libraries);
    assert.equal(of(libraries), '', String(address));
    libraries.signInSettled(null);
  }
  assert.deepEqual(read, []);
});

test('a new picture takes the place of the old one once it is there', async (t) => {
  const { now, of, path, read, settle, start, wait } = aMac(t);
  const libraries = start();
  await settle(libraries);
  const ask = async (address: string | null) => {
    now.rows = [row(OWN, 'Anna'), row(TEAM, 'Garden Team', address)];
    now.clock += 60 * 60_000;
    libraries.opened();
    await wait();
  };
  now.answer = async () => null;
  await ask(NEW_AT);
  assert.equal(of(libraries), small(TEAM_AT));
  // One that failed waits a while before it is asked for again.
  libraries.shown();
  await wait();
  assert.deepEqual(read, [TEAM_AT, NEW_AT]);
  now.answer = async (address) => address;
  await ask(NEW_AT);
  assert.equal(of(libraries), small(NEW_AT));
  // Taken away on the website, it is gone from this Mac too.
  await ask(null);
  assert.equal(of(libraries), '');
  assert.doesNotMatch(
    Buffer.from(readFileSync(path)).reverse().toString(),
    /data:image/
  );
});

test('the page gives plain colours, and anything else is refused', async () => {
  const page = { answer: null as unknown, code: '' };
  const contents = {
    async executeJavaScriptInIsolatedWorld(
      world: number,
      [{ code }]: [{ code: string }]
    ) {
      assert.ok(world > 0 && world !== 999);
      page.code = code;
      return page.answer;
    },
  } as unknown as Parameters<typeof smallPicture>[0];
  const make = (answer: unknown) => {
    page.answer = answer;
    return smallPicture(contents, 'data:image/webp;base64,AAAA');
  };
  const colours = Buffer.alloc(60 * 60 * 4);
  colours.set([200, 100, 50, 255, 200, 100, 50, 51]);
  const made = await make(colours.toString('base64'));
  const [, text = ''] = made?.split(',') ?? [];
  // Blue first, and weaker where the corner is not solid.
  assert.deepEqual(
    [...Buffer.from(text, 'base64').subarray(0, 8)],
    [50, 100, 200, 255, 10, 20, 40, 51]
  );
  assert.match(page.code, /"data:image\/webp;base64,AAAA"/);
  for (const bad of [null, 7, '', 'AAAA', '!'.repeat(19_200), {}])
    assert.equal(await make(bad), null);
});

test('the sidebar reads no picture while this Mac is chosen', async (t) => {
  const { read, start, wait } = aMac(t);
  const libraries = start();
  sidebar.libraries = libraries;
  t.after(() => {
    sidebar.libraries = null;
  });
  const { bar, choose, front, marked, web } = await openWindow(t);
  (bar as FakeContents).answers = () => null;
  choose('Only on this Mac');
  await tick();
  libraries.signInSettled(is('anna'));
  bar.ipc.emit('bar:press', {}, 'library');
  await wait();
  assert.equal(libraries.all.length, 3);
  assert.deepEqual(read, []);
  // That menu was open before the names came, so only the next one has them.
  bar.ipc.emit('bar:press', {}, 'library');
  assert.ok(seen.menu);
  assert.ok(seen.menu.items.some(({ label }) => label === 'Anna'));
  seen.menu.choose('Anna');
  await tick();
  const page = web().at(-1);
  await page?.draw();
  await tick();
  await wait();
  assert.equal(marked().here, false);
  assert.equal(front(), page);
  assert.deepEqual(read, [TEAM_AT]);
});

test('the sidebar and its menu show the same picture, or the logo', async (t) => {
  const { settle, start } = aMac(t);
  const libraries = start();
  sidebar.libraries = libraries;
  t.after(() => {
    sidebar.libraries = null;
  });
  const { bar, marked } = await openWindow(t);
  const colours = Buffer.alloc(60 * 60 * 4, 255).toString('base64');
  (bar as FakeContents).answers = () => colours;
  await settle(libraries);
  await tick();
  const picture = `data:image/png;base64,${colours}`;
  assert.deepEqual([marked().library, marked().picture], ['Anna', LOGO]);
  bar.ipc.emit('bar:press', {}, 'library');
  type Icon = { bytes: Buffer; isTemplate: boolean };
  const icon = (label: string) =>
    seen.menu?.items.find((item) => item.label === label)
      ?.icon as unknown as Icon;
  const bytesOf = (address: string) =>
    Buffer.from(address.slice(address.indexOf(',') + 1), 'base64');
  assert.deepEqual(icon('Garden Team').bytes, bytesOf(picture));
  for (const name of ['Anna', 'Book Club'])
    assert.deepEqual(icon(name).bytes, bytesOf(LOGO), name);
  // This Mac has the sign of a computer, in the colour of the words beside it.
  const mac = icon('Only on this Mac');
  assert.equal(mac.isTemplate, true);
  assert.notDeepEqual(mac.bytes, bytesOf(LOGO));
  seen.menu?.choose('Garden Team');
  await tick();
  assert.deepEqual(
    [marked().library, marked().picture],
    ['Garden Team', picture]
  );
});
