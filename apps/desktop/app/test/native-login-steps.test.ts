import assert from 'node:assert/strict';
import test from 'node:test';
import { asEmail, loginAttempt } from '../src/main/native-login/attempt.ts';

type Said = { status?: number; body?: unknown; type?: string };
const LEVEL = '/api/auth/mfa/totp/assurance-level';
const LOGIN = '/api/v1/auth/password-login';
const CODE = '/api/v1/auth/mfa/totp/complete';
const SIGN_OUT = '/api/auth/logout';
const FROM_APP = { 'x-tuturuuu-account-action': '1' };
const COMPLETE = { body: { status: 'complete' } };
const LEFT = { status: 403, body: { code: 'MFA_REQUIRED' } };
const DONE = { body: { currentLevel: 'aal1', nextLevel: 'aal1' } };
const GIVEN = { identifier: 'person', password: 'made up' };

/** The website, with its next answers for each path. */
function site(
  answers: Record<string, Said[]>,
  token: string | null | false = 'token'
) {
  const asked: { path: string; init: RequestInit }[] = [];
  const stop = new AbortController();
  let checks = 0;
  const { end, submit } = loginAttempt(
    async (address, init) => {
      const { origin, pathname: path } = new URL(address);
      assert.equal(origin, 'https://tuturuuu.com');
      asked.push({ path, init });
      const next = answers[path]?.shift();
      if (!next) throw new Error('No connection');
      const { status = 200, body = {}, type = 'application/json' } = next;
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': type },
      });
    },
    'vi',
    async () => {
      checks += 1;
      return token;
    },
    stop.signal
  );
  const paths = () => asked.map(({ path }) => path);
  return { asked, checks: () => checks, end, paths, stop, submit };
}

test('a name without an address of its own is one of ours', () => {
  assert.equal(asEmail(' person '), 'person@tuturuuu.com');
  assert.equal(asEmail('a@example.org'), 'a@example.org');
  for (const one of ['', 'a@@example.org', 'a b', null, {}, 'a'.repeat(300)])
    assert.equal(asEmail(one), null);
});

test('a password alone ends the sign-in only when the website says so', async () => {
  const { asked, checks, paths, submit } = site({
    [LOGIN]: [{ body: { success: true } }],
    [LEVEL]: [DONE],
  });
  assert.deepEqual(await submit('primary', GIVEN), { step: 'complete' });
  assert.deepEqual(paths(), [LOGIN, LEVEL]);
  assert.equal(checks(), 1);
  const { init } = asked[0] ?? {};
  assert.equal(init?.method, 'POST');
  assert.equal(init?.redirect, 'error');
  assert.equal(init?.cache, 'no-store');
  assert.deepEqual(JSON.parse(String(init?.body)), {
    ...{ email: 'person@tuturuuu.com', password: 'made up' },
    ...{ captchaToken: 'token', client: 'web', locale: 'vi' },
  });
  // It is over: nothing more is sent.
  assert.deepEqual(await submit('primary', GIVEN), { step: 'refused' });
  assert.equal(asked.length, 2);
});

test('the code step sends each code once, and asks again what is left', async () => {
  const { asked, paths, submit } = site({
    [LOGIN]: [{ body: { success: true } }],
    [LEVEL]: [LEFT, { body: { currentLevel: 'aal2', nextLevel: 'aal2' } }],
    [CODE]: [{ status: 400 }, COMPLETE],
  });
  assert.deepEqual(await submit('primary', GIVEN), { step: 'factor' });
  for (const bad of ['12345', '1234567', 'abcdef', 123456, null])
    assert.deepEqual(await submit('factor', bad), { step: 'refused' });
  assert.equal(asked.length, 2);
  assert.deepEqual(await submit('factor', '000000'), { step: 'refused' });
  assert.deepEqual(await submit('factor', '111111'), { step: 'complete' });
  assert.deepEqual(paths(), [LOGIN, LEVEL, CODE, CODE, LEVEL]);
  const { init } = asked[3] ?? {};
  assert.deepEqual(JSON.parse(String(init?.body)), { code: '111111' });
  assert.deepEqual(init?.headers, {
    ...{ 'content-type': 'application/json', ...FROM_APP },
  });
});

test('a right code does not count while the website still wants a step', async () => {
  for (const [code, levels] of [
    [COMPLETE, [LEFT, LEFT]],
    [LEFT, [LEFT]],
    [{ status: 401 }, [LEFT]],
  ] as const) {
    const { submit } = site({
      [LOGIN]: [{ body: { success: true } }],
      [LEVEL]: [...levels],
      [CODE]: [code],
    });
    assert.deepEqual(await submit('primary', GIVEN), { step: 'factor' });
    // Another code would not help. It begins with the password again.
    assert.deepEqual(await submit('factor', '111111'), { step: 'again' });
  }
});

test('a website without the code step says so, and takes no other way', async () => {
  for (const code of [{ status: 404 }, { status: 503 }, { body: {} }]) {
    const { paths, submit } = site({
      [LOGIN]: [{ body: { success: true } }],
      [LEVEL]: [LEFT],
      [CODE]: [code],
    });
    await submit('primary', GIVEN);
    assert.deepEqual(await submit('factor', '1'.repeat(6)), {
      step: 'unavailable',
    });
    assert.deepEqual(paths(), [LOGIN, LEVEL, CODE]);
  }
});

