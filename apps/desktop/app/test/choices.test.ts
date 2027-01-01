import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { OwnChoices } from '../src/main/choices/own.ts';
import { readKnown } from '../src/main/choices/stored.ts';
import { choicesTable } from '../src/main/choices/table.ts';
import type { Identity } from '../src/main/identity.ts';
import { KnownAnswer } from '../src/main/known-answer.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  APP_CHOICES,
  type AppChoice,
  type ChoicesLoaded,
  type ChoicesState,
  USUAL_LOCAL,
} from '../src/shared/choices/calls.ts';

const ADDRESS = 'https://tuturuuu.com/api/v1/users/me/configs/';
const page: Page = { project: null, isCurrent: () => true };

const soon = () => new Promise((resolve) => setImmediate(resolve));

/** Those of Contacts have a test of their own. */
type Tried = Exclude<AppChoice, `contacts.${string}`>;
/** What the account calls each choice, and what it holds for each value. */
const ACCOUNT: Record<Tried, [string, Record<string, string>]> = {
  'tasks.sendKey': [
    'TASK_SUBMIT_SHORTCUT',
    { enter: 'enter', 'cmd-enter': 'cmd_enter' },
  ],
  'tasks.drafts': ['TASK_DRAFT_MODE_ENABLED', { yes: 'true', no: 'false' }],
  'tasks.reviewDates': [
    'TASKS_SHOW_REVIEW_DUE_DATES',
    { yes: 'true', no: 'false' },
  ],
  'tasks.sounds': ['TASK_SOUND_EFFECTS_ENABLED', { yes: 'true', no: 'false' }],
  'tasks.volume': [
    'TASK_SOUND_EFFECTS_VOLUME',
    { soft: '15', balanced: '35', lively: '60', bold: '85' },
  ],
  'calendar.lunar': ['SHOW_LUNAR_CALENDAR', { yes: 'true', no: 'false' }],
};
const CHOICES = Object.keys(ACCOUNT) as Tried[];
const TASKS = CHOICES.filter((choice) => choice.startsWith('tasks.'));
const USUAL = {
  'tasks.sendKey': 'enter',
  'tasks.drafts': 'no',
  'tasks.reviewDates': 'no',
  'tasks.sounds': 'yes',
  'tasks.volume': 'balanced',
};

type Asked = { name: string; init: RequestInit };

