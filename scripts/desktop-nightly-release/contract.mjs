// The one app that this folder signs, and who may ask for it. Everything here is
// written out, so that neither the reviewed commit nor an input can change it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const REPOSITORY = 'tutur3u/platform';
export const WORKFLOW = 'desktop-preview-release.yaml';
export const ACTOR = 'vhpx';

export const PRODUCT = 'Tuturuuu (Nightly)';
export const IDENTIFIER = 'com.tuturuuu.desktop.nightly';
/** The name of the data folder and of the Keychain entry. Never change it. */
export const DATA_NAME = 'Tuturuuu Nightly';
/** macOS ties the engine's saved keys to this name. Never change it. */
export const ENGINE_IDENTIFIER = `${IDENTIFIER}.engine`;

/**
 * Every Nightly is newer than the one before, because its build number is the
 * last part of its version. Installed copies and the website rely on that.
 * macOS and the app take a version only if it is three numbers and higher than
 * their own. So `1.1.1.270101.0001` is only what people read, never the version
 * itself: `version.ts` of the app. Another LINE has to be higher, such as 1.2.
 */
export const LINE = '1.1';
export const versionOf = ({ build }) => `${LINE}.${build}`;

/** No approval holds for longer than this. */
export const LONGEST = 24 * 60 * 60 * 1000;
const VIETNAM = 7 * 60 * 60 * 1000;

const COMMIT = /^[a-f0-9]{40}$/u;
const BUILD = /^[0-9]{8}$/u;
const NAME = /^\S(?:.{0,98}\S)?$/u;
/** The name of a change in changes.ts. */
export const ID = /^[a-z0-9-]+$/u;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** What was typed in at the start. It only names the approval, and is public. */
export function requestFrom(env) {
  const request = { source: env.NIGHTLY_SOURCE_SHA, build: env.NIGHTLY_BUILD };
  assert.match(request.source ?? '', COMMIT, 'Expected all 40 characters');
  assert.match(request.build ?? '', BUILD, 'Invalid build number');
  const b = request.build;
  const date = '20' + b.slice(0, 2) + '-' + b.slice(2, 4) + '-' + b.slice(4, 6);
  timeOf(date + 'T00:00:00Z');
  return request;
}

/**
 * Whether a number belongs to the Vietnamese day a run was started on, or to the
 * day before. A run with another one is refused, so it has used no number.
 */
export function isOfDay(build, started) {
  const day = (back) =>
    new Date(Date.parse(started) + VIETNAM - back * LONGEST)
      .toISOString()
      .slice(2, 10)
      .replaceAll('-', '');
  return [day(0), day(1)].includes(build.slice(0, 6));
}

export const titleOf = ({ build, source }) =>
  ['nightly-sign', build, source].join(' ');

/** The approval of a build is a file on main, which only a reviewed change adds. */
export const approvalPath = ({ build }) =>
  `scripts/desktop-nightly-release/approvals/${build}.json`;

/** Milliseconds of a time such as 2027-01-07T01:00:00Z. */
export function timeOf(text) {
  assert.match(text ?? '', TIME, 'Invalid time');
  const time = new Date(text);
  assert.ok(!Number.isNaN(time.getTime()), 'Invalid time');
  // Such as 30 February, which would count as a day in March.
  assert.equal(time.toISOString(), text.replace('Z', '.000Z'), 'Invalid time');
  return time.getTime();
}

/** Returns the tree that was reviewed, if the file approves this very build. */
export function assertApproval(text, request, now = Date.now()) {
  const {
    source_tree: tree,
    news,
    reviews,
    valid_from: from,
    until,
    ...rest
  } = JSON.parse(text);
  assert.deepEqual(
    rest,
    {
      schema: 1,
      kind: 'nightly-sign',
      app: IDENTIFIER,
      architecture: 'arm64',
      source_sha: request.source,
      build: request.build,
      sign: true,
      publish: false,
    },
    'The approval is for something else'
  );
  assert.match(tree ?? '', COMMIT, 'The approval names no tree');
  assert.ok(
    Array.isArray(reviews) && reviews.length > 0,
    'The review is missing'
  );
  for (const { reviewer, ...review } of reviews) {
    assert.match(reviewer ?? '', NAME, 'A review has no reviewer');
    assert.deepEqual(
      review,
      { source_sha: request.source, result: 'yes' },
      'A review is for something else'
    );
  }
  const [start, end] = [from, until].map(timeOf);
  assert.ok(start < end && end - start <= LONGEST, 'It holds for too long');
  assert.ok(start <= now, 'The approval does not hold yet');
  assert.ok(now < end, 'The approval has ended');
  assertNews(news);
  assert.equal(
    news.version,
    versionOf(request),
    'Not the version of this build'
  );
  return tree;
}

/**
 * Which changes the reviewer read, and a checksum of the exact words: news.mjs
 * prints both. The words themselves stand in the reviewed commit alone.
 */
export function assertNews(news) {
  const { version, at, ids, sha256: sum, ...rest } = news ?? {};
  assert.deepEqual(rest, {}, 'Unknown news');
  assert.match(version ?? '', /^\d+\.\d+\.\d+$/u, 'Invalid version');
  timeOf(at);
  assert.match(sum ?? '', /^[a-f0-9]{64}$/u, 'The words have no checksum');
  assert.ok(Array.isArray(ids) && ids.length > 0, 'Nothing is new');
  for (const id of ids) assert.match(id, ID, 'Not a name for a change');
  assert.equal(new Set(ids).size, ids.length, 'A change stands there twice');
}
