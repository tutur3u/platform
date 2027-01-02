import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { FakeContents, seen, View } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { checkHuman } = await import('../src/main/native-login/check.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const ADDRESS = 'https://tuturuuu.com/native-integrity/desktop-check?lang=en';
const tick = () => new Promise((resolve) => setImmediate(resolve));
const card = { x: 0, y: 0, width: 400, height: 500, top: 80, rem: 16 };

/** The check, open. Its page gives the token when `solve` is called. */
async function open(t: TestContext) {
  let solve: (token: unknown) => void = () => {};
  Object.assign(FakeContents.prototype, {
    executeJavaScript: () => new Promise((resolve) => (solve = resolve)),
  });
  const life = new AbortController();
  t.after(() => life.abort());
  const parent = new View();
  const answer = checkHuman(
    parent as never,
    { card: () => card, onMoved: () => () => {} },
    'en',
    life.signal
  );
  const page = seen.contents.at(-1);
  assert.ok(page);
  await tick();
  return {
    ...{ answer, life, page, parent },
    solve: (token: unknown) => solve(token),
  };
}

test('the answer of its page is the token, and the page closes', async (t) => {
  const { answer, page, parent, solve } = await open(t);
  assert.equal(page.url, ADDRESS);
  solve('token');
  assert.equal(await answer, 'token');
  assert.ok(page.destroyed);
  assert.equal(parent.children.length, 0);
});

test('nothing but a short text is a token', async (t) => {
  for (const given of ['', 'a'.repeat(2049), 7, null, { token: 'token' }]) {
    const { answer, solve } = await open(t);
    solve(given);
    assert.equal(await answer, null);
  }
});

test('its page loads itself and the check of Cloudflare only', async (t) => {
  const { page } = await open(t);
  const decide = page.session.rules.get('leave') as unknown as (
    details: { url: string; resourceType: string },
    answer: (given: { cancel?: boolean }) => void
  ) => void;
  const lets = (url: string, resourceType: string) => {
    let isLet = false;
    decide({ url, resourceType }, ({ cancel }) => (isLet = !cancel));
    return isLet;
  };
  assert.ok(lets(ADDRESS, 'mainFrame'));
  assert.ok(lets('https://challenges.cloudflare.com/api.js', 'script'));
  for (const [url, kind] of [
    ['https://challenges.cloudflare.com/api.js', 'mainFrame'],
    ['https://tuturuuu.com/login', 'mainFrame'],
    [`${ADDRESS}&more=1`, 'mainFrame'],
    ['https://tuturuuu.com/api/v1/auth/password-login', 'xhr'],
    ['https://challenges.cloudflare.com.example.org/api.js', 'script'],
    ['http://challenges.cloudflare.com/api.js', 'script'],
  ] as const)
    assert.equal(lets(url, kind), false, `${kind} ${url}`);
});

test('its page has no rights, no windows, no files and nothing of ours', async (t) => {
  const { page } = await open(t);
  const { partition, preload, ...rest } = page.preferences;
  assert.match(String(partition), /^login-check-/);
  assert.equal(preload, undefined);
  assert.deepEqual(rest, {
    ...{ contextIsolation: true, sandbox: true, nodeIntegration: false },
    ...{ devTools: false, spellcheck: false, webviewTag: false },
  });
  const rule = (name: string) =>
    page.session.rules.get(name) as unknown as (...args: unknown[]) => unknown;
  assert.equal(rule('check')(), false);
  let isGiven: unknown = null;
  rule('request')({}, 'media', (given: unknown) => (isGiven = given));
  assert.equal(isGiven, false);
  assert.deepEqual(page.newWindow(), { action: 'deny' });
  let isStopped = false;
  rule('will-download')({ preventDefault: () => (isStopped = true) });
  assert.ok(isStopped);
});

test('a page that leads elsewhere gives nothing any more', async (t) => {
  for (const lead of [
    'will-navigate',
    'will-redirect',
    'did-navigate-in-page',
    'another address',
  ]) {
    const { answer, page, solve } = await open(t);
    let isStopped = false;
    const event = {
      isMainFrame: true,
      preventDefault: () => (isStopped = true),
    };
    if (lead === 'another address') page.url = 'https://tuturuuu.com/login';
    else page.emit(lead, event, 'https://example.org/', true);
    solve('token');
    assert.equal(await answer, null, lead);
    if (lead.startsWith('will')) assert.ok(isStopped, lead);
    assert.ok(page.destroyed);
  }
});

test('locking, cancelling and Escape end it without a token', async (t) => {
  t.after(() => setLocked(false));
  const locked = await open(t);
  setLocked(true);
  locked.solve('token');
  assert.equal(await locked.answer, null);
  setLocked(false);
  const cancelled = await open(t);
  cancelled.life.abort();
  cancelled.solve('token');
  assert.equal(await cancelled.answer, null);
  const left = await open(t);
  left.page.emit('before-input-event', {}, { key: 'Escape' });
  assert.equal(await left.answer, false);
});
