import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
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

test('an independent release cannot overwrite an unverified, newer or divergent revision', async () => {
  for (const status of ['behind', 'diverged']) {
    await assert.rejects(
      () =>
        requireForwardRelease({
          live: prior,
          source,
          release: true,
          token: 'fixture-token',
          fetcher: (url) => Response.json(comparisonFor(url, status)),
        }),
      /downgrade/
    );
  }
  await assert.rejects(
    () => requireForwardRelease({ live: null, source, release: true }),
    /identify/
  );
  await assert.doesNotReject(() =>
    requireForwardRelease({
      live: prior,
      source,
      release: true,
      token: 'fixture-token',
      fetcher: (url) => Response.json(comparisonFor(url, 'ahead')),
    })
  );
});

test('the forward-release check requests the compare page without file patches', async () => {
  let requested;
  await requireForwardRelease({
    live: prior,
    source,
    release: true,
    token: 'fixture-token',
    fetcher: (url, init) => {
      requested = { url, init };
      return Response.json(comparisonFor(url, 'ahead', { ahead_by: 3 }));
    },
  });
  assert.equal(
    requested.url,
    `https://api.github.com/repos/tutur3u/platform/compare/${prior}...${source}?per_page=1&page=2`
  );
  assert.equal(requested.init.redirect, 'error');
  assert.equal(requested.init.headers.Authorization, 'Bearer fixture-token');
});
