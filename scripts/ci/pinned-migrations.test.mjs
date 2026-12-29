import assert from 'node:assert/strict';
import test from 'node:test';
import { productionMigrationMarker } from './meet-release-gates.mjs';
import {
  API,
  github,
  marker,
  MARKER_RUN,
} from './meet-release-gates-fixture.mjs';
import { requireMigrationTree } from './pinned-migrations.mjs';

const source = 'a'.repeat(40);
const applied = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const directory = `${API}/contents/apps/database/supabase`;
const entry = (sha, id = tree) => ({
  type: 'dir',
  name: 'migrations',
  path: 'apps/database/supabase/migrations',
  sha: id,
  url: `${directory}/migrations?ref=${sha}`,
  git_url: `${API}/git/trees/${id}`,
});

// Feed the synchronous publisher the same GitHub records as Meet. Collect
// fixture data independently of the publisher's choice of marker and URLs.
async function fixture(markers = [marker(applied)]) {
  const { readJson } = github({ markers });
  const responses = new Map();
  const requests = [];
  const load = async (path) => {
    const url = `${API}/${path}`;
    responses.set(url, await readJson(url));
  };
  await load('deployments?environment=supabase-production&per_page=100');
  for (const index of markers.keys()) {
    await load(`deployments/${100 + index}/statuses`);
    await load(`actions/runs/${MARKER_RUN + index}`);
    await load(
      `actions/runs/${MARKER_RUN + index}/attempts/1/jobs?per_page=100`
    );
  }
  for (const sha of [source, applied])
    responses.set(`${directory}?ref=${sha}`, [entry(sha)]);
  const gh = (args) => {
    assert.equal(args.length, 2);
    assert.equal(args[0], 'api');
    const url = `https://api.github.com/${args[1]}`;
    assert(responses.has(url), `Unexpected read: ${url}`);
    requests.push(url);
    return responses.get(url);
  };
  return { gh, requests, responses };
}

test('a different code commit can ship with the exact confirmed migration tree', async () => {
  const markers = [marker(applied)];
  const { gh, requests } = await fixture(markers);
  assert.equal(requireMigrationTree({ source, gh }), tree);
  const meet = github({ markers });
  assert.equal((await productionMigrationMarker(meet.readJson)).sha, applied);
  assert.deepEqual(requests, [
    `${directory}?ref=${source}`,
    ...meet.requests,
    `${directory}?ref=${applied}`,
  ]);
});

test('a same-commit marker still needs both production steps and the recorder window', async () => {
  const { gh, requests } = await fixture([marker(source)]);
  assert.equal(requireMigrationTree({ source, gh }), tree);
  assert.equal(requests.filter((url) => url.startsWith(directory)).length, 1);
  for (const invalid of [
    { steps: [] },
    { job: { run_attempt: 2 } },
    { jobsListing: { total_count: 2 } },
    { runInfo: { event: 'pull_request' } },
    { deployment: { created_at: '2026-12-08T00:00:00Z' } },
    { deployment: { creator: { login: 'untrusted' } } },
  ]) {
    const bad = await fixture([marker(source, invalid), marker(applied)]);
    assert.throws(
      () => requireMigrationTree({ source, gh: bad.gh }),
      /MEET_RELEASE_MIGRATION_MARKER_UNTRUSTED/
    );
    assert(!bad.requests.includes(`${API}/deployments/101/statuses`));
  }
});

test('missing or unsuccessful markers and unavailable reads stop publication', async () => {
  for (const markers of [
    [],
    [marker(source, { statuses: [{ state: 'failure' }] })],
  ]) {
    const { gh } = await fixture(markers);
    assert.throws(() => requireMigrationTree({ source, gh }), /MARKER_MISSING/);
  }
  assert.throws(
    () =>
      requireMigrationTree({
        source,
        gh: () => {
          throw new Error('offline');
        },
      }),
    /offline/
  );
});

test('rejects different trees even when the source is older than production', async () => {
  const { gh, responses } = await fixture();
  responses.set(`${directory}?ref=${applied}`, [
    entry(applied, 'd'.repeat(40)),
  ]);
  assert.throws(
    () => requireMigrationTree({ source, gh }),
    /migrations differ/
  );
});

test('requires an unambiguous directory bound to each exact commit and tree', async () => {
  for (const sha of [source, applied]) {
    const valid = entry(sha);
    for (const invalid of [
      null,
      [],
      [valid, valid],
      [{ ...valid, type: 'symlink' }],
      [{ ...valid, path: 'other/migrations' }],
      [{ ...valid, url: `${directory}/migrations?ref=main` }],
      [{ ...valid, git_url: `${API}/git/trees/${source}` }],
      [entry(sha, 'short')],
      Array(1000).fill(valid),
    ]) {
      const { gh, responses } = await fixture();
      responses.set(`${directory}?ref=${sha}`, invalid);
      assert.throws(
        () => requireMigrationTree({ source, gh }),
        assert.AssertionError
      );
    }
  }
  let reads = 0;
  assert.throws(() =>
    requireMigrationTree({ source: 'main', gh: () => reads++ })
  );
  assert.equal(reads, 0);
});
