import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  LOGIN_URL,
  NATIVE_CALLBACK_URL,
  OAUTH_CALLBACK_URL,
  OAUTH_START_URL,
} from '../src/main/config.ts';
import { setLocked } from '../src/main/lock/state.ts';
import {
  isManualLogin,
  PendingLogin,
  parseLoginCallback,
  prepareOAuthHandoff,
} from '../src/main/oauth.ts';
import { retryTarget } from '../src/main/offline.ts';
import { decideNavigation } from '../src/main/url-policy.ts';

const CHALLENGE = 'a'.repeat(43);
const CODE = randomUUID();

function startUrl(overrides: Record<string, string | null> = {}): string {
  const url = new URL(OAUTH_START_URL);
  const params = {
    provider: 'google',
    redirect_to: OAUTH_CALLBACK_URL,
    code_challenge: CHALLENGE,
    code_challenge_method: 's256',
    ...overrides,
  };
  for (const [name, value] of Object.entries(params))
    if (value !== null) url.searchParams.set(name, value);
  return url.href;
}

function handoff(raw: string) {
  const start = prepareOAuthHandoff(raw);
  assert.equal(start.kind, 'handoff');
  return start.kind === 'handoff' ? start.handoff : assert.fail();
}

test('a provider sign-in leaves for the system browser', () => {
  const raw = startUrl({ prompt: 'select_account', scopes: 'email profile' });
  assert.equal(decideNavigation(raw).action, 'oauth');
  const { browserUrl, completionUrl } = handoff(raw);
  const url = new URL(browserUrl);
  assert.equal(`${url.origin}${url.pathname}`, OAUTH_START_URL);
  assert.deepEqual(url.searchParams.getAll('redirect_to'), [
    NATIVE_CALLBACK_URL,
  ]);
  assert.equal(url.searchParams.get('code_challenge'), CHALLENGE);
  assert.equal(url.searchParams.get('prompt'), 'select_account');
  assert.equal(url.searchParams.get('scopes'), 'email profile');
  assert.equal(completionUrl, OAUTH_CALLBACK_URL);
});

test('a second redirect target cannot survive the rewrite', () => {
  const raw = `${startUrl()}&redirect_to=https%3A%2F%2Fevil.example`;
  assert.deepEqual(
    new URL(handoff(raw).browserUrl).searchParams.getAll('redirect_to'),
    [NATIVE_CALLBACK_URL]
  );
});

test('the page destination returns with the sign-in', () => {
  const redirect = new URL(OAUTH_CALLBACK_URL);
  redirect.searchParams.set('returnUrl', 'https://finance.tuturuuu.com/x?a=1');
  redirect.searchParams.set('nextUrl', '/tasks');
  redirect.searchParams.set('code', 'attacker');
  redirect.searchParams.set('unknown', '1');
  const url = new URL(
    handoff(startUrl({ redirect_to: redirect.href })).completionUrl
  );
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    returnUrl: 'https://finance.tuturuuu.com/x?a=1',
    nextUrl: '/tasks',
  });
});

for (const redirect_to of [
  null,
  'https://evil.example/api/auth/callback?nextUrl=/x',
  'https://tuturuuu.com.evil.example/api/auth/callback?nextUrl=/x',
  'https://tuturuuu.com/api/auth/logout?nextUrl=/x',
  'https://u:p@tuturuuu.com/api/auth/callback?nextUrl=/x',
  'nonsense',
])
  test(`sign-in always finishes on the web callback: ${redirect_to}`, () => {
    assert.equal(
      handoff(startUrl({ redirect_to })).completionUrl,
      OAUTH_CALLBACK_URL
    );
  });

for (const [name, overrides] of Object.entries<Record<string, string | null>>({
  'no challenge': { code_challenge: null },
  'short challenge': { code_challenge: 'abc' },
  'plain challenge': { code_challenge_method: 'plain' },
  'no challenge method': { code_challenge_method: null },
  'no provider': { provider: null },
}))
  test(`refuses a sign-in with ${name}`, () => {
    const raw = startUrl(overrides);
    assert.equal(prepareOAuthHandoff(raw).kind, 'rejected');
    assert.equal(decideNavigation(raw).action, 'block');
  });

for (const raw of [
  startUrl().replace('nzamlzqfdwaaxdefwraj', 'attacker'),
  startUrl().replace('/authorize', '/authorize/x'),
  startUrl().replace('https:', 'http:'),
])
  test(`only the production start URL is rewritten: ${raw.slice(0, 60)}`, () => {
    assert.equal(prepareOAuthHandoff(raw).kind, 'none');
    assert.equal(decideNavigation(raw).action, 'external');
  });

test('accepts a callback that carries one code', () => {
  for (const raw of [
    `${NATIVE_CALLBACK_URL}?code=${CODE}`,
    `${NATIVE_CALLBACK_URL}/?code=${CODE}`,
    `${NATIVE_CALLBACK_URL}?code=${CODE}&sb=`,
    `${NATIVE_CALLBACK_URL}?code=${CODE}#`,
  ])
    assert.deepEqual(parseLoginCallback(raw), { kind: 'code', code: CODE });
});

test('recognises a cancelled sign-in without keeping its text', () => {
  assert.deepEqual(
    parseLoginCallback(
      `${NATIVE_CALLBACK_URL}?error=access_denied&error_code=x&error_description=a+b#error=access_denied`
    ),
    { kind: 'error' }
  );
});

