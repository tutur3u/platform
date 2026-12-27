import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mayHoldAddress,
  mayHoldKey,
  personName,
} from '../src/main/team/fields.ts';
import { FIRST, feed, json, NO, row, soon, start } from './team-help.ts';

test('only the listed fields leave the main process', async (t) => {
  const { ask, list } = start(t);
  await ask('labs.setTeam', { on: true });
  const shown = await list();
  assert.deepEqual(shown, {
    rows: [
      {
        app: 'example-mail',
        place: 'production',
        status: 'ready',
        current: true,
        createdAt: 1_798_000_000_000,
        finishedAt: 1_798_000_065_000,
        durationMs: 65_000,
        confirmedLiveAt: null,
        title: 'fix(mail): send the example again',
        isHidden: false,
        author: 'example-person',
      },
    ],
    matched: 1,
    hasNext: false,
    hasBack: false,
    isIncomplete: false,
  });
  assert.doesNotMatch(JSON.stringify(shown), /SECRET|https?:/);
});

test('words of other people are cut, cleaned, and hidden if they may hold a key', async (t) => {
  const { ask, list, now } = start(t);
  await ask('labs.setTeam', { on: true });
  const key = ['ghp', 'x'.repeat(24)].join('_');
  now.answer = () =>
    json(
      feed(
        [
          row({
            commitMessage: `use ${key}`,
            author: { login: 'a@b.example' },
          }),
          row({ commitMessage: `ab\u202ecd\u0007 ${'e '.repeat(400)}` }),
          row({ commitMessage: 'thanks to anna@example.org', author: null }),
          row({ commitMessage: null, status: 'unknown' }),
          row({ commitMessage: `${'word '.repeat(60)}${key}` }),
          row({
            commitMessage: 'fix(web): bump to 1.2.3\n\nhttps://a.example',
          }),
          row({ commitMessage: `${'word '.repeat(60)}10.0.0.1` }),
        ],
        { sources: { one: 'ok', two: 'unavailable' } }
      )
    );
  const { rows, isIncomplete } = await list();
  assert.equal(isIncomplete, true);
  const [hidden, long, thanks, none, late, version] = rows;
  assert.deepEqual([hidden?.title, hidden?.isHidden], [null, true]);
  assert.equal(hidden?.author, null);
  assert.equal([...(long?.title ?? '')].length, 200);
  assert.match(long?.title ?? '', /^ab cd {1,2}e /);
  assert.deepEqual([thanks?.title, thanks?.isHidden], [null, true]);
  assert.deepEqual([none?.title, none?.isHidden], [null, false]);
  assert.equal(none?.status, 'unknown');
  // Also a key behind the place where the line is cut.
  assert.deepEqual([late?.title, late?.isHidden], [null, true]);
  assert.equal(version?.title, 'fix(web): bump to 1.2.3');
  assert.deepEqual([rows[6]?.title, rows[6]?.isHidden], [null, true]);
});

test('a line with an address is recognised, whichever kind it is', () => {
  for (const text of [
    'anna@example.org',
    'anna\uff20example.org',
    'https://example.org/path',
    'http://example',
    'www.example.org',
    '10.0.0.1',
    '10.0.0.1:3000',
    'http 192.168.1.20.',
    '10.0.\u200b0.1',
    '\uff11\uff10.0.0.1',
    'fd00::1',
    '[fe80::1%en0]',
    '2001:db8:0:0:0:0:0:1',
    '::1',
    'studio.local',
    'studio.local:3000',
    'db.internal',
    'printer.lan',
    'studio.example.ts.net',
    'STUDIO.LOCAL\tnow',
  ])
    assert.equal(mayHoldAddress(`fix: use ${text}`), true, text);
  for (const text of [
    'fix(web): bump to 1.2.3',
    'chore: bump @tuturuuu/ui to v0.12.40',
    'fix(mail): send the example again (#1234)',
    'feat: internal notes stay local',
    'refactor: call Example::add',
    'fix: open localisation at 12:30',
  ])
    assert.equal(mayHoldAddress(text), false, text);
});

test('a key is recognised, and an ordinary line is not one', () => {
  const long = 'a1B2'.repeat(10);
  for (const text of [
    ['github', 'pat', long].join('_'),
    ['sk', 'example', long].join('-'),
    `AKIA${'A1'.repeat(8)}`,
    `eyJ${long}.${long}`,
    'https://anna:word@example.org',
    'password=example-word',
    'Bearer example-word-1',
    long,
  ])
    assert.equal(mayHoldKey(`set ${text}`), true, text);
  for (const text of [
    'fix(mail): send the example again',
    'feat(desktop): give the sidebar a button for the search (#1234)',
    'chore: bump token limits',
    'Revert "docs: say how a password is changed"',
  ])
    assert.equal(mayHoldKey(text), false, text);
  assert.equal(personName('anna@example.org'), null);
  assert.equal(personName('example-person'), 'example-person');
});

