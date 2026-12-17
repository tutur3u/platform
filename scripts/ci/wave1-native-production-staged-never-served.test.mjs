import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { assertInactiveCandidatesSafe } from './wave1-native-candidate.mjs';
import { markerVersionFingerprint } from './wave1-native-history-baseline.mjs';
import {
  assertResolvedVersionsAbsent,
  matchesStagedNeverServedVersion,
  matchesUploadedNotServingVersion,
  resolvedInactiveVersionIds,
  uploadStepName,
} from './wave1-native-production-resolution.mjs';
import { setup, sha } from './wave1-native-production-test-helper.mjs';

// Calendar version #55 was staged by hand at 0% and never served; #54 serves.
const json = (name) =>
  JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'));
const records = json('wave1-native-production-resolutions.json');
const stagedRecords = records.filter(
  (record) => record.outcome === 'staged-never-served'
);
const STAGED = {
  repository: 'tutur3u/platform',
  app: 'calendar',
  worker: 'tuturuuu-calendar',
  sha: '564aa9eb8d509b635a7c717cf125b4b0c29aaa7d',
  digest: 'ca5a49506aacaf801c690b6ef8bc9bd44993f28e12bee7e34433b133e578f97e',
  versionId: 'faa51409-59d8-43b3-9b28-158cdf770184',
  versionNumber: 55,
  stagingDeploymentId: 'bbde130f-c9b9-4ce6-8ceb-cce031b479b5',
  servingVersionId: '258d8dfd-1520-47dd-bbe3-529dc18dca19',
};
const activeDeployment = 'a0000000-0000-4000-8000-000000000057';
const liveSha = 'e'.repeat(40);
const otherId = 'f2222222-2222-4222-8222-222222222222';
const olderId = (number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const entry = (version_id, percentage) => ({ version_id, percentage });
const annotations = () => ({
  'workers/message': STAGED.sha,
  'workers/tag': STAGED.digest,
  'workers/triggered_by': 'version_upload',
});

/** Provider state: 55 versions, #54 serving, one past deployment staging #55. */
function inventory() {
  const versions = Array.from({ length: 53 }, (_, index) => ({
    id: olderId(index + 1),
    number: index + 1,
    annotations: { 'workers/message': 'd'.repeat(40) },
  }));
  versions.push(
    {
      id: STAGED.servingVersionId,
      number: 54,
      annotations: { 'workers/message': liveSha },
    },
    { id: STAGED.versionId, number: 55, annotations: annotations() }
  );
  return {
    versions,
    deployments: [
      { id: activeDeployment, versions: [entry(STAGED.servingVersionId, 100)] },
      {
        id: STAGED.stagingDeploymentId,
        versions: [
          entry(STAGED.versionId, 0),
          entry(STAGED.servingVersionId, 100),
        ],
      },
      {
        id: 'a0000000-0000-4000-8000-000000000054',
        versions: [entry(STAGED.servingVersionId, 100)],
      },
      {
        id: 'a0000000-0000-4000-8000-000000000053',
        versions: [entry(olderId(53), 100)],
      },
    ],
  };
}
const stagedOf = (state) =>
  state.versions.find((version) => version.id === STAGED.versionId);

test('staged-never-served: one reviewed record pins the exact calendar version', () => {
  assert.equal(stagedRecords.length, 1);
  const [record] = stagedRecords;
  for (const [key, value] of Object.entries(STAGED))
    assert.equal(record[key], value, key);
  // No workflow run uploaded it, so the record names no run or receipt.
  assert.deepEqual(
    Object.keys(record).sort(),
    [...Object.keys(STAGED), 'authority', 'evidence', 'outcome'].sort()
  );
});

function matcherFixture() {
  const [resolution] = stagedRecords.map((record) => structuredClone(record));
  const { versions, deployments } = inventory();
  const { repository, app, worker } = STAGED;
  return {
    resolution,
    context: { repository, app, worker, version: versions.at(-1), deployments },
  };
}
const idsOf = ({ version, ...context }) =>
  resolvedInactiveVersionIds({ ...context, versions: [version] });

test('staged-never-served version: the exact hosted version matches', () => {
  const { resolution, context } = matcherFixture();
  assert.equal(matchesStagedNeverServedVersion(resolution, context), true);
  assert.deepEqual([...idsOf(context)], [STAGED.versionId]);
  // The other inactive-version outcome never covers it.
  for (const record of records)
    assert.equal(matchesUploadedNotServingVersion(record, context), false);
});

test('staged-never-served version: UUID case and split order do not matter', () => {
  const { resolution, context } = matcherFixture();
  context.version.id = context.version.id.toUpperCase();
  for (const deployment of context.deployments) {
    deployment.id = deployment.id.toUpperCase();
    deployment.versions.reverse();
    for (const version of deployment.versions)
      version.version_id = version.version_id.toUpperCase();
  }
  assert.equal(matchesStagedNeverServedVersion(resolution, context), true);
  assert.deepEqual([...idsOf(context)], [STAGED.versionId]);
});

// Indexed in the matcher's conjunct order for the mutation harness.
const versionCases = [
  ['outcome', ({ resolution: r }) => (r.outcome = 'uploaded-not-serving')],
  ['repository', ({ context: c }) => (c.repository = 'other/repo')],
  ['app', ({ context: c }) => (c.app = 'finance')],
  ['Worker', ({ context: c }) => (c.worker = 'tuturuuu-finance')],
  [
    'record without a version id',
    ({ resolution: r, context: c }) => {
      delete r.versionId;
      delete c.version.id;
      delete c.deployments[1].versions[0].version_id;
    },
  ],
  [
    'another version id',
    ({ context: c }) => {
      c.version.id = otherId;
      c.deployments[1].versions[0].version_id = otherId;
    },
  ],
  ['another version number', ({ context: c }) => (c.version.number = 56)],
  [
    'non-integer version number',
    ({ resolution: r, context: c }) => {
      r.versionNumber = '55';
      c.version.number = '55';
    },
  ],
  [
    'another source SHA',
    ({ context: c }) =>
      (c.version.annotations['workers/message'] = 'b'.repeat(40)),
  ],
  [
    'another digest',
    ({ context: c }) => (c.version.annotations['workers/tag'] = 'b'.repeat(64)),
  ],
  [
    'another serving version',
    ({ context: c }) => (c.deployments[0].versions = [entry(olderId(53), 100)]),
  ],
  [
    'a repeated staging deployment',
    ({ context: c }) => c.deployments.push(structuredClone(c.deployments[1])),
  ],
  [
    'staging at a non-zero percent',
    ({ context: c }) =>
      (c.deployments[1].versions = [
        entry(STAGED.versionId, 1),
        entry(STAGED.servingVersionId, 99),
      ]),
  ],
  [
    'another deployment naming the version',
    ({ context: c }) =>
      c.deployments[2].versions.push(entry(STAGED.versionId.toUpperCase(), 0)),
  ],
];
for (const [index, [name, mutate]] of versionCases.entries())
  test(`staged-never-served version ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = matcherFixture();
    mutate(p);
    assert.equal(
      matchesStagedNeverServedVersion(p.resolution, p.context),
      false
    );
    if (isDeepStrictEqual(p.resolution, stagedRecords[0]))
      assert.equal(idsOf(p.context).size, 0);
  });

/** Make #55 part of the active deployment at `percentage`. */
const serve = (percentage) => (state) =>
  state.deployments.unshift({
    id: 'a0000000-0000-4000-8000-000000000058',
    versions:
      percentage === 100
        ? [entry(STAGED.versionId, 100)]
        : [
            entry(STAGED.versionId, percentage),
            entry(STAGED.servingVersionId, 100 - percentage),
          ],
  });
const restage = (versions) => (state) =>
  (state.deployments[1].versions = versions);

for (const [name, mutate] of [
  ['serving at 100%', serve(100)],
  ['serving at 50%', serve(50)],
  ['serving at 1%', serve(1)],
  ['staged at 0% in the active deployment', serve(0)],
  [
    'staging deployment active again',
    (c) => c.deployments.unshift(c.deployments.splice(1, 1)[0]),
  ],
  [
    'served at 100% by the staging deployment',
    restage([entry(STAGED.versionId, 100), entry(STAGED.servingVersionId, 0)]),
  ],
  ['staged alone at 0%', restage([entry(STAGED.versionId, 0)])],
  [
    'staged beside another version',
    restage([entry(STAGED.versionId, 0), entry(olderId(53), 100)]),
  ],
  [
    'staged beside a third version',
    restage([
      entry(STAGED.versionId, 0),
      entry(STAGED.servingVersionId, 100),
      entry(olderId(53), 0),
    ]),
  ],
  [
    'staging deployment without it',
    restage([entry(STAGED.servingVersionId, 100)]),
  ],
  ['missing staging deployment', (c) => c.deployments.splice(1, 1)],
  [
    'staging under another deployment id',
    (c) => (c.deployments[1].id = otherId),
  ],
  ['empty deployment history', (c) => (c.deployments = [])],
  ['no deployment history', (c) => delete c.deployments],
  ['deployment without versions', (c) => delete c.deployments[3].versions],
  ['no annotations', (c) => delete c.version.annotations],
])
  test(`staged-never-served version: ${name} refuses`, () => {
    const { resolution, context } = matcherFixture();
    mutate(context);
    assert.equal(matchesStagedNeverServedVersion(resolution, context), false);
    assert.equal(idsOf(context).size, 0);
  });

test('staged-never-served version: the hosted version does not trip the absence guard', () => {
  const { context } = matcherFixture();
  assert.doesNotThrow(() =>
    assertResolvedVersionsAbsent({
      app: 'calendar',
      versions: [context.version],
    })
  );
});

function candidateInput(mutate = () => {}) {
  const state = inventory();
  mutate(state);
  return {
    deployments: state.deployments,
    observedVersions: state.versions,
    matches: [],
    // The next dispatch publishes a newer source than the staged version's.
    sha: 'a'.repeat(40),
    digest: 'c'.repeat(64),
    repository: STAGED.repository,
    app: STAGED.app,
    worker: STAGED.worker,
    rollback: structuredClone(state.deployments[0]),
    activeSha: liveSha,
  };
}
const newerInactive =
  /Unexpected inactive version newer than active deployment/u;
const split = /Active production deployment must serve one version at 100%/u;

test('staged-never-served candidate: the pinned version is admitted', () => {
  assert.deepEqual(assertInactiveCandidatesSafe(candidateInput()), []);
});

// Shared by the candidate gate and the full read-only preflight below.
const refusedStates = [
  [
    'another version id',
    (state) => {
      stagedOf(state).id = otherId;
      state.deployments[1].versions[0].version_id = otherId;
    },
  ],
  ['another number', (state) => (stagedOf(state).number = 56)],
  [
    'another source SHA',
    (state) =>
      (stagedOf(state).annotations['workers/message'] = 'b'.repeat(40)),
  ],
  [
    'another digest',
    (state) => (stagedOf(state).annotations['workers/tag'] = 'b'.repeat(64)),
  ],
  [
    'a second newer inactive version',
    (state) =>
      state.versions.push({
        id: otherId,
        number: 56,
        annotations: annotations(),
      }),
  ],
  ['a missing staging deployment', (state) => state.deployments.splice(1, 1)],
  [
    'a staging deployment at 10%',
    restage([entry(STAGED.versionId, 10), entry(STAGED.servingVersionId, 90)]),
  ],
];
for (const [name, mutate, error] of [
  ...refusedStates,
  ['the version serving half the traffic', serve(50), split],
  ['the version staged at 0% now', serve(0), split],
])
  test(`staged-never-served candidate: ${name} refuses`, () => {
    assert.throws(
      () => assertInactiveCandidatesSafe(candidateInput(mutate)),
      error ?? newerInactive
    );
  });

for (const [name, override, error] of [
  ['another repository', { repository: 'fixture/repo' }],
  ['another app', { app: 'finance' }],
  ['another Worker', { worker: 'tuturuuu-finance' }],
  [
    'the staged source published again',
    { sha: STAGED.sha, digest: STAGED.digest, matches: [STAGED.versionId] },
    /Matching production version must be active at 100% before upload/u,
  ],
])
  test(`staged-never-served candidate: ${name} refuses`, () => {
    assert.throws(
      () => assertInactiveCandidatesSafe({ ...candidateInput(), ...override }),
      error ?? newerInactive
    );
  });

// End-to-end read-only preflight through main(), from the owner baseline.
const pin = json('wave1-native-history-baseline-pins.json').calendar;
const currentRun = 49800000000;
const cutoffRun = 49700000000;
const observedAt = '2026-12-12T00:00:00Z';

function preflight(t, mutate = () => {}) {
  const p = setup(t, { app: 'calendar' });
  p.env.GITHUB_REPOSITORY = STAGED.repository;
  p.env.GITHUB_RUN_ID = String(currentRun);
  delete p.env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  const state = inventory();
  mutate(state);
  p.state.deployments = state.deployments;
  const marker = {
    schema: 1,
    app: STAGED.app,
    worker: STAGED.worker,
    repository: STAGED.repository,
    owner: 'release-owner',
    audit: 'WAVE1-14',
    observedAt,
    cutoffRun,
    cutoffAttempt: 1,
    cutoffSha: 'd'.repeat(40),
    servingSha: liveSha,
  };
  marker.versionFingerprint = markerVersionFingerprint(
    marker,
    STAGED.servingVersionId
  );
  const runOf = (id, extra) => ({
    id,
    path: '.github/workflows/wave1-native-production.yaml',
    event: 'workflow_dispatch',
    head_branch: 'production',
    run_attempt: 1,
    status: 'completed',
    display_title: 'Wave-1 production publication (calendar)',
    updated_at: '2026-12-11T23:59:00Z',
    ...extra,
  });
  const runs = [
    runOf(currentRun, { head_sha: sha, status: 'in_progress' }),
    runOf(cutoffRun, { head_sha: marker.cutoffSha }),
  ];
  const github = (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/git/ref/tags/wave1-baseline/calendar'))
      return {
        ref: 'refs/tags/wave1-baseline/calendar',
        object: { type: 'tag', sha: pin },
      };
    if (pathname.endsWith(`/git/tags/${pin}`))
      return {
        sha: pin,
        tag: 'wave1-baseline/calendar',
        object: { type: 'commit', sha: liveSha },
        tagger: { name: marker.owner, date: observedAt },
        message: JSON.stringify(marker),
      };
    if (pathname.includes('/compare/')) return comparisonFor(url, 'behind');
    if (pathname.endsWith(`/actions/runs/${cutoffRun}`)) return runs[1];
    if (pathname.endsWith('/runs') && pathname.includes('/workflows/')) {
      const listed = pathname.includes('/wave1-native-production.yaml/');
      return {
        total_count: listed ? runs.length : 0,
        workflow_runs: listed && searchParams.get('page') === '1' ? runs : [],
      };
    }
    if (pathname.endsWith('/jobs') && pathname.includes(`/runs/${currentRun}/`))
      return {
        total_count: 1,
        jobs: [
          {
            name: 'publish-calendar',
            run_id: currentRun,
            run_attempt: 1,
            status: 'in_progress',
            conclusion: null,
            steps: [
              {
                name: uploadStepName,
                status: 'queued',
                conclusion: null,
                started_at: null,
              },
            ],
          },
        ],
      };
    if (pathname.endsWith('/jobs')) return { total_count: 0, jobs: [] };
    throw new Error(`Unexpected GitHub read ${pathname}`);
  };
  const fetcher = async (url, options) => {
    if (url.startsWith('https://api.github.com/'))
      return Response.json(github(url));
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
      const version = state.versions.find(({ id }) => id === detail);
      assert.ok(version, `Unexpected version read ${detail}`);
      return Response.json({ success: true, result: version });
    }
    return p.fetcher(url, options);
  };
  return () => p.run({ argv: ['calendar', sha, 'preflight'], fetcher });
}

test('staged-never-served preflight: the next calendar dispatch passes the staged version', async (t) => {
  const result = await preflight(t)();
  assert.equal(result.state, 'preflight');
  assert.equal(result.rollback.id, activeDeployment);
  assert.equal(result.versionId, undefined);
  assert.equal(result.inactiveCandidateIds, undefined);
});

for (const [name, mutate, error] of [
  ...refusedStates,
  // The owner baseline proves #54 serves, so it refuses these states before
  // the candidate gate runs.
  ['the version serving', serve(100), /serving-version-mismatch/u],
  [
    'the version serving half the traffic',
    serve(50),
    /serving-version-mismatch/u,
  ],
])
  test(`staged-never-served preflight: ${name} refuses`, async (t) => {
    await assert.rejects(preflight(t, mutate)(), error ?? newerInactive);
  });
