import assert from 'node:assert/strict';
import test from 'node:test';
import { requireForwardRelease } from './control-worker-release.mjs';
import { evaluate, githubCompare } from './gateway-no-downgrade.mjs';
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';
import {
  compareSummary,
  refusedCompareFixtures,
} from './github-compare-test-fixtures.mjs';
import { supersedingSha } from './wave1-production-supersede.mjs';
import {
  assertReleaseCandidateOnMain,
  releaseCandidateRef,
} from './wave1-release-inputs.mjs';
import { assertLiveAncestor } from './web-vinext-hosted-publish.mjs';

const source = 'a'.repeat(40);
const live = 'b'.repeat(40);
const repo = 'tutur3u/platform';
const token = 'fixture-token';
const version = '11111111-1111-1111-1111-111111111111';
const ahead = compareSummary('ahead', { merge_base_commit: { sha: source } });
const behind = compareSummary('behind');

const entryPoints = [
  [
    'Finance supersede',
    behind,
    (fetcher) =>
      supersedingSha({
        env: { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token },
        sha: source,
        deployment: { versions: [{ version_id: version, percentage: 100 }] },
        readVersion: () => ({ annotations: { 'workers/message': live } }),
        fetcher,
      }),
  ],
  [
    'Gateway no downgrade',
    behind,
    (fetcher) =>
      evaluate({
        settings: { result: { message: `gateway ${live}` } },
        target: source,
        repo,
        token,
        compare: (args) => githubCompare({ ...args, fetchImpl: fetcher }),
      }),
  ],
  [
    'release-candidate ancestry',
    ahead,
    (fetcher) =>
      assertReleaseCandidateOnMain(
        {
          APP: 'finance',
          RELEASE_ARTIFACT: 'true',
          REQUESTED_SHA: source,
          INPUT_ENVIRONMENT: 'wave1-finance-production',
          GITHUB_REF: releaseCandidateRef(source),
          GITHUB_SHA: source,
          GITHUB_REPOSITORY: repo,
          GH_TOKEN: token,
        },
        fetcher
      ),
  ],
  [
    'Control Worker ancestry',
    ahead,
    (fetcher) =>
      requireForwardRelease({
        live,
        source,
        release: true,
        token,
        fetcher,
      }),
  ],
  [
    'Web Vinext ancestry',
    ahead,
    (fetcher) => assertLiveAncestor(live, source, { token, fetcher }),
  ],
];

for (const [name, summary, invoke] of entryPoints) {
  test(`${name} admits its complete fixture summary`, async () => {
    const result = await invoke(() => Response.json(summary));
    if (name === 'Gateway no downgrade') assert.equal(result.deploy, true);
    if (name === 'Finance supersede')
      assert.deepEqual(result, { live, newer: null });
  });
  for (const {
    name: responseName,
    response,
    error,
  } of refusedCompareFixtures) {
    test(`${name} refuses ${responseName}`, async () => {
      let requests = 0;
      await assert.rejects(
        invoke((url, options) => {
          requests += 1;
          assert.equal(new URL(url).search, '?per_page=1&page=2');
          assert.equal(options.method, 'GET');
          assert.equal(options.redirect, 'error');
          return response(summary);
        }),
        error
      );
      assert.equal(requests, 1);
    });
  }
}

const url = compareUrl(repo, source, live);
const read = (response) => readGitHubCompare(url, { fetcher: () => response });
const pageHeaders = { link: '<https://fixture.invalid/?page=1>; rel="prev"' };

for (const broken of [
  { status: 'ahead' },
  { status: 'ahead', ahead_by: 1 },
  compareSummary('ahead', { behind_by: 1 }),
  compareSummary('ahead', { ahead_by: 0 }),
  compareSummary('identical', { ahead_by: 1 }),
  compareSummary('behind', { behind_by: -1 }),
  compareSummary('diverged', { ahead_by: 0.5 }),
  compareSummary('diverged', { behind_by: '1' }),
  compareSummary('unknown'),
  { message: 'Page out of range' },
  compareSummary('behind', { message: 'Page out of range' }),
]) {
  test(`an empty commit page cannot fix summary ${JSON.stringify(broken)}`, async () => {
    await assert.rejects(
      read(Response.json({ ...broken, commits: [] }, { headers: pageHeaders })),
      /Invalid GitHub compare summary/u
    );
  });
}

test('a 304 without a validated cached body cannot authorize', async () => {
  await assert.rejects(read(new Response(null, { status: 304 })), /HTTP 304/u);
});

test('a Content-Range marker refuses even if the HTTP code is 200', async () => {
  await assert.rejects(
    read(
      Response.json(behind, { headers: { 'content-range': 'bytes 0-49/100' } })
    ),
    /partial response/u
  );
});

test('a malformed JSON summary cannot authorize', async () => {
  await assert.rejects(read(new Response('{"status":')), SyntaxError);
});
