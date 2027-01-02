import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import {
  CODE,
  DONE,
  LEFT,
  LEVEL,
  LOGIN,
  openForm,
  SIGN_OUT,
  said,
  tick,
} from './native-login-help.ts';

const START = '/api/v1/auth/desktop-sign-in/start';
const EXCHANGE = '/api/v1/auth/desktop-sign-in/exchange';
const ATTEMPT = 'a'.repeat(43);
const BACK = 'b'.repeat(43);
const WAITING = { step: 'waiting' };

/** Until the app has dealt with what came over the network. */
const until = async (is: () => boolean) => {
  for (let turn = 0; turn < 400 && !is(); turn++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(is());
};

/** The form with a sign-in that waits for the browser. */
async function inBrowser(t: TestContext) {
  const form = await openForm(t, ['google', 'passkey']);
  form.answers.push(said({ attempt: ATTEMPT }));
  const told = (await form.submit('browser', 'google')) as {
    step: string;
    number: string;
  };
  const begun = form.bodies[0] as Record<string, string | number>;
  const back = (state = begun.state) =>
    fetch(
      `http://127.0.0.1:${begun.port}/signed-in?code=${BACK}&state=${state}`
    );
  const heard = () =>
    form.sent
      .filter(([name]) => name === 'native-login:answer')
      .map(([, answer]) => answer);
  return { ...form, back, begun, heard, told };
}

test('the browser gets the name of the attempt and no secret', async (t) => {
  const { asked, begun, inits, opened, told } = await inBrowser(t);
  assert.deepEqual(asked, [START]);
  assert.equal(inits[0]?.credentials, 'omit');
  assert.deepEqual(opened, [
    `https://tuturuuu.com/native-integrity/desktop-sign-in?attempt=${ATTEMPT}`,
  ]);
  const { challenge, channel, port, state, version, way, ...more } = begun;
  assert.deepEqual(more, { action: 'begin' });
  assert.equal(way, 'google');
  assert.equal(version, '0.1.7');
  assert.ok(channel);
  assert.match(String(challenge), /^[\w-]{43}$/);
  assert.match(String(state), /^[\w-]{43}$/);
  assert.ok(Number(port) >= 1024);
  // The same number as on the page of the website.
  const first = createHash('sha256').update(String(challenge)).digest();
  const digits = String(first.readUInt32BE(0) % 1e6).padStart(6, '0');
  assert.deepEqual(told, {
    ...WAITING,
    number: `${digits.slice(0, 3)} ${digits.slice(3)}`,
  });
});

test('the app shows who it is, and only their word brings them in', async (t) => {
  const {
    answers,
    asked,
    back,
    begun,
    bodies,
    did,
    heard,
    stores,
    submit,
    taken,
  } = await inBrowser(t);
  stores[0]?.signIn('person@example.org');
  answers.push(said({ success: true }), DONE());
  assert.equal((await back()).status, 200);
  await until(() => heard().length === 2);
  assert.deepEqual(heard(), [
    { step: 'busy' },
    { step: 'account', email: 'person@example.org' },
  ]);
  const { code, state, verifier, ...more } = bodies[1] as Record<
    string,
    string
  >;
  assert.deepEqual([code, state, more], [BACK, begun.state, {}]);
  assert.equal(
    createHash('sha256').update(String(verifier)).digest('base64url'),
    begun.challenge
  );
  assert.equal(taken.length, 0);
  assert.deepEqual(await submit('keep'), { step: 'complete' });
  assert.deepEqual(taken, stores);
  assert.deepEqual(asked, [START, EXCHANGE, LEVEL]);
  assert.deepEqual(did, ['closed']);
  await assert.rejects(back());
});

test('not them: it is signed out, and nothing of it stays', async (t) => {
  const { answers, asked, back, did, heard, press, stores, submit, taken } =
    await inBrowser(t);
  stores[0]?.signIn('other@example.org');
  answers.push(said({ success: true }), DONE(), said({}));
  await back();
  await until(() => heard().length === 2);
  press('change');
  await until(() => stores[0]?.cleared === 1);
  assert.equal(asked.at(-1), SIGN_OUT);
  assert.deepEqual(await submit('keep'), { step: 'refused' });
  assert.equal(taken.length, 0);
  assert.deepEqual(did, []);
});

test('with an authenticator, nobody is named before the code', async (t) => {
  const { answers, asked, back, heard, stores, submit } = await inBrowser(t);
  stores[0]?.signIn('person@example.org');
  answers.push(said({ success: true }), LEFT());
  await back();
  await until(() => heard().length === 2);
  assert.deepEqual(heard()[1], { step: 'factor' });
  assert.deepEqual(await submit('keep'), { step: 'refused' });
  answers.push(said({}, 400));
  assert.deepEqual(await submit('factor', '000000'), { step: 'refused' });
  answers.push(said({ status: 'complete' }), DONE());
  assert.deepEqual(await submit('factor', '123456'), {
    step: 'account',
    email: 'person@example.org',
  });
  assert.deepEqual(asked.slice(3), [CODE, CODE, LEVEL]);
});

test('a wrong call changes nothing, and the right one still counts', async (t) => {
  const { asked, back, heard } = await inBrowser(t);
  assert.equal((await back('x'.repeat(43))).status, 404);
  await tick();
  assert.deepEqual(asked, [START]);
  assert.deepEqual(heard(), []);
  assert.equal((await back()).status, 200);
  await until(() => heard().length === 2);
  // Nothing answers for the exchange here, so this try is over.
  assert.deepEqual(heard()[1], { step: 'ended' });
});

test('an answer that names nobody leaves nothing', async (t) => {
  const { answers, asked, back, heard, stores, taken } = await inBrowser(t);
  answers.push(said({ success: true }), DONE(), said({}));
  await back();
  await until(() => heard().length === 2 && stores[0]?.cleared === 1);
  assert.deepEqual(heard()[1], { step: 'ended' });
  assert.equal(asked.at(-1), SIGN_OUT);
  assert.equal(taken.length, 0);
});

test('the port closes with the try: cancel, lock, close, change, another way', async (t) => {
  for (const how of [
    'cancel',
    'lock',
    'window',
    'change',
    'password',
    'browser',
  ]) {
    const { answers, asked, back, press, setLocked, submit, window } =
      await inBrowser(t);
    if (how === 'window') window.emit('close');
    if (how === 'cancel' || how === 'change') press(how);
    if (how === 'lock') {
      setLocked(true);
      setLocked(false);
    }
    if (how === 'password') {
      answers.push(said({}, 401));
      await submit('primary', { identifier: 'person', password: 'made up' });
    }
    if (how === 'browser') {
      answers.push(said({ attempt: ATTEMPT }));
      await submit('browser', 'passkey');
    }
    await assert.rejects(back(), how);
    assert.ok(!asked.includes(EXCHANGE), how);
  }
});

test('cancelled during the exchange, the new session is signed out', async (t) => {
  const form = await inBrowser(t);
  const { answers, asked, back, inits, press, stores, taken } = form;
  stores[0]?.signIn('person@example.org');
  let arrive: (value: Response) => void = () => {};
  answers.push(
    new Promise<Response>((resolve) => (arrive = resolve)),
    said({})
  );
  await back();
  await until(() => asked.includes(EXCHANGE));
  press('cancel');
  // The answer may still come: only with it can the session be signed out.
  assert.equal(inits.at(-1)?.signal?.aborted, false);
  arrive(said({ success: true }));
  await until(() => stores[0]?.cleared === 1);
  assert.deepEqual(asked, [START, EXCHANGE, SIGN_OUT]);
  assert.equal(taken.length, 0);
});

test('without a good start no browser opens', async (t) => {
  const { answers, opened, submit } = await openForm(t, ['google']);
  for (const [answer, step] of [
    [said({}, 403), { step: 'unavailable' }],
    [said({}, 404), { step: 'unavailable' }],
    [said({ attempt: 'https://example.org' }), { step: 'unavailable' }],
    [said({ retryAfter: 90 }, 429), { step: 'wait', seconds: 90 }],
  ] as const) {
    answers.push(answer);
    assert.deepEqual(await submit('browser', 'google'), step);
  }
  assert.deepEqual(await submit('browser', 'google'), { step: 'offline' });
  assert.deepEqual(opened, []);
});

test('only an offered way, and only the steps of the form', async (t) => {
  const { asked, page, sent, submit } = await openForm(t, ['google']);
  for (const way of ['apple', 'constructor', null, {}])
    assert.deepEqual(await submit('browser', way), { step: 'refused' });
  for (const step of ['start', 'exchange', 'keep'])
    assert.deepEqual(await submit(step, {}), { step: 'refused' });
  assert.deepEqual(asked, []);
  page.emit('dom-ready');
  assert.deepEqual(
    sent.filter(([name]) => name === 'native-login:ways').at(-1),
    ['native-login:ways', ['google']]
  );
});

test('the browser can be opened again, at the same page', async (t) => {
  const { opened, press } = await inBrowser(t);
  press('reopen');
  assert.equal(opened.length, 2);
  assert.equal(opened[0], opened[1]);
  press('change');
  press('reopen');
  assert.equal(opened.length, 2);
  assert.ok(!opened.some((address) => address.includes(LOGIN)));
});
