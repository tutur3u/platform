import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Identity } from '../src/main/identity.ts';
import { KnownAnswer } from '../src/main/known-answer.ts';
import { Libraries } from '../src/main/libraries/libraries.ts';
import {
  cleanName,
  libraryAddress,
  readLibraries,
} from '../src/main/libraries/list.ts';

const TEAM = '11111111-1111-4111-8111-111111111111';
const CLUB = '22222222-2222-4222-8222-222222222222';
const OWN = '33333333-3333-4333-8333-333333333333';
const INTERNAL = '00000000-0000-0000-0000-000000000000';

const row = (id: string, name: unknown, more: object = {}) => ({
  ...{ id, name, personal: false, access_type: 'member' },
  ...more,
});
const ROWS = [
  row(TEAM, 'Garden Team'),
  row(OWN, 'Anna', { personal: true }),
  row(CLUB, 'Book Club'),
];

/** Lets everything run that waits for no timer. */
const soon = async () => {
  for (let turn = 0; turn < 5; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** An account with these libraries, and the app that asks it. */
function anAccount(t: test.TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'libraries-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'libraries.json');
  const asked: { url: string; init: RequestInit }[] = [];
  const now = {
    person: 'anna' as string | null | undefined,
    rows: ROWS as unknown,
    isOffline: false,
    clock: 0,
    /** Runs while the account is being asked. */
    meanwhile: () => {},
    answer: null as Response | null,
  };
  const who = (): Identity | null | undefined =>
    now.person
      ? { person: now.person, session: '1' }
      : (now.person as null | undefined);
  const make = () =>
    new Libraries({
      webFor: () => ({
        async fetch(url, init = {}) {
          asked.push({ url: String(url), init });
          now.meanwhile();
          return now.answer ?? Response.json(now.rows);
        },
      }),
      person: async () => who(),
      known: new KnownAnswer(path, readLibraries),
      clock: () => now.clock,
      isOffline: () => now.isOffline,
    });
  /** The app starts and finds out who is signed in. */
  const start = () => {
    const libraries = make();
    libraries.signInSettled(who());
    return libraries;
  };
  const names = (libraries: Libraries) => libraries.all.map(({ name }) => name);
  return { asked, make, names, now, path, start, who };
}

test('the names come from the account once, and are there at the next start', async (t) => {
  const { asked, names, path, start } = anAccount(t);
  const first = start();
  assert.deepEqual(names(first), []);
  assert.equal(asked.length, 0);
  first.shown();
  first.shown();
  await soon();
  first.shown();
  await soon();
  assert.deepEqual(names(first), ['Anna', 'Garden Team', 'Book Club']);
  assert.equal(asked.length, 1);
  assert.equal(
    asked[0]?.url,
    'https://tuturuuu.com/api/v1/workspaces?limit=50'
  );
  assert.equal(asked[0]?.init.method, 'GET');
  assert.equal(asked[0]?.init.redirect, 'error');
  // The file says nothing about whose names these are.
  assert.doesNotMatch(readFileSync(path, 'utf8'), /"anna"/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(names(start()), ['Anna', 'Garden Team', 'Book Club']);
});

test('the menu asks again only when the names are old', async (t) => {
  const { asked, names, now, start } = anAccount(t);
  const libraries = start();
  libraries.opened();
  await soon();
  now.clock = 5 * 60_000;
  libraries.opened();
  await soon();
  assert.equal(asked.length, 1);
  now.clock += 1;
  now.rows = [row(CLUB, 'Reading Club')];
  libraries.opened();
  await soon();
  assert.equal(asked.length, 2);
  assert.deepEqual(names(libraries), ['Reading Club']);
});

test('an answer for another person is dropped', async (t) => {
  const { asked, names, now, path, start, who } = anAccount(t);
  const libraries = start();
  now.meanwhile = () => {
    now.person = 'ben';
  };
  libraries.shown();
  await soon();
  assert.deepEqual(names(libraries), []);
  assert.equal(existsSync(path), false);

  // The app hears of the new person while the answer is on its way.
  now.person = 'anna';
  now.meanwhile = () => {
    now.person = 'ben';
    now.meanwhile = () => {};
    now.rows = [row(CLUB, 'Chess')];
    libraries.signInSettled(who());
    libraries.shown();
  };
  let told = 0;
  const stop = libraries.onChange(() => {
    told += 1;
    libraries.shown();
  });
  libraries.opened();
  await soon();
  // The one for the first person, which counted for nobody, and a new one.
  assert.equal(asked.length, 3);
  assert.deepEqual(names(libraries), ['Chess']);
  assert.ok(told > 0);
  stop();
});

test('offline no request is made, and the names stay', async (t) => {
  const { asked, make, names, now, start, who } = anAccount(t);
  start().shown();
  await soon();
  now.isOffline = true;
  now.clock = 10 * 60_000;
  const libraries = start();
  libraries.shown();
  libraries.opened();
  await soon();
  assert.equal(asked.length, 1);
  assert.deepEqual(names(libraries), ['Anna', 'Garden Team', 'Book Club']);

  // It is switched on in the moment before the request.
  now.isOffline = false;
  const later = make();
  later.signInSettled(who());
  later.opened();
  now.isOffline = true;
  await soon();
  assert.equal(asked.length, 1);
  now.isOffline = false;
  later.shown();
  await soon();
  assert.equal(asked.length, 2);
});

test('a failed answer changes nothing, and the menu tries again', async (t) => {
  const { asked, names, now, start } = anAccount(t);
  const libraries = start();
  libraries.shown();
  await soon();
  const known = names(libraries);
  for (const answer of [
    new Response('[]', { status: 401 }),
    new Response('<html>'),
    // An empty list means that the server could not look.
    Response.json([]),
    Response.json({ error: 'x' }),
    Response.json(null),
    new Response('x'.repeat(300 * 1_024)),
    Response.error(),
  ]) {
    now.clock += 6 * 60_000;
    now.answer = answer;
    const count = asked.length;
    libraries.opened();
    await soon();
    assert.equal(asked.length, count + 1);
    assert.deepEqual(names(libraries), known);
  }
  now.answer = null;
  now.rows = [row(CLUB, 'Chess')];
  libraries.opened();
  await soon();
  assert.deepEqual(names(libraries), ['Chess']);
});

test('the names go with the person who signs out', async (t) => {
  const { names, now, path, start } = anAccount(t);
  const libraries = start();
  libraries.shown();
  await soon();
  // Nobody can say whose they are, so they are hidden and kept.
  libraries.signInSettled(undefined);
  assert.deepEqual(names(libraries), []);
  assert.ok(existsSync(path));
  libraries.signInSettled({ person: 'anna', session: '2' });
  assert.equal(names(libraries).length, 3);
  libraries.signInSettled(null);
  assert.deepEqual(names(libraries), []);
  assert.equal(existsSync(path), false);

  libraries.signInSettled({ person: 'anna', session: '3' });
  libraries.shown();
  await soon();
  assert.ok(existsSync(path));
  // Somebody else signed in while the app was closed.
  now.person = 'ben';
  assert.deepEqual(names(start()), []);
  assert.equal(existsSync(path), false);
});

test('a library that is gone cannot be opened any more', async (t) => {
  const { now, start } = anAccount(t);
  const libraries = start();
  libraries.shown();
  await soon();
  const team = libraries.at(TEAM);
  assert.ok(team);
  const hold = libraries.hold(team);
  assert.equal(hold()?.name, 'Garden Team');
  // Until the new sign-in is certain, it may be somebody else.
  libraries.signInChanging();
  assert.equal(hold(), null);
  libraries.signInSettled({ person: 'anna', session: '2' });
  assert.equal(hold()?.id, TEAM);

  now.rows = [row(CLUB, 'Book Club')];
  now.clock = 6 * 60_000;
  libraries.opened();
  await soon();
  assert.equal(hold(), null);

  // Somebody else may be in the same library.
  now.rows = ROWS;
  now.person = 'ben';
  libraries.signInSettled({ person: 'ben', session: '1' });
  libraries.shown();
  await soon();
  assert.ok(libraries.at(TEAM));
  assert.equal(hold(), null);
});

test('a name is only what a person can read', () => {
  for (const [raw, name] of [
    ['  Garden\n\tTeam ', 'Garden Team'],
    ['\u202emaeT nedraG\u202c', 'maeT nedraG'],
    ['Gar\u200bden\u00ad \u2066Team\u2069', 'Garden Team'],
    ['A\u2028B\u0000C', 'A BC'],
    ['<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'],
    ['Thư viện của Ánh', 'Thư viện của Ánh'],
    ['Reading \u2764\ufe0f', 'Reading \u2764\ufe0f'],
  ] as const)
    assert.equal(cleanName(raw), name);
  for (const empty of [
    ...['', ' \n ', '\u200b\u200e', '\u3164', '\u2800', '\ufe0f', '\u0301'],
    ...[null, 7, {}],
  ])
    assert.equal(cleanName(empty), null);
  // A letter and its signs are one character, and are never cut apart.
  const long = cleanName('e\u0323\u0302'.repeat(100));
  assert.equal(long, '\u1ec7'.repeat(80));
  assert.equal(cleanName('\u{1f331}'.repeat(100)), '\u{1f331}'.repeat(80));
  assert.ok((cleanName(`a${'\u0301'.repeat(500)}b`) ?? '').length <= 320);
});

test('only a library whose address leads back to it is one', () => {
  const words = ['logout', 'login', 'docs', 'vi', 'personal', 'internal'];
  const wrong = [
    ...words,
    ...['', '..', 'a/b', 'a?b', 'a b', 'x'.repeat(65), 7, null],
  ].map((id) => row(id as string, 'Wrong'));
  const rows = [
    ...wrong,
    ...[null, 'x', [], row(CLUB, '\u200b')],
    row(CLUB, 'Left', { deleted: true }),
    row(CLUB, 'As a guest', { access_type: 'guest' }),
  ];
  assert.equal(readLibraries(rows), null);
  assert.deepEqual(
    readLibraries([...rows, ...ROWS, row(TEAM, 'Twice'), row(INTERNAL, 'Us')]),
    [
      { id: OWN, name: 'Anna', personal: true },
      { id: TEAM, name: 'Garden Team', personal: false },
      { id: CLUB, name: 'Book Club', personal: false },
      { id: INTERNAL, name: 'Us', personal: false },
    ]
  );
  const many = Array.from({ length: 60 }, (_, index) =>
    row(`${index}-library`, `Library ${index}`)
  );
  assert.equal(readLibraries(many)?.length, 50);
});

test('the app of a page opens in the other library', () => {
  const [anna, team, us] =
    readLibraries([...ROWS.slice(0, 2), row(INTERNAL, 'Us')]) ?? [];
  assert.ok(anna && team && us);
  const at = (path: string) => `https://tuturuuu.com${path}`;
  const from = '?source=sidebar-apps';
  for (const [library, page, address] of [
    [team, at('/tasks/personal/tasks'), at(`/tasks/${TEAM}/tasks${from}`)],
    [team, at('/personal/members'), at(`/${TEAM}${from}`)],
    [anna, at(`/calendar/${TEAM}`), at(`/calendar/personal${from}`)],
    [us, at('/drive/personal'), at(`/drive/internal${from}`)],
    // These have no page in one library.
    [team, at('/meet/personal/meetings'), at(`/${TEAM}${from}`)],
    [team, at('/apps'), at(`/${TEAM}${from}`)],
    [team, at('/login'), at(`/${TEAM}${from}`)],
    [team, '', at(`/${TEAM}${from}`)],
  ] as const)
    assert.equal(libraryAddress(library, page), address);
});
