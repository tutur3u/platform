// Usage: news.mjs BUILD AT
// Prints what an approval says about "What's new", and the exact words. Run it in
// a checkout of the commit to approve. AT is a time such as 2027-01-07T01:00:00Z.
//
// The words stand in changes.ts, written with the change itself. The build job
// takes them from there. The signing job runs no file of that commit: it reads
// them from the finished app and compares them with the approved checksum.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  approvalPath,
  assertNews,
  ID,
  isOfDay,
  requestFrom,
  sha256,
  timeOf,
  versionOf,
} from './contract.mjs';
import { savedOffers } from './offers.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
/** So many builds stay on the page. The rest still counts as told. */
const SHOWN = 50;
const KEYS = new Set([
  'id',
  'about',
  'kind',
  'open',
  'text',
  'headline',
  'picture',
  'shows',
]);

export const checksumOf = (build) => sha256(JSON.stringify(build));
export const shown = (build, earlier) => [build, ...earlier].slice(0, SHOWN);

/** Null for a build that no approval names: standing.json lets it in. */
export function approvedNews(request) {
  const path = join(root, approvalPath(request));
  if (!existsSync(path)) return null;
  const { news, source_sha: source } = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(source, request.source);
  assertNews(news);
  return news;
}

/**
 * What people were told so far, the newest first: the files of history/, and with
 * the public list of offers also what it holds. The next build tells again what
 * was new in one that was taken back.
 */
export function earlierBuilds(
  { at },
  number,
  folder = join(import.meta.dirname, 'history'),
  offers = null
) {
  const told = new Map();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.json')) continue;
    const record = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    assert.equal(name, `${record.number}.json`);
    told.set(record.number, record);
  }
  for (const { build, withdrawn, news } of offers?.releases ?? []) {
    if (withdrawn) told.delete(build);
    else if (!told.has(build)) {
      assert.ok(news, `Unknown what build ${build} told`);
      told.set(build, news);
    }
  }
  const records = [...told.values()].sort((a, b) => b.number - a.number);
  for (const record of records)
    assert.ok(
      record.number < Number(number) && record.at < at,
      `Not newer than build ${record.number}`
    );
  return records;
}

/** The same, in a job that has saved the list of offers. */
export const toldBefore = (news, number) =>
  earlierBuilds(news, number, undefined, savedOffers());

/**
 * The page shows Markdown and leaves out tags of HTML. So Markdown is fine, and
 * what would be missing on the page is refused. No pictures come with a build.
 */
function assertText(id, value) {
  const check = (isFine, reason) => assert.ok(isFine, `${id}: ${reason}`);
  check(
    value && Object.keys(value).sort().join() === 'en,vi',
    'needs English and Vietnamese'
  );
  for (const text of [value.en, value.vi]) {
    check(typeof text === 'string' && /\p{L}/u.test(text), 'an empty text');
    check(text === text.trim() && text.length <= 1000, 'a blank edge, or long');
    check(
      !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text.replaceAll('\n', '')),
      'a hidden character'
    );
    check(!/<[a-z/!?]/iu.test(text), 'a tag of HTML');
    check(!text.includes('!['), 'a picture in the text');
  }
}

function assertChange(change, isApp) {
  const { id, about, kind, open, text, headline, picture, shows } = change;
  assert.ok(
    ID.test(id ?? '') && !id.startsWith('small-'),
    `Not a name for a change: ${id}`
  );
  const extra = Object.keys(change).find((key) => !KEYS.has(key));
  assert.equal(extra, undefined, `${id}: unknown part ${extra}`);
  assert.ok(isApp(about), `${id}: unknown app ${about}`);
  assert.ok(
    ['new', 'better', 'fixed'].includes(kind),
    `${id}: unknown kind ${kind}`
  );
  assert.ok(
    open === undefined || open === 'app' || /^\/(?!\/)/u.test(open),
    `${id}: unknown place`
  );
  assertText(id, text);
  for (const more of [headline, shows])
    if (more !== undefined) assertText(id, more);
  // Only the name of a file, which Nightly doesn't have. The page then shows the
  // text as a line.
  assert.ok(
    picture === undefined ||
      (typeof picture === 'string' && ID.test(picture) && headline && shows),
    `${id}: a picture needs a plain name, a headline and what it shows`
  );
}

