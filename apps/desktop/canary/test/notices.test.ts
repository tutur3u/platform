import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Identity } from '../src/main/identity.ts';
import { KnownChoices } from '../src/main/notices/known.ts';
import { noticesTable } from '../src/main/notices/table.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import {
  CHOICES,
  type Choices,
  type NoticesState,
} from '../src/shared/notices/calls.ts';

const ADDRESS = 'https://tuturuuu.com/api/v1/notifications/account-preferences';
const page: Page = { project: null, isCurrent: () => true };

const soon = () => new Promise((resolve) => setImmediate(resolve));

type Asked = { url: string; init: RequestInit };

/** An account with these stored choices, and the app that asks it. */
function anAccount(t: test.TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'notices-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'notices.json');
  const asked: Asked[] = [];
  /** Whether each request may renew the sign-in. */
  const renews: boolean[] = [];
  const now = {
    person: 'anna' as string | null | undefined,
    rows: [] as unknown[],
    isOpen: true,
    isOffline: false,
    isHere: false,
    clock: 0,
    /** Runs while the account is being asked. */
    meanwhile: () => {},
    answer: null as Response | Promise<Response> | null,
  };
  const make = () =>
    noticesTable({
      webFor: (_person, _isCurrent, mayRenew = true) => ({
        async fetch(url, init = {}) {
          renews.push(mayRenew);
          asked.push({ url: String(url), init });
          now.meanwhile();
          return now.answer ?? Response.json({ preferences: now.rows });
        },
      }),
      person: async (): Promise<Identity | null | undefined> =>
        now.person
          ? { person: now.person, session: '1' }
          : (now.person as null | undefined),
      known: new KnownChoices(path),
      clock: () => now.clock,
      isOffline: () => now.isOffline,
      isHere: () => now.isHere,
    });
  let table = make();
  const call = async (name: string, value: unknown = {}) =>
    table.run(`notices.${name}`, value, () => now.isOpen, page);
  const state = async () => {
    const answer = await call('state');
    assert.ok(answer.ok);
    return answer.value as NoticesState;
  };
  const restart = () => {
    table = make();
  };
  return { asked, call, now, path, renews, restart, state, table: () => table };
}

const row = (event_type: string, channel: string, enabled: unknown) => ({
  ...{ id: 'x', user_id: 'secret', event_type, channel, enabled },
});

test('without a stored choice everything is on', async (t) => {
  const { asked, call, now, state } = anAccount(t);
  assert.deepEqual(await state(), { signedIn: true, known: null });
  assert.equal(asked.length, 0);
  now.rows = [
    row('security_alerts', 'email', false),
    row('security_alerts', 'push', false),
    row('push_notifications', 'push', 'no'),
    row('something_else', 'web', false),
    null,
  ];
  const answer = await call('load');
  const expected = Object.fromEntries(
    CHOICES.map((choice) => [choice, choice !== 'security_alerts/email'])
  );
  // Nothing but yes and no for each choice reaches the page.
  assert.deepEqual(answer, { ok: true, value: expected });
  assert.deepEqual((await state()).known, expected);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.url, ADDRESS);
  assert.equal(asked[0]?.init.method, 'GET');
  assert.equal(asked[0]?.init.redirect, 'error');
});

test('a choice goes to the account and stays known after a restart', async (t) => {
  const { asked, call, restart, state } = anAccount(t);
  await call('load');
  const choice = 'push_notifications/push';
  const answer = await call('set', { choice, on: false });
  assert.ok(answer.ok);
  assert.equal((answer.value as Choices)[choice], false);
  assert.equal(asked[1]?.url, ADDRESS);
  assert.equal(asked[1]?.init.method, 'PUT');
  assert.deepEqual(JSON.parse(String(asked[1]?.init.body)), {
    preferences: [
      {
        eventType: 'push_notifications',
        channel: 'push',
        enabled: false,
      },
    ],
  });
  restart();
  assert.equal((await state()).known?.[choice], false);
  assert.equal(asked.length, 2);
});

test('nothing but a choice of the list is sent, and only after a click', async (t) => {
  const { asked, call, table } = anAccount(t);
  await call('load');
  for (const given of [
    { choice: 'marketing_communications/email', on: true },
    { choice: 'security_alerts/web', on: true },
    { choice: '__proto__', on: true },
    { choice: 'security_alerts/email', on: 'no' },
    { choice: ['security_alerts/email'], on: false },
    {},
  ])
    assert.equal((await call('set', given)).ok, false);
  assert.equal(asked.length, 1);
  assert.deepEqual(table().afterClick, ['notices.set']);
});

test('only Settings may ask, and no page of an app', (t) => {
  const { table } = anAccount(t);
  for (const name of table().names) {
    assert.equal(mayAsk('settings', 'settings', name, {}), true, name);
    assert.equal(mayAsk('apps', 'notes', name, {}), false, name);
  }
});

