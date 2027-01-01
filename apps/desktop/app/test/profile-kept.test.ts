import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Member } from '../src/main/bar-view.ts';
import type { Profile } from '../src/main/profile/account.ts';
import type { Keychain } from '../src/main/this-mac/keys.ts';
import { BaseWindow, seen, View, website } from './fake-electron.ts';
import {
  json,
  minutes,
  PLACE,
  PROFILE,
  settle,
  UNKNOWN,
} from './profile-fixtures.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createProfile } = await import('../src/main/profile/profile.ts');
const { openKept } = await import('../src/main/accounts/kept.ts');
const { LEFT_MS } = await import('../src/main/account-renewal.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const SEALED = 'sealed:';
/** Seals with a word in front, and opens nothing that has another one. */
const keychainOf = (wait: Promise<void> = Promise.resolve()): Keychain => ({
  encryptStringAsync: async (text) =>
    Buffer.from(SEALED + Buffer.from(text).toString('base64')),
  async decryptStringAsync(sealed) {
    await wait;
    const text = sealed.toString();
    if (!text.startsWith(SEALED)) throw new Error('Not sealed here');
    const inside = text.slice(SEALED.length);
    return { result: Buffer.from(inside, 'base64').toString() };
  },
});

const cookieOf = (person: string, lasts = minutes(50)) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    ...{ sub: person, session_id: person, aal: 'aal1' },
    exp: (Date.now() + lasts) / 1000,
  };
  return `base64-${part({ access_token: `${part({})}.${part(claims)}.x` })}`;
};
const is = (name: string) => ({ person: name, session: name });
const KNOWN = { name: 'Anna Lê', picture: '', unread: null };
type Asked = { url: string; init?: RequestInit };
type Answer = (asked: Asked) => Response | Promise<Response>;
/** It never answers, and ends only when nobody wants it any more. */
const silent: Answer = ({ init }) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('Stopped')));
  });
const answers: Answer = () =>
  json({ id: 'anna', display_name: 'Anna Lê', email: 'anna@example.com' });

/** One Mac. Each `start` is one start of the app on it, with this Mac chosen. */
function mac(t: test.TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'profile-kept-'));
  const file = join(folder, 'account-names');
  const asked: string[] = [];
  const { cookies } = website;
  let answer: Answer = answers;
  Object.assign(website, {
    fetch: async (url: string, init: RequestInit) => {
      asked.push(url);
      return answer({ url, init });
    },
  });
  const windows: BaseWindow[] = [];
  t.after(() => {
    setLocked(false);
    cookies.value = '';
    for (const window of windows) window.destroy();
    Reflect.deleteProperty(website, 'fetch');
    rmSync(folder, { recursive: true, force: true });
  });
  const wait = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
  };
  function start(
    options: {
      wait?: Promise<void>;
      isOffline?: () => boolean;
      here?: boolean;
    } = {}
  ) {
    for (const window of windows.splice(0)) window.destroy();
    seen.contents.length = 0;
    const window = new BaseWindow();
    windows.push(window);
    const rows: (Member | null)[] = [];
    const bar = new View();
    bar.setBounds({ x: 4, y: 20, width: 240, height: 840 });
    const profile = createProfile({
      ...{ window, stage: new View(), bar },
      store: openKept(folder, keychainOf(options.wait)),
      show: (row: Member | null) => rows.push(row),
      openWeb() {},
      ...{ openNews: null, openNotifications: null },
      ...{ openSettings: null, openAccount: null },
      now: () => ({ hasNews: false }),
      isOffline: options.isOffline ?? (() => false),
      focus() {},
      focusRow() {},
    } as unknown as Parameters<typeof createProfile>[0]);
    profile.chosen(options.here ?? true);
    return { profile, rows, window };
  }
  return {
    ...{ asked, file, start, wait },
    signedIn: (name: string, lasts?: number) => {
      cookies.value = name ? cookieOf(name, lasts) : '';
    },
    answerWith: (next: Answer) => {
      answer = next;
    },
    async keep(person: string, profile: Profile) {
      openKept(folder, keychainOf()).knows(person, profile);
      await wait();
    },
    /** Anna is signed in, and the app has asked for her once. */
    async meetAnna() {
      cookies.value = cookieOf('anna');
      const first = start();
      first.profile.belongsTo(is('anna'));
      await wait();
      return first;
    },
  };
}