/** An account that holds these texts, and the app that asks it. */
function anAccount(t: test.TestContext, language: 'en' | 'vi' = 'en') {
  const folder = mkdtempSync(join(tmpdir(), 'choices-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'app-choices.json');
  const asked: Asked[] = [];
  /** Whether each request may renew the sign-in. */
  const renews: boolean[] = [];
  const now = {
    person: 'anna' as string | null | undefined,
    stored: {} as Record<string, unknown>,
    isOpen: true,
    isOffline: false,
    isHere: false,
    clock: 0,
    /** The sign-in is read once after the other, and not all at the same time. */
    isSlow: false,
    /** Runs while the account is being asked. */
    meanwhile: () => {},
    /** Another answer than the usual one. */
    answer: (_name: string): Response | Promise<Response> | null => null,
  };
  let lastRead: Promise<unknown> = Promise.resolve();
  const make = () =>
    choicesTable({
      webFor: (_person, _isCurrent, mayRenew = true) => ({
        async fetch(url, init = {}) {
          renews.push(mayRenew);
          assert.ok(String(url).startsWith(ADDRESS));
          const name = String(url).slice(ADDRESS.length);
          asked.push({ name, init });
          now.meanwhile();
          const answer = now.answer(name);
          if (answer) return answer;
          if (init.method !== 'PUT')
            return Response.json({ value: now.stored[name] ?? null });
          now.stored[name] = JSON.parse(String(init.body)).value;
          return Response.json({ message: 'success' });
        },
      }),
      person: async (): Promise<Identity | null | undefined> => {
        if (now.isSlow) await (lastRead = lastRead.then(soon));
        const { person } = now;
        return person ? { person, session: '1' } : (person as null | undefined);
      },
      known: new KnownAnswer(path, readKnown),
      own: new OwnChoices(join(folder, 'app-preferences.json')),
      changed() {},
      clock: () => now.clock,
      isOffline: () => now.isOffline,
      isHere: () => now.isHere,
      language,
    });
  let table = make();
  const call = async (name: string, value: unknown = {}) =>
    table.run(`choices.${name}`, value, () => now.isOpen, page);
  const load = async (app = 'tasks') => {
    const answer = await call('load', { app });
    assert.ok(answer.ok);
    return answer.value as ChoicesLoaded;
  };
  const state = async () => {
    const answer = await call('state');
    assert.ok(answer.ok);
    const { here, ...account } = answer.value as ChoicesState;
    // What an account says never becomes a choice of this Mac.
    assert.deepEqual(here, USUAL_LOCAL);
    return account;
  };
  const restart = () => {
    table = make();
  };
  return {
    ...{ asked, call, load, now, path, renews, restart, state },
    table: () => table,
  };
}

test('Calendar reads just its three display preferences without going online', async (t) => {
  const { asked, table } = anAccount(t);
  const display = (given: object, active = true) =>
    table().run('calendar.display', given, () => active, page);
  assert.deepEqual(await display({}), {
    ok: true,
    value: { first: 'monday', hours: '24', view: 'week' },
  });
  assert.equal((await display({ app: 'tasks' })).ok, false);
  assert.equal((await display({}, false)).ok, false);
  assert.equal(asked.length, 0);
});

for (const language of ['en', 'vi'] as const)
  for (const missing of [null, ''])
    test(`without a stored value (${JSON.stringify(missing)}) each choice has the usual one, ${language}`, async (t) => {
      const { asked, load, now, state } = anAccount(t, language);
      assert.deepEqual(await state(), { signedIn: true, known: null });
      assert.equal(asked.length, 0);
      now.answer = () => Response.json({ value: missing });
      assert.deepEqual(await load('tasks'), { known: USUAL, failed: [] });
      const lunar = language === 'vi' ? 'yes' : 'no';
      const known = { ...USUAL, 'calendar.lunar': lunar };
      assert.deepEqual(await load('calendar'), { known, failed: [] });
      assert.deepEqual(await state(), { signedIn: true, known });
      // Only read, each at its own address, and nothing is written.
      assert.deepEqual(
        asked.map(({ name }) => name),
        CHOICES.map((choice) => ACCOUNT[choice][0])
      );
      for (const { init } of asked) {
        assert.equal(init.method, 'GET');
        assert.equal(init.redirect, 'error');
        assert.equal(init.body, undefined);
      }
    });

test('every value goes out as its text, and comes back as the same value', async (t) => {
  const { asked, call, load, restart, state } = anAccount(t);
  await load('tasks');
  await load('calendar');
  for (const choice of CHOICES) {
    const [name, stored] = ACCOUNT[choice];
    assert.deepEqual([...APP_CHOICES[choice]], Object.keys(stored));
    for (const [value, text] of Object.entries(stored)) {
      const answer = await call('set', { choice, value });
      assert.ok(answer.ok);
      const last = asked.at(-1);
      assert.equal(last?.name, name);
      assert.equal(last?.init.method, 'PUT');
      assert.equal(last?.init.redirect, 'error');
      assert.deepEqual(JSON.parse(String(last?.init.body)), { value: text });
      restart();
      assert.equal((await state()).known?.[choice], value);
      const { known } = await load(choice.split('.')[0]);
      assert.equal(known[choice], value);
    }
  }
});

test('nothing but a choice and a value of the lists is sent', async (t) => {
  const { asked, call, load } = anAccount(t);
  await load();
  const count = asked.length;
  for (const given of [
    { choice: 'TASK_SUBMIT_SHORTCUT', value: 'enter' },
    { choice: 'tasks.assignToMe', value: 'yes' },
    { choice: '__proto__', value: 'yes' },
    { choice: 'toString', value: 'yes' },
    { choice: ['tasks.sounds'], value: 'no' },
    { choice: 'tasks.sounds', value: 'false' },
    { choice: 'tasks.sounds', value: false },
    { choice: 'tasks.sounds', value: null },
    { choice: 'tasks.sounds', value: '' },
    { choice: 'tasks.sounds', value: ['no'] },
    { choice: 'tasks.sounds' },
    { choice: 'tasks.volume', value: '35' },
    { choice: 'tasks.sendKey', value: 'cmd_enter' },
    {},
    null,
  ])
    assert.deepEqual(
      await call('set', given),
      { ok: false, why: 'not-allowed' },
      JSON.stringify(given)
    );
  for (const given of [
    { app: 'mail' },
    { app: '__proto__' },
    { app: ['tasks'] },
    {},
    null,
  ])
    assert.equal((await call('load', given)).ok, false);
  assert.equal(asked.length, count);
});

test('without a click nothing changes', async (t) => {
  const { asked, load, table } = anAccount(t);
  await load();
  const count = asked.length;
  const calls = createOwnCalls([table()], () => true);
  const given = { choice: 'tasks.sounds', value: 'no' };
  const ask = (wasClicked: boolean) =>
    calls('choices.set', given, { wasClicked: () => wasClicked, page });
  assert.equal((await ask(false)).ok, false);
  assert.equal(asked.length, count);
  assert.ok((await ask(true)).ok);
  assert.equal(asked.length, count + 1);
});

test('a stored value that is not on the list is not known, and stays', async (t) => {
  const { asked, call, load, now, path, state } = anAccount(t);
  now.stored = {
    TASK_SUBMIT_SHORTCUT: 'secret-shift',
    TASK_SOUND_EFFECTS_VOLUME: '42',
    TASK_SOUND_EFFECTS_ENABLED: 'yes',
    TASK_DRAFT_MODE_ENABLED: 'true',
  };
  const before = { ...now.stored };
  const known = { 'tasks.drafts': 'yes', 'tasks.reviewDates': 'no' };
  const answer = await load();
  assert.deepEqual(answer, { known, failed: [] });
  assert.deepEqual((await state()).known, known);
  // No text of the account reaches the page or the file.
  assert.doesNotMatch(JSON.stringify(answer), /secret|42/);
  assert.doesNotMatch(readFileSync(path, 'utf8'), /secret|42/);

  // Another choice leaves them alone. Only a new value takes their place.
  await call('set', { choice: 'tasks.drafts', value: 'no' });
  assert.deepEqual(
    { ...now.stored },
    { ...before, TASK_DRAFT_MODE_ENABLED: 'false' }
  );
  await call('set', { choice: 'tasks.volume', value: 'soft' });
  assert.equal(now.stored.TASK_SOUND_EFFECTS_VOLUME, '15');
  assert.equal(now.stored.TASK_SUBMIT_SHORTCUT, 'secret-shift');
  assert.equal((await state()).known?.['tasks.volume'], 'soft');
  assert.equal(asked.length, TASKS.length + 2);
});

test('a value that was known goes when the account holds one off the list', async (t) => {
  const { load, now } = anAccount(t);
  assert.equal((await load()).known['tasks.volume'], 'balanced');
  now.stored.TASK_SOUND_EFFECTS_VOLUME = '42';
  assert.equal('tasks.volume' in (await load()).known, false);
});

test('one read that fails is named, and the others stay', async (t) => {
  const { load, now, state } = anAccount(t);
  await load('calendar');
  const wrong: (() => Response)[] = [
    () => new Response('{"message":"secret"}', { status: 500 }),
    () => new Response('<html>secret'),
    () => Response.json(null),
    () => Response.json({}),
    () => Response.json({ value: 35 }),
    () => Response.json({ value: { secret: true } }),
    () => new Response('x'.repeat(300 * 1_024)),
  ];
  for (const answer of wrong) {
    now.answer = () => null;
    await load();
    now.answer = (name) =>
      name === 'TASK_SOUND_EFFECTS_VOLUME' ? answer() : null;
    const { 'tasks.volume': _volume, ...others } = USUAL;
    const loaded = await load();
    assert.deepEqual(loaded, {
      known: { ...others, 'calendar.lunar': 'no' },
      failed: ['tasks.volume'],
    });
    assert.deepEqual((await state()).known, loaded.known);
  }
});

test('when every read fails, what was known stays', async (t) => {
  const { call, load, now, state } = anAccount(t);
  await load();
  now.answer = () => new Response('secret', { status: 500 });
  await assert.rejects(call('load', { app: 'tasks' }));
  const given = { choice: 'tasks.sounds', value: 'no' };
  await assert.rejects(call('set', given));
  assert.deepEqual(await state(), { signedIn: true, known: USUAL });
});

test('no error of the account reaches the page', async (t) => {
  const { load, now, table } = anAccount(t);
  t.mock.method(console, 'warn', () => {});
  await load();
  const calls = createOwnCalls([table()], () => true);
  now.answer = () => {
    throw new Error('secret');
  };
  for (const [name, given] of [
    ['choices.load', { app: 'tasks' }],
    ['choices.set', { choice: 'tasks.sounds', value: 'no' }],
  ] as const)
    assert.deepEqual(
      await calls(name, given, { wasClicked: () => true, page }),
      {
        ok: false,
        why: 'failed',
      }
    );
});

test('the choices of one person never reach another', async (t) => {
  const { asked, call, load, now, path, state } = anAccount(t);
  await load();
  assert.doesNotMatch(readFileSync(path, 'utf8'), /anna/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // Somebody else signs in between two of the reads: the rest is not sent.
  const count = asked.length;
  now.isSlow = true;
  now.meanwhile = () => {
    now.person = 'ben';
  };
  assert.equal((await call('load', { app: 'tasks' })).ok, false);
  assert.equal(asked.length, count + 1);
  now.meanwhile = () => {};
  assert.deepEqual(await state(), { signedIn: true, known: null });
  assert.equal(existsSync(path), false);
  // They have seen nothing yet, so there is nothing to change.
  const given = { choice: 'tasks.sounds', value: 'no' };
  assert.equal((await call('set', given)).ok, false);
  assert.equal(asked.length, count + 1);

  await load();
  assert.ok(existsSync(path));
  now.person = null;
  assert.deepEqual(await state(), { signedIn: false, known: null });
  assert.equal(existsSync(path), false);
  assert.equal((await call('load', { app: 'tasks' })).ok, false);
  // A sign-in that can't be read is still somebody's, but nobody knows whose.
  now.person = undefined;
  assert.deepEqual(await state(), { signedIn: true, known: null });
  assert.equal((await call('load', { app: 'tasks' })).ok, false);
});

test('somebody else during the last read gets nothing of it', async (t) => {
  const { asked, call, now, path } = anAccount(t);
  now.meanwhile = () => {
    if (asked.length === TASKS.length) now.person = 'ben';
  };
  assert.equal((await call('load', { app: 'tasks' })).ok, false);
  assert.equal(asked.length, TASKS.length);
  assert.equal(existsSync(path), false);
});

test('"Offline" between two of the reads stops the rest', async (t) => {
  const { asked, call, load, now, state } = anAccount(t);
  await load();
  const count = asked.length;
  now.isSlow = true;
  now.meanwhile = () => {
    now.isOffline = true;
  };
  const { failed, known } = await load();
  assert.equal(asked.length, count + 1);
  assert.deepEqual(failed, TASKS.slice(1));
  assert.deepEqual(known, { 'tasks.sendKey': 'enter' });

  // And from the start nothing leaves this Mac.
  const given = { choice: 'tasks.sounds', value: 'no' };
  assert.equal((await call('load', { app: 'tasks' })).ok, false);
  assert.equal((await call('set', given)).ok, false);
  assert.equal(asked.length, count + 1);
  assert.deepEqual((await state()).known, known);

  // Also not what had to wait.
  now.isOffline = false;
  const waits = [call('set', given), call('set', given)];
  assert.deepEqual(
    (await Promise.all(waits)).map(({ ok }) => ok),
    [true, false]
  );
  assert.equal(asked.length, count + 2);
});

test('the last of two quick choices wins', async (t) => {
  const { call, load, now, state } = anAccount(t);
  await load();
  let first = () => {};
  now.answer = () => {
    now.answer = () => null;
    return new Promise((resolve) => {
      first = () => resolve(Response.json({ message: 'success' }));
    });
  };
  const choice = 'tasks.volume';
  const both = [
    call('set', { choice, value: 'bold' }),
    call('set', { choice, value: 'soft' }),
  ];
  await soon();
  // The other one waits for the answer.
  assert.equal(now.stored.TASK_SOUND_EFFECTS_VOLUME, undefined);
  first();
  await Promise.all(both);
  assert.equal(now.stored.TASK_SOUND_EFFECTS_VOLUME, '15');
  assert.equal((await state()).known?.[choice], 'soft');
});

test('a locked app and a script gone wild ask the account nothing', async (t) => {
  const { asked, call, load, now } = anAccount(t);
  now.isOpen = false;
  assert.equal((await call('load', { app: 'calendar' })).ok, false);
  assert.equal(asked.length, 0);
  now.isOpen = true;
  now.clock = 100_000;
  for (let count = 0; count < 30; count += 1) await load('calendar');
  assert.equal(asked.length, 30);
  await assert.rejects(call('load', { app: 'calendar' }));
  now.clock += 60_000;
  await load('calendar');
  assert.equal(asked.length, 31);
});

test('a damaged file, or a value in it that nobody knows, is not shown', async (t) => {
  const { load, path, restart, state } = anAccount(t);
  await load();
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  const answer = {
    'tasks.volume': 'secret',
    'tasks.sounds': 'no',
    other: 'yes',
  };
  writeFileSync(path, JSON.stringify({ ...saved, answer }));
  restart();
  assert.deepEqual((await state()).known, { 'tasks.sounds': 'no' });
  writeFileSync(path, '{"owner":');
  restart();
  assert.deepEqual(await state(), { signedIn: true, known: null });
});

test('an answer from before the page opened stays out of the file', async (t) => {
  const { call, load, now, path, restart, state } = anAccount(t);
  now.stored = { TASK_SOUND_EFFECTS_ENABLED: 'false' };
  const ahead = (app: string) => call('load', { app, ahead: true });
  const saved = () => JSON.parse(readFileSync(path, 'utf8')).answer;
  assert.ok((await ahead('tasks')).ok);
  assert.ok((await ahead('calendar')).ok);
  const tasks = { ...USUAL, 'tasks.sounds': 'no' };
  const all = { ...tasks, 'calendar.lunar': 'no' };
  assert.deepEqual((await state()).known, all);
  assert.equal(existsSync(path), false);
  // Tasks is opened, and only that is kept. Calendar is still there to be shown.
  assert.deepEqual((await load('tasks')).known, all);
  // It also says which of them the account never chose.
  const unset = TASKS.filter((choice) => choice !== 'tasks.sounds');
  assert.deepEqual(saved(), { ...tasks, unset });
  assert.ok((await ahead('calendar')).ok);
  const louder = { choice: 'tasks.volume', value: 'bold' };
  assert.ok((await call('set', louder)).ok);
  assert.deepEqual(saved(), {
    ...{ ...tasks, 'tasks.volume': 'bold' },
    unset: unset.filter((choice) => choice !== 'tasks.volume'),
  });
  assert.equal((await state()).known?.['calendar.lunar'], 'no');
  restart();
  assert.equal((await state()).known?.['calendar.lunar'], undefined);
});

for (const next of [null, 'ben'])
  test(`an answer from before the page opened is gone for ${next ?? 'nobody'}`, async (t) => {
    const { call, now, path, state } = anAccount(t);
    assert.ok((await call('load', { app: 'tasks', ahead: true })).ok);
    now.person = next;
    assert.equal((await state()).known, null);
    now.person = 'anna';
    assert.equal((await state()).known, null);
    assert.equal(existsSync(path), false);
  });

test('only a page that is open may renew the sign-in', async (t) => {
  const { call, load, renews } = anAccount(t);
  await call('load', { app: 'calendar', ahead: true });
  await load('calendar');
  await call('set', { choice: 'calendar.lunar', value: 'yes' });
  assert.deepEqual(renews, [false, true, true]);
});

test('with this Mac chosen, only a page that is open asks the account', async (t) => {
  const { asked, call, now } = anAccount(t);
  const ahead = () => call('load', { app: 'calendar', ahead: true });
  now.isHere = true;
  assert.deepEqual(await ahead(), { ok: false, why: 'not-allowed' });
  assert.equal(asked.length, 0);
  assert.ok((await call('load', { app: 'calendar' })).ok);
  assert.equal(asked.length, 1);
});

test('this Mac chosen while an early question waits: it is not asked', async (t) => {
  const { asked, call, now } = anAccount(t);
  // The one before it is under way when the person chooses this Mac.
  now.meanwhile = () => {
    now.isHere = true;
  };
  const first = call('load', { app: 'calendar' });
  const second = call('load', { app: 'calendar', ahead: true });
  assert.ok((await first).ok);
  assert.deepEqual(await second, { ok: false, why: 'not-allowed' });
  assert.equal(asked.length, 1);
});