/** All that is new for Nightly in this commit. Every refusal names the entry. */
export function nextBuild(
  { version, number, at },
  { changes, isNightly, isApp },
  earlier
) {
  const plain = (text) =>
    text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ');
  const told = earlier.flatMap((build) => build.changes);
  const ids = new Set(told.map(({ id }) => id));
  const words = new Set(
    told.flatMap(({ text }) => [text.en, text.vi].map(plain))
  );
  const fresh = changes
    .filter((change) => isNightly(change) && !ids.has(change.id))
    .map(({ channels, ...change }) => change);
  assert.ok(fresh.length > 0, 'Nothing is new for Nightly');
  for (const change of fresh) {
    assertChange(change, isApp);
    assert.ok(!ids.has(change.id), `${change.id}: stands there twice`);
    ids.add(change.id);
    for (const text of [change.text.en, change.text.vi].map(plain)) {
      assert.ok(!words.has(text), `${change.id}: the same words again`);
      words.add(text);
    }
  }
  return { version, number: Number(number), at, changes: fresh };
}

/** The reviewer saw exactly these words, and all of them. */
export function assertApproved(build, news, number) {
  const ids = build.changes.map(({ id }) => id);
  const missing = news.ids.filter((id) => !ids.includes(id));
  const left = ids.filter((id) => !news.ids.includes(id));
  assert.equal(missing.join(), '', `Not new in this commit: ${missing}`);
  assert.equal(left.join(), '', `New, but not approved: ${left}`);
  assert.deepEqual(ids, news.ids, 'Another order than approved');
  assert.equal(build.number, Number(number), 'Another number than approved');
  for (const key of ['version', 'at'])
    assert.equal(build[key], news[key], `Another ${key} than approved`);
  assert.equal(checksumOf(build), news.sha256, 'Other words than approved');
}

/**
 * Without an approval nobody saw the words of this build as a whole. Each of them
 * was read with its change. Here they only have to be new, in both languages and
 * of this day, and there have to be some.
 */
export function assertOwnNews(build, request, earlier, now = Date.now()) {
  assert.ok(timeOf(build.at) <= now, 'A time that is not there yet');
  assert.ok(isOfDay(request.build, build.at), 'A time of another day');
  const made = nextBuild(
    { version: versionOf(request), number: request.build, at: build.at },
    {
      changes: build.changes,
      isNightly: () => true,
      isApp: (id) => ID.test(id),
    },
    earlier
  );
  assert.equal(checksumOf(made), checksumOf(build), 'Other parts than known');
}

/** All the news in an app, the newest first, as this build has to have them. */
export function assertNewsIn([latest, ...rest], request) {
  const news = approvedNews(request);
  const earlier = toldBefore(news ?? latest, request.build);
  if (news) assertApproved(latest, news, request.build);
  else assertOwnNews(latest, request, earlier);
  assert.deepEqual([latest, ...rest], shown(latest, earlier));
}

/** Runs files of the source commit at APP: never call it in a signing job. */
export async function changesOf(app) {
  const load = (file) =>
    import(pathToFileURL(join(app, 'src/shared', file)).href);
  const { CHANGES } = await load('news/changes.ts');
  const { isIn } = await load('news/entries.ts');
  const { isAppId } = await load('apps/list.ts');
  return {
    changes: CHANGES,
    isNightly: (change) => isIn('nightly', change),
    isApp: (about) => about === 'tuturuuu' || isAppId(about),
  };
}

const literal = (builds) =>
  `JSON.parse(${JSON.stringify(JSON.stringify(builds))})`;
/** The line of built.ts, before and after TypeScript took out the type. */
export const EMPTY = 'export const BUILT: readonly Build[] = [];';
export const filled = (builds) =>
  `export const BUILT: readonly Build[] = ${literal(builds)};`;

/** Reads the finished file as text. Nothing else may stand in that line. */
export function buildsIn(text) {
  const lines = text
    .split('\n')
    .filter((line) => line.startsWith('export const BUILT = '));
  assert.equal(lines.length, 1);
  const [, quoted] =
    /^export const BUILT = JSON\.parse\((".*")\);$/u.exec(lines[0]) ?? [];
  const builds = JSON.parse(JSON.parse(quoted));
  assert.equal(lines[0], `export const BUILT = ${literal(builds)};`);
  return builds;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [build, at, ...rest] = process.argv.slice(2);
  assert.ok(at && rest.length === 0, 'Usage: news.mjs BUILD AT');
  // Only the number is checked here. The approval names the commit.
  requestFrom({ NIGHTLY_BUILD: build, NIGHTLY_SOURCE_SHA: '0'.repeat(40) });
  const app = join(root, APP);
  const version = versionOf({ build });
  const record = nextBuild(
    { version, number: build, at },
    await changesOf(app),
    earlierBuilds({ at }, build)
  );
  const news = {
    version,
    at,
    ids: record.changes.map(({ id }) => id),
    sha256: checksumOf(record),
  };
  assertNews(news);
  console.log(JSON.stringify({ news, history: record }, null, 2));
}