test('with this Mac chosen, who it is is asked once, and never again', async (t) => {
  const { asked, file, meetAnna, start, wait } = mac(t);
  const first = await meetAnna();
  // Without the number: that waits for a click.
  assert.deepEqual(asked, [PROFILE]);
  assert.deepEqual(first.rows.at(-1), KNOWN);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /Anna|anna/);
  first.window.emit('focus');
  setLocked(true);
  assert.deepEqual(first.rows.at(-1), UNKNOWN);
  setLocked(false);
  await wait();
  assert.deepEqual(first.rows.at(-1), KNOWN);

  const next = start();
  next.profile.belongsTo(is('anna'));
  await wait();
  // Somebody without a picture is not asked about one again.
  assert.deepEqual(next.rows.at(-1), KNOWN);
  assert.deepEqual(asked, [PROFILE]);
});

test('nothing is asked before it is sure that nothing is kept', async (t) => {
  const { asked, meetAnna, start, wait } = mac(t);
  await meetAnna();
  asked.length = 0;
  const { promise, resolve } = Promise.withResolvers<void>();
  const slow = start({ wait: promise });
  slow.profile.belongsTo(is('anna'));
  slow.window.emit('focus');
  await wait();
  assert.deepEqual(asked, []);
  assert.deepEqual(slow.rows.at(-1), UNKNOWN);
  resolve();
  await wait();
  assert.deepEqual(asked, []);
  assert.deepEqual(slow.rows.at(-1), KNOWN);
});

test('a file that does not open leads to no question by itself', async (t) => {
  const { asked, file, signedIn, start, wait } = mac(t);
  writeFileSync(file, 'something else');
  signedIn('anna');
  const { profile } = start();
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, []);
  // Signing out still takes it away.
  profile.belongsTo(null);
  await wait();
  assert.ok(!existsSync(file));
});

test('a question that failed is not asked again before the next start', async (t) => {
  const { answerWith, asked, file, signedIn, start, wait } = mac(t);
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  signedIn('anna');
  answerWith(() => new Response('', { status: 500 }));
  const first = start();
  first.profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, [PROFILE]);
  later += minutes(6);
  first.window.emit('focus');
  await wait();
  assert.deepEqual(asked, [PROFILE]);
  assert.ok(!existsSync(file));

  answerWith(answers);
  const next = start();
  next.profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, [PROFILE, PROFILE]);
  assert.deepEqual(next.rows.at(-1), KNOWN);
});

test('a sign-in that has run out does not use up the one question', async (t) => {
  const { asked, signedIn, start, wait } = mac(t);
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  signedIn('anna', LEFT_MS - 1_000);
  const { profile, rows, window } = start();
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, []);
  signedIn('anna');
  later += minutes(1);
  window.emit('focus');
  await wait();
  assert.deepEqual(asked, [PROFILE]);
  assert.deepEqual(rows.at(-1), KNOWN);
});

test('offline mode that comes on before the question leaves does not use it up', async (t) => {
  const { asked, signedIn, start, wait } = mac(t);
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  const { cookies } = website;
  const read = cookies.get;
  /** It comes on during this look at the cookies. */
  let at = 0;
  let looks = 0;
  let isOffline = false;
  t.mock.method(cookies, 'get', async () => {
    looks += 1;
    const found = await read();
    if (looks === at) isOffline = true;
    return found;
  });
  const meet = async (from: number) => {
    [at, looks, isOffline] = [from, 0, false];
    asked.length = 0;
    const one = start({ isOffline: () => isOffline });
    signedIn('anna');
    one.profile.belongsTo(is('anna'));
    await wait();
    return one;
  };
  // Twice: who it is, and then the store that the question goes to.
  for (const from of [1, 2]) {
    const { profile, rows, window } = await meet(from);
    assert.equal(isOffline, true);
    assert.deepEqual(asked, [], `look ${from}`);
    isOffline = false;
    later += minutes(1);
    window.emit('focus');
    await wait();
    assert.deepEqual(asked, [PROFILE], `after look ${from}`);
    assert.deepEqual(rows.at(-1), KNOWN);
    profile.belongsTo(null);
    await wait();
  }
});

