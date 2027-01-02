import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { globSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { accountWeb, pageGone, pageSeen } from '../src/main/account-renewal.ts';
import { readAccountAt } from '../src/main/account-web.ts';
import { SESSION_PARTITION } from '../src/main/config.ts';
import { identityOf } from '../src/main/identity.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { ActiveAccount } = await import('../src/main/active-account.ts');

const HOUR = 3_600_000;
const ANNA = 'persist:anna';
const BEN = 'persist:ben';
const soon = async () => {
  for (let turn = 0; turn < 10; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};
const cookieOf = (person: string, forMs: number) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = (Date.now() + forMs) / 1000;
  const claims = { sub: person, session_id: person, exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
};

/** Two stores, each with its own person. The website hears who asks. */
function twoAccounts(lasts = HOUR) {
  const arrived: { who: string | undefined; name: string }[] = [];
  const answers: ((answer?: Response) => void)[] = [];
  const stopped: string[] = [];
  const prepared: string[] = [];
  const stores = new Map<string, ReturnType<typeof aStore>>();
  function aStore(partition: string) {
    const person = partition.replace('persist:', '');
    const cookies = Object.assign(new EventEmitter(), {
      value: cookieOf(person, lasts),
      /** Holds a read until the test lets it go. */
      hold: null as Promise<void> | null,
      async get() {
        const { value } = cookies;
        await cookies.hold;
        return [{ name: 'sb-test-auth-token', value }];
      },
    });
    return {
      cookies,
      partition,
      fetch: (url: string, init: RequestInit = {}) => {
        const name = url.replace(/^.*\/api\//, '');
        // As Chromium does it: the cookies of this store, at this moment.
        const [cookie] = [{ name: 'sb-test-auth-token', value: cookies.value }];
        arrived.push({
          who: identityOf(cookie ? [cookie] : [])?.person,
          name,
        });
        return new Promise<Response>((resolve, reject) => {
          answers.push((answer = Response.json({ of: person })) =>
            resolve(answer)
          );
          init.signal?.addEventListener('abort', () => {
            stopped.push(name);
            reject(new Error('Stopped'));
          });
        });
      },
    };
  }
  const account = new ActiveAccount(ANNA, (partition) => {
    const known = stores.get(partition) ?? aStore(partition);
    stores.set(partition, known);
    return known as unknown as Electron.Session;
  });
  account.prepare((web) =>
    prepared.push((web as unknown as { partition: string }).partition)
  );
  const cookiesOf = (partition: string) => {
    const store = stores.get(partition);
    assert.ok(store);
    return store.cookies;
  };
  const webFor = accountWeb(account, () => false);
  return {
    ...{ account, answers, arrived, cookiesOf, prepared, stopped, webFor },
    ask: (person: string, name: string) =>
      readAccountAt(
        webFor(person, () => true),
        `/api/${name}`
      ),
  };
}

test('a request checked for one account never leaves with the cookies of another', async () => {
  const { account, arrived, ask, cookiesOf } = twoAccounts();
  let go = () => {};
  cookiesOf(ANNA).hold = new Promise((resolve) => {
    go = resolve;
  });
  const waiting = assert.rejects(ask('anna', 'one'));
  await soon();
  account.use(BEN);
  go();
  await waiting;
  // Neither as Ben nor, now that she is not in front, as Anna.
  assert.deepEqual(arrived, []);
  await assert.rejects(ask('anna', 'two'), /no longer wanted/);
  assert.deepEqual(arrived, []);
});

test('what was asked before another account came is stopped', async () => {
  const { account, answers, arrived, ask, stopped } = twoAccounts();
  const waiting = assert.rejects(ask('anna', 'one'));
  await soon();
  account.use(BEN);
  await waiting;
  assert.deepEqual(stopped, ['one']);
  const ben = ask('ben', 'two');
  await soon();
  answers.at(-1)?.();
  assert.deepEqual(await ben, { of: 'ben' });
  assert.deepEqual(arrived, [
    { who: 'anna', name: 'one' },
    { who: 'ben', name: 'two' },
  ]);
});

test('a renewal ends in its own store, and nobody gets its answer', async () => {
  const { account, answers, arrived, ask, stopped } = twoAccounts(60_000);
  const waiting = assert.rejects(ask('anna', 'one'), /Another account/);
  await soon();
  account.use(BEN);
  await soon();
  assert.deepEqual(stopped, []);
  // Ben doesn't wait for the renewal of Anna.
  const ben = ask('ben', 'two');
  await soon();
  assert.deepEqual(
    arrived.map(({ who }) => who),
    ['anna', 'ben']
  );
  answers[0]?.();
  await waiting;
  // The end of hers is not the end of his, so his next one still waits.
  const next = ask('ben', 'three');
  await soon();
  assert.equal(arrived.length, 2);
  answers[1]?.();
  await ben;
  await soon();
  assert.equal(arrived.length, 3);
  answers[2]?.();
  await next;
});

test('a change that has left is not stopped halfway', async () => {
  const { account, answers, stopped, webFor } = twoAccounts();
  const { fetch } = webFor('anna', () => true);
  const waiting = assert.rejects(
    fetch('https://tuturuuu.com/api/change', { method: 'PATCH' }),
    /Another account/
  );
  await soon();
  account.use(BEN);
  await soon();
  assert.deepEqual(stopped, []);
  answers[0]?.();
  await waiting;
});

test('the text of an answer that is on its way ends too', async () => {
  const { account, answers, stopped, webFor } = twoAccounts(60_000);
  const { fetch } = webFor('anna', () => true);
  const waiting = fetch('https://tuturuuu.com/api/one');
  await soon();
  answers[0]?.();
  await waiting;
  account.use(BEN);
  assert.deepEqual(stopped, ['one']);
});

test('a page of the account that was left holds nobody up', async (t) => {
  const { account, answers, arrived, ask } = twoAccounts(60_000);
  const page = { store: account.store().key };
  pageSeen(page, true);
  t.after(() => pageGone(page));
  account.use(BEN);
  const ben = ask('ben', 'one');
  await soon();
  assert.deepEqual(arrived, [{ who: 'ben', name: 'one' }]);
  answers[0]?.();
  await ben;
});

test('access from before stays refused when the same account is back', async () => {
  const { account, answers, arrived, ask, webFor } = twoAccounts();
  const before = webFor('anna', () => true);
  account.use(BEN);
  account.use(ANNA);
  await assert.rejects(readAccountAt(before, '/api/one'), /Another account/);
  assert.deepEqual(arrived, []);
  const anew = ask('anna', 'two');
  await soon();
  answers[0]?.();
  assert.deepEqual(await anew, { of: 'anna' });
});

test('those who follow the sign-in hear the active store and no other', async () => {
  const { account, cookiesOf } = twoAccounts();
  const heard: string[] = [];
  const cookie = { name: 'sb-test-auth-token' };
  const stop = account.follow({
    changed: () => heard.push('changed'),
    retry: () => heard.push('retry'),
  });
  cookiesOf(ANNA).emit('changed', {}, cookie);
  account.use(BEN);
  account.use(BEN);
  cookiesOf(ANNA).emit('changed', {}, cookie);
  cookiesOf(BEN).emit('changed', {}, cookie);
  assert.deepEqual(heard, ['changed', 'retry', 'changed']);
  stop();
  account.use(ANNA);
  cookiesOf(ANNA).emit('changed', {}, cookie);
  assert.equal(heard.length, 3);
  // Once each, however often the accounts change.
  assert.equal(cookiesOf(ANNA).listenerCount('changed'), 1);
  assert.equal(cookiesOf(BEN).listenerCount('changed'), 0);
});

test('a question about the person that overlaps the change is answered anew', async () => {
  const { account, cookiesOf } = twoAccounts();
  let go = () => {};
  cookiesOf(ANNA).hold = new Promise((resolve) => {
    go = resolve;
  });
  const read = account.read();
  account.use(BEN);
  go();
  assert.equal(identityOf(await read)?.person, 'ben');
});

test('each store has the rules of the app once, before anything uses it', () => {
  const { account, prepared } = twoAccounts();
  assert.deepEqual(prepared, [ANNA]);
  account.use(BEN);
  assert.equal(account.partition, BEN);
  assert.deepEqual(prepared, [ANNA, BEN]);
  account.use(ANNA);
  assert.deepEqual(prepared, [ANNA, BEN]);
});

test('no other file reaches for the store of an account', () => {
  const root = join(import.meta.dirname, '../src');
  const ACTIVE = 'main/active-account.ts';
  /** Stores of the app's own pages, which hold no sign-in. */
  const OWN = [
    'main/key-window/sheet.ts',
    // One in memory for each try to sign in, gone with that try.
    'main/native-login/panel.ts',
    'main/pages/closed-session.ts',
    'main/profile/picture.ts',
    'main/this-mac/view.ts',
  ];
  const files = globSync('**/*.{ts,cts}', { cwd: root });
  assert.ok(files.includes(ACTIVE));
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    if (file !== 'main/config.ts' && file !== ACTIVE)
      assert.doesNotMatch(
        text,
        /SESSION_PARTITION|persist:tuturuuu-desktop/,
        file
      );
    assert.doesNotMatch(text, /defaultSession|fromPath\(/, file);
    if (file !== ACTIVE && !OWN.includes(file))
      assert.doesNotMatch(text, /fromPartition/, file);
  }
  const login = readFileSync(join(root, 'main/native-login/panel.ts'), 'utf8');
  assert.deepEqual(login.match(/fromPartition\(.*/g), [
    'fromPartition(`login-attempt-${randomUUID()}`, {',
  ]);
  const page = readFileSync(join(root, 'main/web-page.ts'), 'utf8');
  assert.match(page, /partition: account\.partition,/);
  assert.equal(SESSION_PARTITION, 'persist:tuturuuu-desktop');
});
