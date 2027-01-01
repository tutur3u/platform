import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { assertStamped, newsOf, writeNews } from './news.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const NEWS = `${APP}/src/shared/news`;
const AT = '2026-12-25T06:41:55Z';
const LATER = '2026-12-26T03:00:00Z';

/** A copy with the news of the source, or with other changes. */
function aCopy(t, changes) {
  const base = mkdtempSync(join(tmpdir(), 'news-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const folder = join(base, 'copy');
  cpSync(join(root, NEWS), join(folder, NEWS), { recursive: true });
  if (changes)
    writeFileSync(
      join(folder, NEWS, 'changes.ts'),
      `export const CHANGES = ${JSON.stringify(changes)};\n`
    );
  const all = join(base, 'canary');
  mkdirSync(all);
  return { folder, all };
}
const change = (id, more) => ({
  id,
  about: 'tasks',
  kind: 'new',
  text: { en: id, vi: `${id} vi` },
  ...more,
});
/** The first bytes of a picture, as large as asked. */
function webp(width, height, kind = 'VP8 ') {
  const bytes = Buffer.alloc(40);
  bytes.write('RIFF', 0, 'latin1');
  bytes.write(`WEBP${kind}`, 8, 'latin1');
  if (kind === 'VP8 ') {
    bytes.writeUInt16LE(width, 26);
    bytes.writeUInt16LE(height, 28);
  } else if (kind === 'VP8L') {
    bytes.writeUInt32LE((((height - 1) << 14) | (width - 1)) >>> 0, 21);
  } else {
    bytes.writeUIntLE(width - 1, 24, 3);
    bytes.writeUIntLE(height - 1, 27, 3);
  }
  return bytes;
}
function put(all, number, files) {
  mkdirSync(join(all, `${number}`), { recursive: true });
  for (const [name, content] of Object.entries(files))
    writeFileSync(
      join(all, `${number}`, name),
      name === 'build.json' ? JSON.stringify(content) : content
    );
}
/** `writeNews` has loaded the empty file, so this asks under another address. */
const readBuilt = async (folder) => {
  const { href } = pathToFileURL(join(folder, NEWS, 'built.ts'));
  return (await import(`${href}?written`)).BUILT;
};

test('a build tells only what no earlier build has told', async (t) => {
  const { folder, all } = aCopy(t, [
    change('b'),
    change('only-dev', { channels: ['dev'] }),
    change('here', { channels: ['nightly', 'dev'] }),
    change('a'),
  ]);
  const old = { version: '0.1.6', number: 4, at: AT, changes: [change('a')] };
  put(all, 4, { 'build.json': old });
  const next = { version: '0.1.7', number: 5, at: LATER };
  await writeNews(folder, all, next);
  const built = await readBuilt(folder);
  const newest = { ...next, changes: [change('b'), change('here')] };
  assert.deepEqual(built, [newest, old]);
  // The record waits beside it. Nobody has this build yet.
  const record = readFileSync(join(folder, 'news-build/build.json'), 'utf8');
  assert.deepEqual(JSON.parse(record), newest);
  assert.ok(!existsSync(join(all, '5')));
});

test('it stops when nothing new is written down', async (t) => {
  const elsewhere = change('only-dev', { channels: ['dev'] });
  const { folder, all } = aCopy(t, [change('a'), elsewhere]);
  const changes = [change('a')];
  put(all, 1, { 'build.json': { version: '1', number: 1, at: AT, changes } });
  await assert.rejects(
    writeNews(folder, all, { version: '1', number: 2, at: LATER }),
    /Nothing new in changes\.ts/
  );
  assert.deepEqual(await readBuilt(folder), []);
  assert.ok(!existsSync(join(folder, 'news-build')));
});

test('Canary says so when a build changed nothing to see', async (t) => {
  const { folder, all } = aCopy(t, [change('a')]);
  const entries = join(folder, NEWS, 'entries.ts');
  const text = readFileSync(entries, 'utf8');
  const [[from, to]] = Object.values(newsOf('canary'))[0];
  assert.ok(text.includes(from));
  writeFileSync(entries, text.replace(from, to));
  const changes = [change('a')];
  put(all, 1, { 'build.json': { version: '1', number: 1, at: AT, changes } });
  await writeNews(folder, all, { version: '1', number: 2, at: LATER });
  const [newest] = await readBuilt(folder);
  assert.equal(newest.changes.length, 1);
  assert.equal(newest.changes[0].text.en, 'Small repairs.');
});

test('each build finds its own pictures by their name', async (t) => {
  const headline = { en: 'Big', vi: 'Lớn' };
  const { folder, all } = aCopy(t, [
    change('new', { headline, picture: 'week' }),
    change('gone', { headline, picture: 'nowhere' }),
    change('bad', { headline, picture: '../1/week' }),
  ]);
  const old = change('old', { headline, picture: 'week' });
  put(all, 1, {
    'build.json': { version: '1', number: 1, at: AT, changes: [old] },
    'week-dark-vi.webp': webp(1200, 800, 'VP8X'),
  });
  put(all, 2, {
    'week-light-en.webp': webp(1400, 970),
    'week-dark-en.webp': webp(1380, 980, 'VP8L'),
  });
  await writeNews(folder, all, { version: '1', number: 2, at: LATER });
  const [{ changes }, before] = await readBuilt(folder);
  const light = { file: '2-week-light-en.webp', dark: false, language: 'en' };
  assert.deepEqual(changes[0].pictures, [
    { ...light, width: 1400, height: 970 },
    {
      file: '2-week-dark-en.webp',
      dark: true,
      language: 'en',
      width: 1380,
      height: 980,
    },
  ]);
  for (const { id, pictures } of changes.slice(1))
    assert.equal(pictures, undefined, id);
  const dark = { file: '1-week-dark-vi.webp', dark: true, language: 'vi' };
  assert.deepEqual(before.changes[0].pictures, [
    { ...dark, width: 1200, height: 800 },
  ]);
  for (const { file } of [light, dark])
    assert.ok(existsSync(join(folder, APP, 'pages/news', file)), file);
  // The record keeps the name only, and the next build looks again.
  const record = readFileSync(join(folder, 'news-build/build.json'), 'utf8');
  assert.doesNotMatch(record, /"pictures"/);
});

test('only the last ten builds with cards keep their pictures', async (t) => {
  const { folder, all } = aCopy(t, [change('new')]);
  for (let number = 1; number <= 12; number += 1) {
    const at = `2026-12-${`${number}`.padStart(2, '0')}T01:00:00Z`;
    const changes = [change(`c${number}`, { picture: 'one' })];
    put(all, number, {
      'build.json': { version: '1', number, at, changes },
      'one-light-en.webp': webp(1400, 970),
    });
  }
  await writeNews(folder, all, { version: '1', number: 13, at: AT });
  const pictured = (await readBuilt(folder))
    .filter(({ changes }) => changes.some(({ pictures }) => pictures))
    .map(({ number }) => number);
  assert.deepEqual(pictured, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('a number or a time that does not rise stops it', async (t) => {
  const { folder, all } = aCopy(t, [change('new')]);
  put(all, 7, {
    'build.json': { version: '1', number: 7, at: AT, changes: [] },
  });
  const refused = [
    [{ number: 7, at: LATER }, /this number/],
    [{ number: 0, at: LATER }, /Not the number/],
    [{ number: 8, at: AT }, /later time/],
    [{ number: 8, at: '26 Dec' }, /Not the time/],
  ];
  for (const [build, why] of refused)
    await assert.rejects(
      writeNews(folder, all, { version: '1', ...build }),
      why
    );
  // Nothing was written, so the right one still works.
  await writeNews(folder, all, { version: '1', number: 8, at: LATER });
});

test('a small build stands between two whole ones', async (t) => {
  const { folder, all } = aCopy(t, [change('b'), change('a')]);
  const old = { version: '1', number: 18, at: AT, changes: [change('a')] };
  put(all, 18, { 'build.json': old });
  const small = { version: '1', number: 18.1, at: LATER };
  for (const number of [18.12, Number.NaN])
    await assert.rejects(
      writeNews(folder, all, { ...small, number }),
      /Not the number/
    );
  await writeNews(folder, all, small);
  const record = readFileSync(join(folder, 'news-build/build.json'), 'utf8');
  const kept = JSON.parse(record);
  assert.deepEqual(kept, { ...small, changes: [change('b')] });

  // The next whole one knows it, and nothing goes back behind it.
  const next = aCopy(t, [change('c'), change('b'), change('a')]);
  put(next.all, 18, { 'build.json': old });
  put(next.all, 18.1, { 'build.json': kept });
  const last = { version: '1', at: '2026-12-31T23:00:00Z' };
  await assert.rejects(
    writeNews(next.folder, next.all, { ...last, number: 18 }),
    /this number/
  );
  await writeNews(next.folder, next.all, { ...last, number: 19 });
  const [newest, before] = await readBuilt(next.folder);
  assert.deepEqual(newest.changes, [change('c')]);
  assert.equal(before.number, 18.1);
});

test('it stops where changes would be told twice or a picture is broken', async (t) => {
  const next = { version: '1', number: 8, at: LATER };
  const empty = aCopy(t, [change('new', { picture: 'text' })]);
  await assert.rejects(writeNews(empty.folder, empty.all, next), /No earlier/);
  const old = { version: '1', number: 7, at: AT, changes: [] };
  put(empty.all, '0.1.7', { 'build.json': old });
  await assert.rejects(
    writeNews(empty.folder, empty.all, next),
    /another build/
  );
  rmSync(join(empty.all, '0.1.7'), { recursive: true });
  // An early build had no number, so its folder may have any plain name.
  put(empty.all, 'before', { 'build.json': { ...old, number: null } });
  const first = { ...next, first: true };
  await assert.rejects(
    writeNews(empty.folder, empty.all, first),
    /not the first/
  );
  put(empty.all, 8, {
    'text-light-en.webp': 'only some words, and no picture at all',
  });
  await assert.rejects(writeNews(empty.folder, empty.all, next), /no WebP/);
});

test('an app on top of another channel keeps the builds of both apart', async (t) => {
  const { folder, all } = aCopy(t, [change('c'), change('b'), change('a')]);
  const builds = join(all, '../base');
  mkdirSync(builds);
  // The other channel counts on its own, so its numbers may be higher.
  const theirs = { version: '1', number: 54, at: AT, changes: [change('a')] };
  put(builds, 54, {
    'build.json': { ...theirs, changes: [change('a', { picture: 'one' })] },
    'one-light-en.webp': webp(1400, 970),
  });
  const base = { channel: 'canary', builds };
  const mine = { version: '1', number: 1, at: LATER };
  await assert.rejects(writeNews(folder, all, { ...mine, base }), /No earlier/);
  for (const channel of ['nightly', undefined])
    await assert.rejects(
      writeNews(folder, all, {
        ...mine,
        first: true,
        base: { channel, builds },
      }),
      /another channel/
    );
  const [own, before] = await writeNews(folder, all, {
    ...mine,
    first: true,
    base,
  });
  assert.deepEqual(own, { ...mine, changes: [change('c'), change('b')] });
  assert.equal(before.channel, 'canary');
  assert.equal(before.number, 54);
  assert.equal(
    before.changes[0].pictures[0].file,
    'canary-54-one-light-en.webp'
  );
});

test('an app that does not name its own build is found out', async (t) => {
  const { folder, all } = aCopy(t, [change('a')]);
  const file = join(folder, NEWS, 'built.ts');
  const next = { version: '1.0.1', number: 7, at: AT };
  assert.throws(() => assertStamped(readFileSync(file, 'utf8'), next));
  await writeNews(folder, all, { ...next, first: true });
  const text = readFileSync(file, 'utf8');
  assertStamped(text, next);
  assertStamped(text.replace(': readonly Build[]', ''), next);
  for (const other of [
    { number: 8 },
    { version: '1.0.2' },
    { at: LATER },
    { at: undefined },
  ])
    assert.throws(() => assertStamped(text, { ...next, ...other }), /not say/);
  assert.throws(() => assertStamped(text.replace(AT, ''), next), /not say/);
});

/** What the builds 1 to 3 of Canary have told, by the same names as in the source. */
const TOLD = {
  1: 'apps-page app-lock themes-and-icons tools-page mac-search lumen-data-reason',
  2: 'bar-starts-small mail-worlds-logos bar-scrolls tools-once',
  3: 'notes-page contacts-page chat-page window-place link-says-next lock-only-by-you',
};

test('the first build with this page tells of its own changes, until it was open', async (t) => {
  const { folder, all } = aCopy(t);
  cpSync(join(root, APP, 'src/main/news'), join(folder, APP, 'src/main/news'), {
    recursive: true,
  });
  for (const [number, ids] of Object.entries(TOLD)) {
    const at = `2026-12-25T0${number}:00:00Z`;
    const changes = ids.split(' ').map((id) => change(id));
    const build = { version: '1.0.1', number: Number(number), at, changes };
    put(all, number, { 'build.json': build });
  }
  const { CHANGES } = await import(
    pathToFileURL(join(folder, NEWS, 'changes.ts')).href
  );
  const names = CHANGES.flatMap(({ picture }) => picture ?? []);
  const looks = ['light-en', 'light-vi', 'dark-en', 'dark-vi'];
  const pictures = names.flatMap((name) =>
    looks.map((look) => [`${name}-${look}.webp`, webp(1380, 980)])
  );
  put(all, 4, Object.fromEntries(pictures));
  const next = { version: '1.0.1', number: 4, at: LATER };
  const [newest, ...before] = await writeNews(folder, all, next);

  const told = Object.values(TOLD).flatMap((ids) => ids.split(' '));
  const fresh = newest.changes.map(({ id }) => id);
  assert.ok(fresh.includes('whats-new-by-build'));
  assert.deepEqual(
    fresh.filter((id) => told.includes(id)),
    []
  );
  assert.deepEqual(
    before.map(({ number }) => number),
    [3, 2, 1]
  );
  const { partsOf } = await import(
    pathToFileURL(join(folder, NEWS, 'entries.ts')).href
  );
  const { cards } = partsOf(newest);
  assert.ok(cards.length > 0);
  for (const card of cards) assert.equal(card.pictures.length, 4, card.id);

  // It says so after the update, until somebody has looked.
  const { NewsOnce } = await import(
    pathToFileURL(join(folder, APP, 'src/main/news/news-once.ts')).href
  );
  const seen = join(folder, 'news.json');
  const builds = [newest, ...before];
  assert.equal(new NewsOnce(seen, builds).hasNews, true);
  const again = new NewsOnce(seen, builds);
  assert.equal(again.hasNews, true);
  again.seen();
  assert.equal(new NewsOnce(seen, builds).hasNews, false);
});

test('the source itself has what a first build needs', async (t) => {
  const { folder, all } = aCopy(t);
  const first = { version: '0.1.7', number: 1, at: AT, first: true };
  const [build] = await writeNews(folder, all, first);
  assert.ok(build.changes.length > 0);
});
