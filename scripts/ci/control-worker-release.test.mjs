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
  for (const status of ['ahead', 'diverged']) {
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
      fetcher: (url) => Response.json(comparisonFor(url, 'behind')),
    })
  );
  await assert.doesNotReject(() =>
    requireForwardRelease({
      live: source,
      source,
      release: true,
      token: 'fixture-token',
      fetcher: (url) => Response.json(comparisonFor(url, 'identical')),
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
      return Response.json(comparisonFor(url, 'behind', { behind_by: 3 }));
    },
  });
  assert.equal(
    requested.url,
    `https://api.github.com/repos/tutur3u/platform/compare/${source}...${prior}?per_page=1&page=2`
  );
  assert.equal(requested.init.redirect, 'error');
  assert.equal(requested.init.headers.Authorization, 'Bearer fixture-token');
});

// A complete HTTP 200 comparison of the live SHA against the source, three
// commits ahead, whose page-2 commit names the requested head as its parent.
const childOfHead = (url) => {
  const head = new URL(url).pathname.split('...').at(-1);
  return comparisonFor(url, 'ahead', {
    ahead_by: 3,
    commits: [{ sha: 'c'.repeat(40), parents: [{ sha: head }] }],
  });
};

test('the release gate refuses a page commit that descends from the requested head', async () => {
  await assert.rejects(
    () =>
      requireForwardRelease({
        live: prior,
        source,
        release: true,
        token: 'fixture-token',
        fetcher: (url) => Response.json(childOfHead(url)),
      }),
    /Invalid GitHub compare summary/u
  );
});

test('the release gate binds the source as base and the live SHA as merge base', async () => {
  for (const fields of [
    { base_commit: { sha: prior } },
    { merge_base_commit: { sha: 'd'.repeat(40) } },
  ])
    await assert.rejects(
      () =>
        requireForwardRelease({
          live: prior,
          source,
          release: true,
          token: 'fixture-token',
          fetcher: (url) => Response.json(comparisonFor(url, 'behind', fields)),
        }),
      /Invalid GitHub compare summary/u
    );
});