test('one wrong row, or too many of them, shows none of the list', async (t) => {
  const { ask, show, now } = start(t);
  await ask('labs.setTeam', { on: true });
  for (const rows of [
    [row(), row({ createdAt: 'now' })],
    [row({ environment: 'elsewhere' })],
    [row({ app: '' })],
    [row({ current: 'yes' })],
    [row({ durationMs: -1 })],
    [null],
    Array.from({ length: 26 }, () => row()),
  ]) {
    now.answer = () => json(feed(rows));
    assert.deepEqual(await show(), { state: 'later' });
  }
});

test('one field that is missing or unknown shows none of the list', async (t) => {
  const { ask, show, now } = start(t);
  await ask('labs.setTeam', { on: true });
  const without = (whole: object, name: string) =>
    Object.fromEntries(Object.entries(whole).filter(([key]) => key !== name));
  for (const name of [
    'app',
    'environment',
    'status',
    'current',
    'createdAt',
    'finishedAt',
    'durationMs',
    'confirmedLiveAt',
    'commitMessage',
    'author',
  ]) {
    now.answer = () => json(feed([row(), without(row(), name)]));
    assert.deepEqual(await show(), { state: 'later' }, name);
  }
  for (const name of ['rows', 'matched', 'nextCursor', 'sources']) {
    now.answer = () => json(without(feed(), name));
    assert.deepEqual(await show(), { state: 'later' }, name);
  }
  for (const more of [
    { status: 'something-new' },
    { commitMessage: 1 },
    { author: {} },
    { author: 'example-person' },
  ]) {
    now.answer = () => json(feed([row(more)]));
    assert.deepEqual(await show(), { state: 'later' });
  }
});

test('a page can only ask what is written out, never with an address', async (t) => {
  const { ask, asked } = start(t);
  await ask('labs.setTeam', { on: true });
  const before = asked.length;
  for (const value of [
    null,
    [],
    'first',
    {},
    { go: 'first' },
    { ...FIRST, url: 'https://example.org' },
    { ...FIRST, path: '/admin' },
    { ...FIRST, method: 'POST' },
    { ...FIRST, headers: {} },
    { ...FIRST, cursor: 'mine' },
    { ...FIRST, limit: 100 },
    { ...FIRST, go: 'last' },
    { ...FIRST, status: 'ready&limit=100' },
    { ...FIRST, place: 'elsewhere' },
    { ...FIRST, status: undefined },
    { ...FIRST, go: 'next' },
    { ...FIRST, go: 'back' },
  ])
    assert.deepEqual(await ask('team.deployments', value), NO);
  for (const value of [null, {}, { on: 'yes' }, { on: true, more: 1 }])
    assert.deepEqual(await ask('labs.setTeam', value), NO);
  for (const value of [{}, { screen: 'other' }, { screen: '/admin' }])
    assert.deepEqual(await ask('apps.openTeam', value), NO);
  for (const name of ['labs.team', 'apps.team', 'team.menu'])
    assert.deepEqual(await ask(name, { url: 'x' }), NO);
  assert.equal(asked.length, before);
});

test('the pages go on and back, and a mark belongs to its own filter', async (t) => {
  const { ask, asked, list, now } = start(t);
  await ask('labs.setTeam', { on: true });
  const last = () => asked.at(-1)?.url.searchParams;
  now.answer = () => json(feed([row()], { nextCursor: 'mark-1' }));
  const first = await list();
  assert.deepEqual([first.hasNext, first.hasBack], [true, false]);
  assert.doesNotMatch(JSON.stringify(first), /mark-1/);
  now.answer = () => json(feed([row()], { nextCursor: 'mark-2' }));
  assert.equal((await list({ ...FIRST, go: 'next' })).hasBack, true);
  assert.equal(last()?.get('cursor'), 'mark-1');
  await list({ ...FIRST, go: 'next' });
  assert.equal(last()?.get('cursor'), 'mark-2');
  await list({ ...FIRST, go: 'back' });
  assert.equal(last()?.get('cursor'), 'mark-1');
  // With another filter the marks are gone.
  const other = { go: 'next', status: 'error', place: 'staging' };
  assert.deepEqual(await ask('team.deployments', other), NO);
  await list({ ...other, go: 'first' });
  assert.equal(last()?.toString(), 'limit=25&status=error&env=staging');
  assert.deepEqual(await ask('team.deployments', { ...FIRST, go: 'next' }), NO);
});

test('the server is asked for one thing at a time, five seconds apart', async (t) => {
  const { ask, asked, now } = start(t);
  await ask('labs.setTeam', { on: true });
  let open = 0;
  let most = 0;
  now.answer = async () => {
    open += 1;
    most = Math.max(most, open);
    await soon();
    // It has waited for the sign-in, or the server was slow.
    now.clock += 4_000;
    open -= 1;
    return json(feed());
  };
  await Promise.all([1, 2, 3].map(() => ask('team.deployments', FIRST)));
  assert.equal(asked.length, 4);
  assert.equal(most, 1);
  assert.deepEqual(now.waited, [5_000, 5_000, 5_000]);
});