test('the choices of one person never reach another', async (t) => {
  const { asked, call, now, path, state } = anAccount(t);
  await call('load');
  assert.doesNotMatch(readFileSync(path, 'utf8'), /anna|secret/);
  // Somebody else signs in while the account is being asked.
  now.meanwhile = () => {
    now.person = 'ben';
  };
  assert.equal((await call('load')).ok, false);
  now.meanwhile = () => {};
  assert.deepEqual(await state(), { signedIn: true, known: null });
  assert.equal(existsSync(path), false);
  // They have seen nothing yet, so there is nothing to change.
  const count = asked.length;
  const given = { choice: 'security_alerts/email', on: false };
  assert.equal((await call('set', given)).ok, false);
  assert.equal(asked.length, count);

  await call('load');
  now.person = null;
  assert.deepEqual(await state(), { signedIn: false, known: null });
  assert.equal((await call('load')).ok, false);
  // A sign-in that can't be read is still somebody's, but nobody knows whose.
  now.person = undefined;
  assert.deepEqual(await state(), { signedIn: true, known: null });
  assert.equal((await call('load')).ok, false);
});

test('a failed answer changes nothing that is known', async (t) => {
  const { call, now, state } = anAccount(t);
  await call('load');
  const { known } = await state();
  const wrong = () => [
    new Response('{}', { status: 401 }),
    new Response('<html>', { status: 200 }),
    Response.json({ preferences: 'all' }),
    Response.json(null),
    new Response('x'.repeat(300 * 1_024)),
  ];
  for (const answer of wrong()) {
    now.answer = answer;
    await assert.rejects(call('load'));
  }
  now.answer = new Response('', { status: 500 });
  const given = { choice: 'security_alerts/email', on: false };
  await assert.rejects(call('set', given));
  assert.deepEqual((await state()).known, known);
});

test('a locked app and a script gone wild ask the account nothing', async (t) => {
  const { asked, call, now } = anAccount(t);
  now.isOpen = false;
  assert.equal((await call('load')).ok, false);
  assert.equal(asked.length, 0);
  now.isOpen = true;
  now.clock = 100_000;
  for (let count = 0; count < 30; count += 1) await call('load');
  assert.equal(asked.length, 30);
  await assert.rejects(call('load'));
  now.clock += 60_000;
  assert.ok((await call('load')).ok);
  assert.equal(asked.length, 31);
});

test('offline nothing leaves this Mac, also not what had to wait', async (t) => {
  const { asked, call, now, state } = anAccount(t);
  await call('load');
  const { known } = await state();
  const given = { choice: 'security_alerts/email', on: false };
  now.isOffline = true;
  assert.equal((await call('load')).ok, false);
  assert.equal((await call('set', given)).ok, false);
  assert.equal(asked.length, 1);
  assert.deepEqual(await state(), { signedIn: true, known });

  now.isOffline = false;
  const waits = [call('load'), call('set', given)];
  now.meanwhile = () => {
    now.isOffline = true;
  };
  assert.deepEqual(
    (await Promise.all(waits)).map(({ ok }) => ok),
    [true, false]
  );
  assert.equal(asked.length, 2);
  now.meanwhile = () => {};
  now.isOffline = false;
  assert.ok((await call('set', given)).ok);
  assert.equal(asked.length, 3);
});

test('an account that falls silent holds up nobody', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { asked, call, now } = anAccount(t);
  await call('load');
  // The first one never answers, the other begins and never ends.
  for (const silent of [
    new Promise<Response>(() => {}),
    new Response(
      new ReadableStream({
        start: (body) => body.enqueue(new TextEncoder().encode('{"pre')),
      })
    ),
  ]) {
    const count = asked.length;
    now.answer = silent;
    let isOver = false;
    const failed = assert.rejects(call('load')).then(() => {
      isOver = true;
    });
    const next = call('load');
    await soon();
    t.mock.timers.tick(9_999);
    await soon();
    assert.equal(isOver, false);
    assert.equal(asked.length, count + 1);
    now.answer = null;
    t.mock.timers.tick(1);
    await failed;
    assert.ok((await next).ok);
    assert.equal(asked[count]?.init.signal?.aborted, true);
  }
});

test('an answer from before the page opened stays out of the file', async (t) => {
  const { call, now, path, renews, state } = anAccount(t);
  assert.ok((await call('load', { ahead: true })).ok);
  const { known } = await state();
  assert.ok(known);
  assert.equal(existsSync(path), false);
  now.person = null;
  assert.deepEqual(await state(), { signedIn: false, known: null });
  now.person = 'anna';
  assert.equal((await state()).known, null);
  // Once the page is open, it is kept as always.
  assert.ok((await call('load')).ok);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).answer, known);
  assert.deepEqual(renews, [false, true]);
});

test('with this Mac chosen, only a page that is open asks the account', async (t) => {
  const { asked, call, now } = anAccount(t);
  const ahead = () => call('load', { ahead: true });
  now.isHere = true;
  assert.deepEqual(await ahead(), { ok: false, why: 'not-allowed' });
  assert.equal(asked.length, 0);
  assert.ok((await call('load', {})).ok);
  assert.equal(asked.length, 1);
});

test('this Mac chosen while an early question waits: it is not asked', async (t) => {
  const { asked, call, now } = anAccount(t);
  // The one before it is under way when the person chooses this Mac.
  now.meanwhile = () => {
    now.isHere = true;
  };
  const first = call('load', {});
  const second = call('load', { ahead: true });
  assert.ok((await first).ok);
  assert.deepEqual(await second, { ok: false, why: 'not-allowed' });
  assert.equal(asked.length, 1);
});
