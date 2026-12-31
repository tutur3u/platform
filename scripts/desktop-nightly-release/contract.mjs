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

/** No approval holds for longer than this. */
export const LONGEST = 24 * 60 * 60 * 1000;

const COMMIT = /^[a-f0-9]{40}$/u;
const BUILD = /^[0-9]{8}$/u;
const NAME = /^\S(?:.{0,98}\S)?$/u;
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

export const titleOf = ({ build, source }) =>
  ['nightly-sign', build, source].join(' ');

/** The approval of a build is a file on main, which only a reviewed change adds. */
export const approvalPath = ({ build }) =>
  `scripts/desktop-nightly-release/approvals/${build}.json`;

function timeOf(text) {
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
  assertNews(news, request.build);
  return tree;
}

// The reviewed entry is copied verbatim into the app. No generic fallback.
export function assertNews(news, build, earlier = []) {
  assert.equal(news.number, Number(build));
  assert.match(news.version, /^\d+\.\d+\.\d+$/u);
  timeOf(news.at);
  assert.ok(Array.isArray(news.changes) && news.changes.length > 0);
  const seen = new Set();
  for (const entry of [
    ...earlier.flatMap((row) => row.changes),
    ...news.changes,
  ]) {
    const { id, kind, text, ...rest } = entry;
    assert.deepEqual(rest, { about: 'tuturuuu' });
    assert.match(id, /^[a-z0-9-]+$/u);
    assert.ok(
      !id.startsWith('small-') && ['new', 'better', 'fixed'].includes(kind)
    );
    assert.deepEqual(Object.keys(text).sort(), ['en', 'vi']);
    for (const value of [id, text.en, text.vi]) {
      assert.equal(typeof value, 'string');
      assert.match(value, /^[\p{L}\p{M}\p{N} .,!?()'’“”–-]{1,240}$/u);
      assert.ok(value.trim() === value && /\p{L}/u.test(value));
      const key = value.normalize('NFC').toLowerCase().replace(/ +/gu, ' ');
      assert.ok(!seen.has(key), 'Repeated news');
      seen.add(key);
    }
  }
}
