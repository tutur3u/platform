import assert from 'node:assert/strict';
import test from 'node:test';
import type { CookieLike, Identity } from '../src/main/identity.ts';
import { cssColour } from '../src/main/page-colour.ts';
import { watchSignIn } from '../src/main/sign-in-watch.ts';

const NAME = 'sb-example-auth-token';
const cookieFor = (person: string, session: string): CookieLike => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `x.${part({ sub: person, session_id: session, aal: 'aal1' })}.x`;
  return {
    name: NAME,
    value: `base64-${part({ access_token: token })}`,
    domain: '.tuturuuu.com',
  };
};

async function setUp(first: CookieLike[]) {
  const jar = { cookies: first };
  const log: string[] = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  let nextTimer = 0;
  const show = (identity: Identity | null | undefined) =>
    identity ? identity.person : String(identity);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const watch = watchSignIn({
    read: async () => jar.cookies,
    onChanging: () => log.push('changing'),
    onSettled: (next, previous) =>
      log.push(`${show(previous)} -> ${show(next)}`),
    setTimer: (run, ms) => {
      nextTimer += 1;
      timers.set(nextTimer, { run, ms });
      return nextTimer;
    },
    clearTimer: (timer) => timers.delete(timer as number),
  });
  await tick();
  /** Runs the one timer that is due; more than one would be a mistake. */
  const wait = async () => {
    const [entry, ...more] = [...timers];
    assert.ok(entry);
    assert.equal(more.length, 0);
    timers.delete(entry[0]);
    entry[1].run();
    await tick();
    return entry[1].ms;
  };
  return { jar, log, timers, watch, wait };
}

test('another account is reported once, after its cookie events end', async () => {
  const { jar, log, watch, wait } = await setUp([cookieFor('anna', '1')]);
  watch.changed({ name: NAME, domain: '.tuturuuu.com' });
  jar.cookies = [cookieFor('ben', '2')];
  watch.changed({ name: `${NAME}.0`, domain: '.tuturuuu.com' });
  await wait();
  assert.deepEqual(log, [
    'undefined -> anna',
    'changing',
    'changing',
    'anna -> ben',
  ]);
});

test('a missing cookie means signed out only when it stays missing', async () => {
  const { jar, log, timers, watch, wait } = await setUp([
    cookieFor('anna', '1'),
  ]);
  jar.cookies = [];
  watch.changed({ name: NAME, domain: '.tuturuuu.com' });
  await wait();
  assert.deepEqual(log, ['undefined -> anna', 'changing']);
  assert.equal(await wait(), 500);
  assert.equal(log.at(-1), 'anna -> null');

  jar.cookies = [cookieFor('ben', '2')];
  watch.changed({ name: NAME, domain: '.tuturuuu.com' });
  await wait();
  assert.equal(log.at(-1), 'undefined -> ben');
  assert.equal(timers.size, 0);
});

test('an unreadable cookie is never taken for the same person', async () => {
  const { jar, log, watch, wait } = await setUp([cookieFor('anna', '1')]);
  jar.cookies = [{ name: NAME, value: 'nonsense', domain: '.tuturuuu.com' }];
  watch.changed({ name: NAME, domain: '.tuturuuu.com' });
  await wait();
  assert.equal(log.at(-1), 'anna -> undefined');
});

test('other cookies change nothing', async () => {
  const { log, timers, watch } = await setUp([cookieFor('anna', '1')]);
  watch.changed({ name: 'theme', domain: '.tuturuuu.com' });
  watch.changed({ name: NAME, domain: 'evil.example' });
  assert.deepEqual(log, ['undefined -> anna']);
  assert.equal(timers.size, 0);
});

test('a page can set the window colour and nothing else', () => {
  assert.equal(cssColour([29, 26, 34]), '#1d1a22');
  assert.equal(cssColour([255, 255, 255]), '#ffffff');
  for (const bad of [
    null,
    'red',
    [1, 2],
    [1, 2, 256],
    [1, 2, -1],
    [1, 2, '3'],
    [1.5, 2, 3],
    { length: 3 },
  ])
    assert.equal(cssColour(bad), null);
});
