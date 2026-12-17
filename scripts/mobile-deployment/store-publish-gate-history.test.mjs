import assert from 'node:assert/strict';
import test from 'node:test';
import { decideStorePublish, loadRecordedTree } from './store-publish-gate.mjs';

const uploadedTree = 'a'.repeat(40);
const uploadSha = 'b'.repeat(40);
const RUNS =
  '/repos/tutur3u/platform/actions/workflows/mobile-deploy-stores.yaml/runs?per_page=100&page=';

// `retries` review-retry runs (their store jobs skipped) are newer than one
// run that delivered both stores without a tree artifact.
function history(retries) {
  const runs = [
    ...Array.from({ length: retries }, (_, index) => ({
      id: index + 1,
      head_sha: 'c'.repeat(40),
      display_title: 'Mobile Store Deployment (retry_ios_review)',
    })),
    {
      id: 10_000,
      head_sha: uploadSha,
      display_title: 'Mobile Store Deployment (release)',
    },
  ];
  const requests = [];
  const request = async (path) => {
    requests.push(path);
    if (path.startsWith(RUNS)) {
      const page = Number(path.slice(RUNS.length));
      return { workflow_runs: runs.slice((page - 1) * 100, page * 100) };
    }
    const jobs = /\/runs\/(\d+)\/jobs\?filter=all&per_page=100&page=1$/u.exec(
      path
    );
    if (jobs) {
      const conclusion = Number(jobs[1]) === 10_000 ? 'success' : 'skipped';
      return {
        jobs: [
          { name: 'Publish Android to Google Play internal', conclusion },
          { name: 'Upload iOS to TestFlight', conclusion },
        ],
      };
    }
    if (path.endsWith('/runs/10000/artifacts?per_page=100'))
      return { artifacts: [] };
    throw new Error(`unexpected request ${path}`);
  };
  return { request, requests };
}

const load = (request) =>
  loadRecordedTree({
    repo: 'tutur3u/platform',
    token: 'test-token',
    readTree: (sha) => {
      assert.equal(sha, uploadSha);
      return uploadedTree;
    },
    request,
  });

test('an upload older than a page of review retries is still the baseline', async () => {
  const { request, requests } = history(130);
  const recordedTree = await load(request);
  assert.equal(recordedTree, uploadedTree);
  assert.deepEqual(
    decideStorePublish({ currentTree: uploadedTree, recordedTree }),
    { publish: false, reason: 'unchanged' }
  );
  assert.deepEqual(
    requests.filter((path) => path.startsWith(RUNS)),
    [`${RUNS}1`, `${RUNS}2`]
  );
  // Review retries never reach a store job, so their jobs are not read.
  assert.deepEqual(
    requests.filter((path) => path.includes('/jobs?')),
    [
      '/repos/tutur3u/platform/actions/runs/10000/jobs?filter=all&per_page=100&page=1',
    ]
  );
});

test('a week of review retries does not hide the last upload', async () => {
  // 1,950 retries is about a week of five-minute review retries.
  const { request, requests } = history(1_950);
  assert.equal(await load(request), uploadedTree);
  assert.equal(requests.filter((path) => path.startsWith(RUNS)).length, 20);
});

test('a history deeper than the read bound has no baseline, so a release publishes', async () => {
  const { request, requests } = history(2_100);
  const recordedTree = await load(request);
  assert.equal(recordedTree, null);
  assert.deepEqual(
    decideStorePublish({ currentTree: uploadedTree, recordedTree }),
    { publish: true, reason: 'no-recorded-upload' }
  );
  assert.equal(requests.filter((path) => path.startsWith(RUNS)).length, 20);
});
