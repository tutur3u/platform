import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
