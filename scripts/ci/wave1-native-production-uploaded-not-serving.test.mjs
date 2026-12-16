import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { assertInactiveCandidatesSafe } from './wave1-native-candidate.mjs';
import { zipReceipt } from './wave1-native-candidate-test-helper.mjs';
import { markerVersionFingerprint } from './wave1-native-history-baseline.mjs';
import { uploadStepName } from './wave1-native-production-history.mjs';
import { setup, sha } from './wave1-native-production-test-helper.mjs';

// Finance run 49722631984 attempt 1 wrote version #21 and failed before it
// recorded it; deployment 63ab6cfd still serves version #20.
const json = (name) =>
  JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'));
const [record] = json('wave1-native-production-resolutions.json').filter(
  (entry) => entry.outcome === 'uploaded-not-serving'
);
const pin = json('wave1-native-history-baseline-pins.json').finance;
const repository = 'tutur3u/platform';
const worker = 'tuturuuu-finance';
const activeId = record.receiptBaselineVersionId;
const activeDeployment = record.receiptBaselineDeploymentId;
const olderDeployment = 'a0000000-0000-4000-8000-000000000019';
const liveSha = 'e'.repeat(40);
const unpinnedId = 'f2222222-2222-4222-8222-222222222222';
const olderId = (number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const orphanAnnotations = () => ({
  'workers/message': record.sha,
  'workers/tag': record.digest,
  'workers/triggered_by': 'version_upload',
});

/** The provider state the desk-acknowledged read saw: 21 versions, #20 serving. */
function inventory() {
  const versions = Array.from({ length: 19 }, (_, index) => ({
    id: olderId(index + 1),
    number: index + 1,
    annotations: { 'workers/message': 'd'.repeat(40) },
  }));
  versions.push(
    { id: activeId, number: 20, annotations: { 'workers/message': liveSha } },
    {
      id: record.versionId,
      number: record.versionNumber,
      annotations: orphanAnnotations(),
    }
  );
  return {
    versions,
    deployments: [
      {
        id: activeDeployment,
        versions: [{ version_id: activeId, percentage: 100 }],
      },
      {
        id: olderDeployment,
        versions: [{ version_id: olderId(19), percentage: 100 }],
      },
    ],
  };
}
const orphanOf = (state) =>
  state.versions.find((version) => version.id === record.versionId);

function candidateInput(mutate = () => {}) {
  const state = inventory();
  mutate(state);
  return {
    deployments: state.deployments,
    observedVersions: state.versions,
    matches: [],
    // The next dispatch publishes a newer source than the orphan's.
    sha: 'a'.repeat(40),
    digest: 'c'.repeat(64),
    repository,
    app: 'finance',
    worker,
    rollback: structuredClone(state.deployments[0]),
    activeSha: liveSha,
  };
}

test('uploaded-not-serving candidate: the pinned orphan is admitted', () => {
  assert.deepEqual(assertInactiveCandidatesSafe(candidateInput()), []);
});

for (const [name, mutate, error] of [
  [
    'an unpinned newer inactive version',
    (state) =>
      state.versions.push({
        id: unpinnedId,
        number: 22,
        annotations: orphanAnnotations(),
      }),
  ],
  [
    'the pinned id with another source SHA',
    (state) =>
      (orphanOf(state).annotations['workers/message'] = 'b'.repeat(40)),
  ],
  [
    'the pinned id with another tag',
    (state) => (orphanOf(state).annotations['workers/tag'] = 'b'.repeat(64)),
  ],
  [
    'the pinned id with another number',
    (state) => (orphanOf(state).number = 22),
  ],
  [
    'the pinned id once deployed',
    (state) =>
      state.deployments[1].versions.push({
        version_id: record.versionId,
        percentage: 0,
      }),
  ],
])
  test(`uploaded-not-serving candidate: ${name} refuses`, () => {
    assert.throws(
      () => assertInactiveCandidatesSafe(candidateInput(mutate)),
      error ?? /Unexpected inactive version newer than active deployment/u
    );
  });

for (const [name, override, error] of [
  ['another repository', { repository: 'fixture/repo' }],
  ['another app', { app: 'mail' }],
  ['another Worker', { worker: 'tuturuuu-mail' }],
  [
    'the orphan source published again',
    {
      sha: record.sha,
      digest: record.digest,
      matches: [record.versionId],
    },
    /Matching production version must be active at 100% before upload/u,
  ],
])
  test(`uploaded-not-serving candidate: ${name} refuses`, () => {
    assert.throws(
      () => assertInactiveCandidatesSafe({ ...candidateInput(), ...override }),
      error ?? /Unexpected inactive version newer than active deployment/u
    );
  });

test('uploaded-not-serving candidate: a serving orphan leaves nothing newer to admit', () => {
  const input = candidateInput((state) => {
    state.deployments.unshift({
      id: 'a0000000-0000-4000-8000-000000000022',
      versions: [{ version_id: record.versionId, percentage: 100 }],
    });
  });
  // No version is newer than the serving one, so no exemption is used; the
  // history walk refuses this state instead (see the preflight below).
  assert.deepEqual(assertInactiveCandidatesSafe(input), []);
});

// End-to-end read-only preflight through main(): the owner-baseline walk
// meets the orphan's pending receipt, then the candidate check meets #21.
const currentRun = 49722640000;
const cutoffRun = 49722600000;
const dispatchPath = '.github/workflows/wave1-native-production.yaml';
const observedAt = '2026-12-01T00:00:00Z';
const runOf = (id, extra) => ({
  id,
  path: dispatchPath,
  event: 'workflow_dispatch',
  head_branch: 'production',
  run_attempt: 1,
  status: 'completed',
  display_title: 'Wave-1 production publication (finance)',
  updated_at: '2026-11-30T23:59:00Z',
  ...extra,
});

function preflight(t, mutate = () => {}) {
  const p = setup(t, { app: 'finance' });
  p.env.GITHUB_REPOSITORY = repository;
  p.env.GITHUB_RUN_ID = String(currentRun);
  delete p.env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  const state = {
    ...inventory(),
    receipt: {
      schema: 2,
      app: 'finance',
      worker,
      sha: record.sha,
      runId: record.runId,
      runAttempt: record.runAttempt,
      state: 'pending',
      digest: record.digest,
      versionRecorded: false,
      rollbackFingerprint:
        '748611c9fefba49d48034ef9f1e899f5488f367966f9fc3fb515a8b7cc58286c',
    },
    githubReads: [],
  };
  mutate(state);
  p.state.deployments = state.deployments;
  const marker = {
    schema: 1,
    app: 'finance',
    worker,
    repository,
    owner: 'release-owner',
    audit: 'WAVE1-14',
    observedAt,
    cutoffRun,
    cutoffAttempt: 1,
    cutoffSha: 'd'.repeat(40),
    servingSha: liveSha,
  };
  marker.versionFingerprint = markerVersionFingerprint(marker, activeId);
  const runs = [
    runOf(currentRun, { head_sha: sha, status: 'in_progress' }),
    runOf(Number(record.runId), { head_sha: record.sha }),
    runOf(cutoffRun, { head_sha: marker.cutoffSha }),
  ];
  const upload = (conclusion) => ({
    name: uploadStepName,
    status: conclusion ? 'completed' : 'queued',
    conclusion,
    started_at: conclusion ? '2026-12-16T05:05:00Z' : null,
  });
  const github = (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/git/ref/tags/wave1-baseline/finance'))
      return {
        ref: 'refs/tags/wave1-baseline/finance',
        object: { type: 'tag', sha: pin },
      };
    if (pathname.endsWith(`/git/tags/${pin}`))
      return {
        sha: pin,
        tag: 'wave1-baseline/finance',
        object: { type: 'commit', sha: liveSha },
        tagger: { name: marker.owner, date: observedAt },
        message: JSON.stringify(marker),
      };
    if (pathname.includes('/compare/')) return comparisonFor(url, 'behind');
    if (pathname.endsWith(`/actions/runs/${cutoffRun}`)) return runs[2];
    if (pathname.endsWith('/runs') && pathname.includes('/workflows/')) {
      const listed =
        pathname.includes('/wave1-native-production.yaml/') &&
        searchParams.get('page') === '1'
          ? runs
          : [];
      return {
        total_count: pathname.includes('/wave1-native-production.yaml/')
          ? runs.length
          : 0,
        workflow_runs: listed,
      };
    }
    if (pathname.endsWith('/jobs')) {
      const id = Number(/\/runs\/(\d+)\//u.exec(pathname)[1]);
      const job = (status, conclusion) => ({
        name: 'publish-finance',
        run_id: id,
        run_attempt: 1,
        status,
        conclusion,
        steps: [upload(conclusion)],
      });
      const jobs =
        id === currentRun
          ? [job('in_progress', null)]
          : id === Number(record.runId)
            ? [job('completed', 'failure')]
            : [];
      return { total_count: jobs.length, jobs };
    }
    if (pathname.endsWith(`/runs/${record.runId}/artifacts`))
      return {
        total_count: 1,
        artifacts: [
          {
            id: 77,
            expired: false,
            name: `wave1-finance-production-publication-${record.sha}-${record.runId}-${record.runAttempt}`,
          },
        ],
      };
    throw new Error(`Unexpected GitHub read ${pathname}`);
  };
  const fetcher = async (url, options) => {
    if (url.startsWith('https://api.github.com/')) {
      state.githubReads.push(url);
      if (url.endsWith('/artifacts/77/zip'))
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://fixture.blob.core.windows.net/receipt.zip',
          },
        });
      return Response.json(github(url));
    }
    if (url === 'https://fixture.blob.core.windows.net/receipt.zip')
      return new Response(zipReceipt('finance', state.receipt));
    if (url.includes('/versions?per_page=100')) {
      const page = Number(/[?&]page=(\d+)/u.exec(url)?.[1] ?? 1);
      const items = page === 1 ? state.versions.map(({ id }) => ({ id })) : [];
      return Response.json({
        success: true,
        result: { items },
        result_info: {
          page,
          per_page: 100,
          count: items.length,
          total_count: state.versions.length,
          total_pages: 1,
        },
      });
    }
    const detail = /\/versions\/([0-9a-f-]+)$/u.exec(url)?.[1];
    if (detail) {
      const version = state.versions.find((entry) => entry.id === detail);
      assert.ok(version, `Unexpected version read ${detail}`);
      return Response.json({ success: true, result: version });
    }
    return p.fetcher(url, options);
  };
  return {
    state,
    run: () => p.run({ argv: ['finance', sha, 'preflight'], fetcher }),
  };
}