test('what has begun and is not used is signed out once', async () => {
  const { asked, end, paths, stop, submit } = site({
    [LOGIN]: [{ body: { success: true } }],
    [LEVEL]: [LEFT],
    [SIGN_OUT]: [{}],
  });
  await submit('primary', GIVEN);
  // Closing the form ends everything else, but not this.
  stop.abort();
  await end();
  await end();
  assert.deepEqual(paths(), [LOGIN, LEVEL, SIGN_OUT]);
  // The password's answer may carry a session, so it is waited for too.
  assert.equal(asked[0]?.init.signal?.aborted, false);
  assert.equal(asked[1]?.init.signal?.aborted, true);
  const { init } = asked[2] ?? {};
  assert.equal(init?.method, 'POST');
  assert.equal(init?.body, undefined);
  assert.deepEqual(init?.headers, FROM_APP);
  assert.equal(init?.signal?.aborted, false);
});

test('a sign-out waits for the answer that is still on its way', async () => {
  const { end, paths, submit } = site({
    [LOGIN]: [{ body: { success: true } }],
    [SIGN_OUT]: [{}],
  });
  const answer = submit('primary', GIVEN);
  await end();
  assert.deepEqual(await answer, { step: 'offline' });
  assert.deepEqual(paths(), [LOGIN, LEVEL, SIGN_OUT]);
  assert.deepEqual(await submit('factor', '111111'), { step: 'refused' });
});

test('there is nothing to sign out before the password was right', async () => {
  for (const said of [{ status: 401 }, { status: 429 }]) {
    const { end, paths, submit } = site({ [LOGIN]: [said] });
    await submit('primary', GIVEN);
    await end();
    assert.deepEqual(paths(), [LOGIN]);
  }
  const { asked, end } = site({});
  await end();
  assert.equal(asked.length, 0);
});

test('an answer that got lost may have begun a session', async () => {
  for (const said of [[], [{ status: 502 }]]) {
    const { end, paths, submit } = site({ [LOGIN]: said, [SIGN_OUT]: [{}] });
    await submit('primary', GIVEN);
    await end();
    assert.deepEqual(paths(), [LOGIN, SIGN_OUT]);
  }
});

test('no unknown answer counts as signed in', async () => {
  const levels: [Said, string][] = [
    [{ body: {} }, 'unavailable'],
    [{ body: { currentLevel: 'aal1' } }, 'unavailable'],
    [{ body: { currentLevel: 'aal9', nextLevel: 'aal9' } }, 'unavailable'],
    [{ body: 'aal1', type: 'text/html' }, 'unavailable'],
    [{ status: 401 }, 'refused'],
    [{ status: 403, body: { code: 'OTHER' } }, 'refused'],
    [{ status: 404 }, 'unavailable'],
    [{ status: 503 }, 'unavailable'],
  ];
  for (const [said, step] of levels) {
    const { submit } = site({
      [LOGIN]: [{ body: { success: true } }],
      [LEVEL]: [said],
    });
    assert.deepEqual(await submit('primary', GIVEN), { step });
  }
  const { paths, submit } = site({ [LOGIN]: [{ body: { success: false } }] });
  assert.deepEqual(await submit('primary', GIVEN), { step: 'refused' });
  assert.deepEqual(paths(), [LOGIN]);
});

test('too many tries say how long to wait, within a day', async () => {
  for (const [retryAfter, seconds] of [
    [90.2, 91],
    [1e9, 86_400],
    [-1, 60],
    ['x', 60],
  ]) {
    const { submit } = site({
      [LOGIN]: [{ status: 429, body: { retryAfter } }],
    });
    assert.deepEqual(await submit('primary', GIVEN), { step: 'wait', seconds });
  }
});

test('without the check for people no password leaves', async () => {
  for (const [token, step] of [
    [null, 'offline'],
    [false, 'primary'],
  ] as const) {
    const { asked, submit } = site({}, token);
    assert.deepEqual(await submit('primary', GIVEN), { step });
    assert.equal(asked.length, 0);
  }
});

test('out of order, twice at once or after the end, nothing is asked', async () => {
  const one = site({});
  for (const [action, given] of [
    ['factor', '123456'],
    ['primary', null],
    ['primary', { ...GIVEN, password: '' }],
    ['primary', { ...GIVEN, password: 'x'.repeat(4097) }],
    ['other', GIVEN],
  ])
    assert.deepEqual(await one.submit(action, given), { step: 'refused' });
  assert.equal(one.checks(), 0);
  const first = one.submit('primary', GIVEN);
  assert.deepEqual(await one.submit('primary', GIVEN), { step: 'refused' });
  assert.deepEqual(await first, { step: 'offline' });
  assert.equal(one.asked.length, 1);
  one.stop.abort();
  assert.deepEqual(await one.submit('primary', GIVEN), { step: 'refused' });
  assert.equal(one.asked.length, 1);
});