test('signing out deletes it, and nobody sees the one before', async (t) => {
  const { answerWith, asked, file, meetAnna, signedIn, start, wait } = mac(t);
  const first = await meetAnna();
  assert.ok(existsSync(file));
  first.profile.belongsTo(null);
  await wait();
  assert.ok(!existsSync(file));

  await meetAnna();
  asked.length = 0;
  // Ben has signed in while the app was closed.
  signedIn('ben');
  answerWith(() => json({ id: 'ben', display_name: 'Ben' }));
  const next = start();
  next.profile.belongsTo(is('ben'));
  await wait();
  assert.deepEqual(asked, [PROFILE]);
  assert.ok(next.rows.every((row) => row?.name !== 'Anna Lê'));
  assert.equal(next.rows.at(-1)?.name, 'Ben');
  const sealed = readFileSync(file, 'utf8').slice(SEALED.length);
  assert.doesNotMatch(Buffer.from(sealed, 'base64').toString(), /Anna/);
});

test('what is kept shows in offline mode, and nothing is asked', async (t) => {
  const { asked, meetAnna, signedIn, start, wait } = mac(t);
  signedIn('anna');
  const empty = start({ isOffline: () => true });
  empty.profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, []);
  await meetAnna();
  asked.length = 0;
  const { profile, rows } = start({ isOffline: () => true });
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(rows.at(-1), KNOWN);
  assert.deepEqual(asked, []);
});

test('nothing kept shows behind the lock or while the sign-in is unsure', async (t) => {
  const { asked, meetAnna, start, wait } = mac(t);
  await meetAnna();
  asked.length = 0;
  setLocked(true);
  const { profile, rows } = start();
  profile.belongsTo(is('anna'));
  await wait();
  assert.ok(rows.every((row) => row?.name !== 'Anna Lê'));
  setLocked(false);
  await wait();
  assert.deepEqual(rows.at(-1), KNOWN);
  profile.unsure();
  assert.deepEqual(rows.at(-1), UNKNOWN);
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(rows.at(-1), KNOWN);
  assert.deepEqual(asked, []);
});

test('the open menu asks no second time while the one question is open', async (t) => {
  const { answerWith, asked, meetAnna, wait } = mac(t);
  answerWith(silent);
  const { profile, rows } = await meetAnna();
  assert.deepEqual(asked, [PROFILE]);
  answerWith(answers);
  profile.open(PLACE);
  await wait();
  assert.deepEqual(asked, [PROFILE]);
  assert.deepEqual(rows.at(-1), UNKNOWN);
});

test('a new picture that cannot be read leaves the one from before', async (t) => {
  const { answerWith, signedIn, start, wait } = mac(t);
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  const folder =
    'https://nzamlzqfdwaaxdefwraj.supabase.co/storage/v1/object/public/avatars/';
  const bytes = Buffer.alloc(40);
  bytes.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(64, 16);
  bytes.writeUInt32BE(64, 20);
  const picture = `data:image/png;base64,${bytes.toString('base64')}`;
  const withPicture =
    (name: string): Answer =>
    ({ url }) => {
      if (url === `${folder}anna/old.png`)
        return new Response(new Uint8Array(bytes));
      if (url.startsWith(folder)) return new Response('', { status: 500 });
      const avatar_url = `${folder}anna/${name}.png`;
      return json({ id: 'anna', display_name: 'Anna Lê', avatar_url });
    };
  signedIn('anna');
  answerWith(withPicture('old'));
  const first = start({ here: false });
  first.profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(first.rows.at(-1), { ...KNOWN, picture });
  answerWith(withPicture('new'));
  later += minutes(1);
  first.window.emit('focus');
  await wait();
  assert.deepEqual(first.rows.at(-1), { ...KNOWN, picture });
  const next = start();
  next.profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(next.rows.at(-1), { ...KNOWN, picture });
  // One that is really gone goes here, too.
  answerWith(answers);
  next.profile.chosen(false);
  await wait();
  assert.equal(next.rows.at(-1)?.picture, '');
});

test('whoever signs in again after a sign-out is asked about again', async (t) => {
  const { asked, meetAnna, wait } = mac(t);
  const { profile, rows } = await meetAnna();
  profile.belongsTo(null);
  await wait();
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(asked, [PROFILE, PROFILE]);
  assert.deepEqual(rows.at(-1), KNOWN);
});

test('with the account chosen, the last picture is there until the new one is', async (t) => {
  const { answerWith, keep, signedIn, start, wait } = mac(t);
  const picture = 'data:image/png;base64,AAAA';
  await keep('anna', { ...KNOWN, email: 'anna@example.com', picture });
  signedIn('anna');
  answerWith(silent);
  const { profile, rows } = start({ here: false });
  profile.belongsTo(is('anna'));
  await wait();
  assert.deepEqual(rows.at(-1), { ...KNOWN, picture });
});