for (const [index, suffix] of [
  '',
  '?',
  '?code=',
  '?code=a%20b',
  '?code=a%26nextUrl%3D%2Fx',
  '?code=https%3A%2F%2Fevil.example',
  `?code=${'a'.repeat(256)}`,
  `?code=${CODE}&code=other`,
  `?code=${CODE}&error=access_denied`,
  `?code=${CODE}&returnUrl=https%3A%2F%2Fevil.example`,
  `?code=${CODE}&next=%2F`,
  `?code=${CODE}&sb=1`,
  `?code=${CODE}#access_token=x`,
  '#access_token=x&refresh_token=y',
  `/evil?code=${CODE}`,
  `//evil.example?code=${CODE}`,
  `.evil.example?code=${CODE}`,
  `:80?code=${CODE}`,
  `?code=${CODE}\n`,
  `\\?code=${CODE}`,
].entries())
  test(`rejects callback suffix case ${index}`, () => {
    assert.equal(
      parseLoginCallback(`${NATIVE_CALLBACK_URL}${suffix}`).kind,
      'rejected'
    );
  });

for (const [index, raw] of [
  `https://tuturuuu.com/api/auth/callback?code=${CODE}`,
  `com.tuturuuu.app.mobile://login-callback?code=${CODE}`,
  `com.tuturuuu.desktop.nightly://user@login-callback?code=${CODE}`,
  `com.tuturuuu.desktop.nightly:login-callback?code=${CODE}`,
  `com.tuturuuu.desktop.nightly://open/login-callback?code=${CODE}`,
].entries())
  test(`rejects a callback at another address, case ${index}`, () => {
    assert.equal(parseLoginCallback(raw).kind, 'rejected');
  });

const callback = `${NATIVE_CALLBACK_URL}?code=${CODE}`;

test('a callback finishes the sign-in this window started, once', () => {
  const pending = new PendingLogin();
  pending.start(`${OAUTH_CALLBACK_URL}?nextUrl=%2Ftasks`);
  assert.equal(
    pending.resolve(callback),
    `${OAUTH_CALLBACK_URL}?nextUrl=%2Ftasks&code=${CODE}`
  );
  assert.equal(pending.resolve(callback), null);
});

test('ignores unrequested and late callbacks', () => {
  const pending = new PendingLogin();
  assert.equal(pending.resolve(callback), null);
  pending.start(OAUTH_CALLBACK_URL, 0);
  assert.equal(pending.resolve(callback, 10 * 60 * 1000), null);
});

test('an invalid callback does not cancel the sign-in in progress', () => {
  const pending = new PendingLogin();
  pending.start(OAUTH_CALLBACK_URL);
  assert.equal(pending.resolve(`${callback}&next=/x`), null);
  assert.equal(pending.resolve(callback), `${OAUTH_CALLBACK_URL}?code=${CODE}`);
});

test('a cancelled sign-in returns to the login page', () => {
  const pending = new PendingLogin();
  pending.start(OAUTH_CALLBACK_URL);
  assert.equal(
    pending.resolve(`${NATIVE_CALLBACK_URL}?error=access_denied`),
    LOGIN_URL
  );
});

test('only the three browser providers start a handoff', () => {
  for (const provider of ['apple', 'google', 'github'])
    assert.equal(prepareOAuthHandoff(startUrl({ provider })).kind, 'handoff');
  assert.equal(
    prepareOAuthHandoff(startUrl({ provider: 'azure' })).kind,
    'rejected'
  );
});

test('a second click cannot extend the first attempt or replace its destination', () => {
  const pending = new PendingLogin();
  const first = pending.start(OAUTH_CALLBACK_URL, 0);
  assert.ok(first);
  assert.equal(pending.start(LOGIN_URL, 1), null);
  assert.equal(pending.resolve(callback, 600000), null);
  assert.ok(first.aborted);
  const second = pending.start(OAUTH_CALLBACK_URL);
  assert.ok(second);
  pending.cancel(first);
  assert.equal(second.aborted, false);
  pending.cancel(second);
  assert.equal(pending.resolve(callback), null);
});

test('locking invalidates the attempt even after unlocking', (t) => {
  t.after(() => setLocked(false));
  const pending = new PendingLogin();
  pending.start(OAUTH_CALLBACK_URL);
  setLocked(true);
  assert.equal(pending.start(OAUTH_CALLBACK_URL), null);
  setLocked(false);
  assert.equal(pending.resolve(callback), null);
  pending.start(OAUTH_CALLBACK_URL);
  setLocked(true);
  assert.equal(pending.resolve(callback), null);
});

test('only the manual first-party sign-in can start the browser', () => {
  for (const path of ['/login', '/en/login?nextUrl=%2F', '/vi/login/'])
    assert.ok(isManualLogin(new URL(path, LOGIN_URL).href));
  for (const raw of [
    LOGIN_URL + '?provider=google',
    LOGIN_URL + '?%70rovider=apple',
    LOGIN_URL + '?provider=&provider=github',
    'https://example.org/login',
    OAUTH_CALLBACK_URL,
    '',
  ])
    assert.equal(isManualLogin(raw), false);
});
test('leaving the sign-in drops a return and offline retry starts over', () => {
  const pending = new PendingLogin();
  let current = true;
  pending.start(OAUTH_CALLBACK_URL, 0, () => current);
  current = false;
  assert.ok(pending.resolve(callback, 1) === null);
  current = true;
  assert.ok(pending.resolve(callback, 2) === null);
  assert.equal(retryTarget(OAUTH_CALLBACK_URL + '?nextUrl=/'), LOGIN_URL);
});
