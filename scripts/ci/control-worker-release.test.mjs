import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMPARE_FIELDS,
  releaseVersionSha,
  requireForwardRelease,
} from './control-worker-release.mjs';

const source = 'a'.repeat(40);
const prior = 'b'.repeat(40);
const version = (message) => ({ annotations: { 'workers/message': message } });

test('control Worker requires one recognized exact source stamp', () => {
  assert.equal(releaseVersionSha(version(source), 'cron-control'), source);
  assert.equal(
    releaseVersionSha(version(`cron-control ${source}`), 'cron-control'),
    source
  );
  assert.equal(
    releaseVersionSha(version(`devbox-control ${source}`), 'cron-control'),
    null
  );
  assert.equal(
    releaseVersionSha(version(`manual ${source} retest`), 'cron-control'),
    null
  );
});

test('an independent release cannot overwrite an unverified, newer or divergent revision', () => {
  for (const status of ['behind', 'diverged']) {
    assert.throws(
      () =>
        requireForwardRelease({
          live: prior,
          source,
          release: true,
          gh: () => ({ status }),
        }),
      /downgrade/
    );
  }
  assert.throws(
    () => requireForwardRelease({ live: null, source, release: true }),
    /identify/
  );
  assert.doesNotThrow(() =>
    requireForwardRelease({
      live: prior,
      source,
      release: true,
      gh: () => ({ status: 'ahead' }),
    })
  );
});

test('the forward-release check requests the compare page without file patches', () => {
  let requested;
  requireForwardRelease({
    live: prior,
    source,
    release: true,
    gh: (args) => {
      requested = args;
      return { status: 'ahead', ahead_by: 3, behind_by: 0 };
    },
  });
  assert.deepEqual(requested, [
    'api',
    `repos/tutur3u/platform/compare/${prior}...${source}?per_page=1&page=2`,
    '--jq',
    COMPARE_FIELDS,
  ]);
  assert.doesNotMatch(COMPARE_FIELDS, /files|commits/);
  assert.match(COMPARE_FIELDS, /status: \.status/);
});
