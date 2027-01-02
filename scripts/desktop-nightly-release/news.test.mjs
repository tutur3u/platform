import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { changeOnce } from '../desktop-dev/make.mjs';
import {
  assertApproved,
  assertOwnNews,
  buildsIn,
  checksumOf,
  earlierBuilds,
  EMPTY,
  filled,
  nextBuild,
  shown,
} from './news.mjs';

const facts = {
  version: '1.1.0',
  number: '27010701',
  at: '2027-01-07T01:00:00Z',
};
const entry = (id, more = {}) => ({
  id,
  about: 'tuturuuu',
  kind: 'better',
  text: { en: `English ${id}`, vi: `Tiếng Việt ${id}` },
  ...more,
});
const next = (changes, earlier = []) =>
  nextBuild(
    facts,
    {
      changes,
      isNightly: ({ channels }) => channels?.includes('nightly') ?? true,
      isApp: (about) => ['tuturuuu', 'chat', 'sheets'].includes(about),
    },
    earlier
  );
const record = (number, at, changes) => ({
  version: '1.1.0',
  number,
  at,
  changes,
});
const yesterday = record(27010601, '2027-01-06T01:00:00Z', [entry('old')]);
const ids = ({ changes }) => changes.map(({ id }) => id);

test('a build tells every change for Nightly that no earlier one told', () => {
  const build = next(
    [
      entry('for-all'),
      entry('for-canary', { channels: ['canary', 'dev'] }),
      entry('for-both', { channels: ['canary', 'nightly'], about: 'chat' }),
      entry('old'),
    ],
    [yesterday]
  );
  assert.deepEqual(ids(build), ['for-all', 'for-both']);
  assert.equal(build.number, 27010701);
  // Where a change is told is no part of what people read.
  assert.ok(build.changes.every((change) => !('channels' in change)));
});

test('without anything new there is no build', () => {
  for (const changes of [
    [],
    [entry('old')],
    [entry('one', { channels: ['canary'] })],
  ])
    assert.throws(() => next(changes, [yesterday]), /Nothing is new/u);
});

test('Markdown is fine, and what the page would drop is refused by name', () => {
  const vi = 'Tiếng Việt';
  for (const en of [
    'Press **Enter**, then `Esc`.',
    '## Lists\n\n- One\n- Two',
    'Read [more](https://tuturuuu.com) & choose “A” / 25%: 3 < 4.',
  ])
    next([entry('fine', { text: { en, vi } })]);
  for (const text of [
    undefined,
    {},
    { en: 'English' },
    { vi },
    { en: 'English', vi, fr: 'Français' },
    ...[
      '',
      ' ',
      '123',
      ' English',
      'a <b>tag</b>',
      '<!-- note -->',
      '![Shown](/news/a.webp)',
      'hid\u200bden',
      'tab\there',
      'long '.repeat(300) + 'end',
    ].map((en) => ({ en, vi })),
  ])
    assert.throws(() => next([entry('wrong-text', { text })]), /wrong-text: /u);
  for (const more of [
    { about: 'unknown' },
    { kind: 'other' },
    { open: 'https://example.com' },
    { open: '//example.com' },
    { headline: { en: 'Only English' } },
    { extra: true },
    { pictures: [{ file: 'settings-light-en.webp' }] },
  ])
    assert.throws(() => next([entry('wrong-part', more)]), /wrong-part: /u);
  assert.throws(() => next([entry('small-1')]), /small-1/u);
  next([entry('whole', { about: 'sheets', kind: 'new', open: '/apps' })]);
});

test('a picture is a plain name on a card that also says what it shows', () => {
  const card = {
    headline: { en: 'Settings in one place', vi: 'Mọi cài đặt ở một nơi' },
    shows: { en: 'The page Settings', vi: 'Trang Cài đặt' },
  };
  next([entry('fine', { ...card, picture: 'settings-page' })]);
  for (const picture of [
    '',
    null,
    7,
    ['settings-page'],
    '../settings',
    '/news/settings.webp',
    'https://example.com/a.webp',
    'Settings',
    'settings\n',
  ])
    assert.throws(
      () => next([entry('wrong', { ...card, picture })]),
      /wrong: /u
    );
  for (const missing of ['headline', 'shows'])
    assert.throws(
      () =>
        next([
          entry('wrong', {
            ...card,
            picture: 'settings-page',
            [missing]: undefined,
          }),
        ]),
      /wrong: a picture needs/u
    );
});

test('neither a name nor the words can be told twice', () => {
  assert.throws(() => next([entry('a'), entry('a')]), /a: stands there twice/u);
  for (const text of [
    { en: 'ENGLISH  old', vi: 'Khác' },
    { en: 'Other', vi: 'Tiếng Việt old' },
  ])
    assert.throws(
      () => next([entry('again', { text })], [yesterday]),
      /again: the same words/u
    );
});