test('uploaded-not-serving preflight: the next finance dispatch passes the orphan', async (t) => {
  const f = preflight(t);
  const result = await f.run();
  assert.equal(result.state, 'preflight');
  assert.equal(result.rollback.id, activeDeployment);
  assert.equal(result.inactiveCandidateIds, undefined);
  assert.ok(
    f.state.githubReads.some((url) => url.endsWith('/artifacts/77/zip')),
    'the walk read the orphan receipt'
  );
});

for (const [name, mutate, error] of [
  [
    'an unpinned newer inactive version',
    (state) =>
      state.versions.push({
        id: unpinnedId,
        number: 22,
        annotations: orphanAnnotations(),
      }),
    /Unexpected inactive version newer than active deployment/u,
  ],
  [
    'the pinned id with another number',
    (state) => (orphanOf(state).number = 22),
    /Unexpected inactive version newer than active deployment/u,
  ],
  [
    'a receipt with another digest',
    (state) => (state.receipt.digest = 'b'.repeat(64)),
    /Earlier upload is not accepted; never replay/u,
  ],
  [
    'a receipt that recorded its version',
    (state) => (state.receipt.versionRecorded = true),
    /Earlier upload is not accepted; never replay/u,
  ],
  [
    'the orphan serving',
    (state) => {
      state.deployments.unshift({
        id: 'a0000000-0000-4000-8000-000000000022',
        versions: [{ version_id: record.versionId, percentage: 100 }],
      });
    },
    /Earlier upload is not accepted; never replay/u,
  ],
  [
    // #21 is never a rollback target: a deployment that once served it and
    // was rolled back still disqualifies the pinned orphan.
    'the orphan in an earlier deployment',
    (state) => {
      const [active, ...earlier] = state.deployments;
      state.deployments = [
        active,
        {
          id: 'a0000000-0000-4000-8000-000000000021',
          versions: [{ version_id: record.versionId, percentage: 100 }],
        },
        ...earlier,
      ];
    },
    /Unexpected inactive version newer than active deployment/u,
  ],
])
  test(`uploaded-not-serving preflight: ${name} refuses`, async (t) => {
    const f = preflight(t, mutate);
    await assert.rejects(f.run(), error);
  });
