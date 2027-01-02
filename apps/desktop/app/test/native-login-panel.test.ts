import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  BaseWindow,
  FakeContents,
  seen,
  session,
  shell,
  View,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { showLogin } = await import('../src/main/native-login/panel.ts');
const { loginForm } = await import('../src/main/native-login/form.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

type Decide = (
  details: { url: string },
  answer: (given: { cancel?: boolean }) => void
) => void;

/** The store of one try, and the website behind it. */
class Store {
  readonly name: string;
  readonly website: (path: string) => Promise<Response>;
  cleared = 0;
  decide: Decide = () => {};
  webRequest = {
    onBeforeRequest: (decide: Decide) => void (this.decide = decide),
  };
  constructor(name: string, website: Store['website']) {
    this.name = name;
    this.website = website;
  }
  fetch = (address: string) => this.website(new URL(address).pathname);
  async clearStorageData() {
    this.cleared += 1;
  }
  /** Whether a request to this address may leave. */
  lets(url: string): boolean {
    let isLet = false;
    this.decide({ url }, ({ cancel }) => (isLet = !cancel));
    return isLet;
  }
}

const said = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const tick = () => new Promise((resolve) => setImmediate(resolve));
const FORM = 'data:text/html;charset=utf-8,form';
const GIVEN = { identifier: 'person', password: 'made up' };
const DONE = () => said({ currentLevel: 'aal1', nextLevel: 'aal1' });
const LEFT = () => said({ code: 'MFA_REQUIRED' }, 403);
const LOGIN = '/api/v1/auth/password-login';
const LEVEL = '/api/auth/mfa/totp/assurance-level';
const CODE = '/api/v1/auth/mfa/totp/complete';
const SIGN_OUT = '/api/auth/logout';

async function openForm(t: TestContext) {
  const stores: Store[] = [];
  const asked: string[] = [];
  const answers: (Response | Promise<Response>)[] = [];
  t.mock.method(session, 'fromPartition', ((name: string) => {
    const store = new Store(name, async (path) => {
      asked.push(path);
      const next = answers.shift();
      if (!next) throw new Error('No connection');
      return next;
    });
    stores.push(store);
    return store;
  }) as never);
  const opened: string[] = [];
  t.mock.method(shell, 'openExternal', (async (url: string) => {
    opened.push(url);
  }) as never);
  // What the check on the website gives.
  Object.assign(FakeContents.prototype, {
    executeJavaScript: async () => 'token',
  });
  const window = new BaseWindow();
  const stage = Object.assign(new View(), {
    on() {},
    removeListener() {},
  });
  const did: string[] = [];
  const taken: unknown[] = [];
  const answer: { isTaken: boolean | Promise<boolean> } = { isTaken: true };
  const login = showLogin(
    stage as never,
    window as never,
    FORM,
    'en',
    {
      async accept(from) {
        taken.push(from);
        return answer.isTaken;
      },
      website: () => void did.push('website'),
    },
    () => void did.push('closed')
  );
  const page = seen.contents.at(-1);
  assert.ok(page);
  await tick();
  const from = { senderFrame: page.mainFrame };
  const submit = (action: unknown, given?: unknown, event: object = from) =>
    page.ipc.handlers.get('native-login:submit')?.(event, action, given);
  const press = (name: string, event: object = from) =>
    page.ipc.emit(`native-login:${name}`, event);
  t.after(() => login.close());
  return {
    ...{ answer, answers, asked, did, from, login, opened, page, press },
    ...{ stage, stores, submit, taken, window },
  };
}

test('a build without its pages has no form, and none that is broken', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'form-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = pathToFileURL(join(folder, 'sign-in.json'));
  assert.equal(loginForm('en', file), null);
  writeFileSync(file, '{"en":"<!doctype html><p>A b"}');
  assert.equal(
    loginForm('en', file),
    'data:text/html;charset=utf-8,%3C!doctype%20html%3E%3Cp%3EA%20b'
  );
  assert.equal(loginForm('vi', file), null);
  for (const broken of [
    'null',
    '[]',
    '{',
    '{"en":1}',
    '{"en":"https://a.b"}',
  ]) {
    writeFileSync(file, broken);
    assert.equal(loginForm('en', file), null);
  }
});

test('the page of the form is alone, and reaches nothing', async (t) => {
  const { page } = await openForm(t);
  const { preferences } = page;
  assert.match(String(preferences.partition), /^login-form-/);
  assert.match(String(preferences.preload), /\/native-login\.cjs$/);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.devTools, false);
  assert.deepEqual(page.newWindow(), { action: 'deny' });
});

test('a finished sign-in is handed over once, and the form closes', async (t) => {
  const { answers, asked, did, page, stores, submit, taken } =
    await openForm(t);
  answers.push(said({ success: true }), DONE());
  assert.deepEqual(await submit('primary', GIVEN), { step: 'complete' });
  await tick();
  // It belongs to the account now, so nobody signs it out.
  assert.deepEqual(asked, [LOGIN, LEVEL]);
  assert.equal(stores[0]?.cleared, 1);
  assert.deepEqual(taken, stores);
  assert.match(stores[0]?.name ?? '', /^login-attempt-/);
  assert.equal(stores[0]?.lets('https://tuturuuu.com/api/x'), true);
  assert.equal(stores[0]?.lets('https://tuturuuu.com/other'), false);
  assert.equal(stores[0]?.lets('https://example.org/api/'), false);
  assert.deepEqual(did, ['closed']);
  assert.equal(page.isDestroyed(), true);
});