test('the approval fits only the exact changes, words, number and time', () => {
  const build = next([entry('one'), entry('two')]);
  const news = {
    version: build.version,
    at: build.at,
    ids: ids(build),
    sha256: checksumOf(build),
  };
  assertApproved(build, news, '27010701');
  const refuses = (made, approved, message, number = '27010701') =>
    assert.throws(() => assertApproved(made, approved, number), message);
  refuses(next([entry('one')]), news, /Not new in this commit: two/u);
  const more = next([entry('one'), entry('two'), entry('three')]);
  refuses(more, news, /not approved: three/u);
  refuses(next([entry('two'), entry('one')]), news, /order/u);
  const text = { en: 'Other words', vi: 'Từ khác' };
  refuses(next([entry('one'), entry('two', { text })]), news, /Other words/u);
  refuses(build, news, /number/u, '27010702');
  refuses(build, { ...news, version: '1.2.0' }, /version/u);
  refuses(build, { ...news, at: '2027-01-07T02:00:00Z' }, /at than/u);
});

test('the signer reads the builds from the finished file as text alone', () => {
  const build = next([entry('one', { text: { en: '"A"\n\\B', vi: 'Bê' } })]);
  const source = `import type { Build } from './entries.ts';\n${EMPTY}\n`;
  const made = changeOnce(source, [EMPTY, filled([build, yesterday])], 'built');
  // TypeScript takes out the type and nothing else.
  const line = made
    .split('\n')
    .find((text) => text.startsWith('export const BUILT'))
    .replace(': readonly Build[]', '');
  assert.deepEqual(buildsIn(`${line}\n`), [build, yesterday]);
  for (const wrong of [
    '',
    'export const BUILT = [];',
    `${line}\n${line}`,
    line.replace(';', ' && run();'),
    line.replace('JSON.parse(', 'JSON.parse( '),
    `${line} run();`,
  ])
    assert.throws(() => buildsIn(wrong));
});

test('history holds one file for each build, all older than the next one', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'nightly-history-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const write = (name, value) =>
    writeFileSync(join(folder, name), JSON.stringify(value));
  const read = (more = {}, number = facts.number) =>
    earlierBuilds({ ...facts, ...more }, number, folder);
  writeFileSync(join(folder, 'README.md'), 'words');
  assert.deepEqual(read(), []);
  const first = record(27010501, '2027-01-05T01:00:00Z', [entry('first')]);
  write('27010501.json', first);
  write('27010601.json', yesterday);
  assert.deepEqual(read(), [yesterday, first]);
  assert.throws(() => read({}, '27010601'), /27010601/u);
  assert.throws(() => read({ at: yesterday.at }), /27010601/u);
  const offer = (build, news, withdrawn = false) => ({
    build,
    news,
    withdrawn,
  });
  const withOffers = (...releases) =>
    earlierBuilds(facts, facts.number, folder, { releases });
  const noon = record(27010602, '2027-01-06T05:00:00Z', [entry('noon')]);
  // A publication by hand is in both, and the words of its file count.
  assert.deepEqual(withOffers(offer(27010602, noon), offer(27010601, null)), [
    noon,
    yesterday,
    first,
  ]);
  assert.deepEqual(
    withOffers(offer(27010602, noon, true), offer(27010601, null, true)),
    [first]
  );
  assert.throws(() => withOffers(offer(27010602, null)), /Unknown what/u);
  write('27010602.json', yesterday);
  assert.throws(() => read());
});

test('without an approval the words are new, of this day and in both languages', () => {
  const request = { build: String(facts.number) };
  const now = Date.parse(facts.at) + 1000;
  const good = { ...next([entry('one')]), version: `1.1.${facts.number}` };
  const check = (build, earlier = []) =>
    assertOwnNews(build, request, earlier, now);
  check(good);
  for (const wrong of [
    { ...good, changes: [] },
    { ...good, number: 27010102 },
    { ...good, version: '1.1.27010102' },
    { ...good, at: '2027-01-01T01:00:00Z' },
    { ...good, at: new Date(now + 60_000).toISOString().replace('.000', '') },
    { ...good, more: true },
    { ...good, changes: [{ ...good.changes[0], channels: ['nightly'] }] },
    { ...good, changes: [{ ...good.changes[0], text: { en: 'Only' } }] },
    { ...good, changes: [good.changes[0], good.changes[0]] },
  ])
    assert.throws(() => check(wrong), JSON.stringify(wrong));
  assert.throws(() => check(good, [{ ...good, number: 27010601 }]));
});

test('an old build leaves the page, but its changes still count as told', () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    record(27010600 - i, '2027-01-01T01:00:00Z', [entry(`old-${i}`)])
  );
  const build = next([entry('one'), entry('old-59')], many);
  assert.deepEqual(ids(build), ['one']);
  assert.equal(shown(build, many).length, 50);
});