test('the second step goes on in the same store', async (t) => {
  const { answers, stores, submit, taken } = await openForm(t);
  answers.push(said({ success: true }), LEFT());
  assert.deepEqual(await submit('primary', GIVEN), { step: 'factor' });
  assert.equal(taken.length, 0);
  answers.push(said({ status: 'complete' }), DONE());
  assert.deepEqual(await submit('factor', '123456'), { step: 'complete' });
  assert.equal(stores.length, 1);
  assert.deepEqual(taken, stores);
});

test('a try that fails leaves nothing, and the next one is new', async (t) => {
  const { answers, asked, did, stores, submit, taken } = await openForm(t);
  answers.push(said({}, 401));
  assert.deepEqual(await submit('primary', GIVEN), { step: 'refused' });
  await tick();
  assert.equal(stores[0]?.cleared, 1);
  assert.deepEqual(asked, [LOGIN]);
  assert.deepEqual(await submit('factor', '123456'), { step: 'refused' });
  answers.push(said({ success: true }), LEFT(), LEFT(), said({}));
  assert.deepEqual(await submit('primary', GIVEN), { step: 'factor' });
  assert.deepEqual(await submit('factor', '123456'), { step: 'again' });
  await tick();
  assert.deepEqual(asked.slice(1), [LOGIN, LEVEL, CODE, SIGN_OUT]);
  assert.equal(stores.length, 2);
  assert.equal(stores[1]?.cleared, 1);
  assert.equal(taken.length, 0);
  assert.deepEqual(did, []);
});

test('a store that takes nobody in leaves the form open', async (t) => {
  const { answer, answers, asked, did, stores, submit } = await openForm(t);
  answer.isTaken = false;
  // Without a connection it can't be signed out. Still nothing stays.
  answers.push(said({ success: true }), DONE());
  assert.deepEqual(await submit('primary', GIVEN), { step: 'unavailable' });
  await tick();
  assert.equal(asked.at(-1), SIGN_OUT);
  assert.equal(stores[0]?.cleared, 1);
  assert.deepEqual(did, []);
});

test('cancelled or locked in the middle, a late answer counts for nothing', async (t) => {
  for (const end of ['cancel', 'lock']) {
    const { answers, asked, did, page, press, stores, submit, taken } =
      await openForm(t);
    let arrive: (value: Response) => void = () => {};
    const late = new Promise<Response>((resolve) => (arrive = resolve));
    answers.push(said({ success: true }), late, said({}));
    const result = submit('primary', GIVEN);
    for (let turn = 0; turn < 5; turn++) await tick();
    if (end === 'cancel') press('cancel');
    else {
      setLocked(true);
      setLocked(false);
    }
    arrive(DONE());
    assert.deepEqual(await result, { step: 'refused' }, end);
    await tick();
    assert.deepEqual(asked, [LOGIN, LEVEL, SIGN_OUT], end);
    assert.equal(taken.length, 0, end);
    assert.deepEqual(did, ['closed'], end);
    assert.equal(stores[0]?.cleared, 1, end);
    assert.equal(page.isDestroyed(), true, end);
  }
});

test('closed while the account takes it over, it is not signed out', async (t) => {
  const { answer, answers, asked, press, submit } = await openForm(t);
  let take: (isTaken: boolean) => void = () => {};
  answer.isTaken = new Promise((resolve) => (take = resolve));
  answers.push(said({ success: true }), DONE());
  const result = submit('primary', GIVEN);
  for (let turn = 0; turn < 5; turn++) await tick();
  press('cancel');
  take(true);
  assert.deepEqual(await result, { step: 'complete' });
  await tick();
  assert.deepEqual(asked, [LOGIN, LEVEL]);
});

test('only a press in the form of the window in front counts', async (t) => {
  const { asked, did, from, press, stores, submit, window } = await openForm(t);
  const other = { senderFrame: {} };
  assert.deepEqual(await submit('primary', GIVEN, other), { step: 'refused' });
  for (const name of ['cancel', 'website', 'forgot']) press(name, other);
  window.focused = false;
  assert.deepEqual(await submit('primary', GIVEN, from), { step: 'refused' });
  assert.equal(stores.length, 0);
  assert.equal(asked.length, 0);
  assert.deepEqual(did, []);
});

test('the other ways lead to the website, without what was typed', async (t) => {
  const { did, opened, press } = await openForm(t);
  press('forgot');
  assert.deepEqual(opened, ['https://tuturuuu.com/en/auth/recovery']);
  assert.deepEqual(did, []);
  press('website');
  assert.deepEqual(did, ['closed', 'website']);
});
