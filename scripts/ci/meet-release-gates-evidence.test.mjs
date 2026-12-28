import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import {
  admitCodeql,
  admitMigrations,
  productionMigrationMarker,
} from './meet-release-gates.mjs';
import {
  MARKER_RUN,
  github,
  jobs,
  marker,
  markerStatus,
  repository,
  run,
} from './meet-release-gates-fixture.mjs';

test('EP-3 stops on a newest marker that lacks the recorder provenance', async () => {
  const sha = 'a'.repeat(40);
  const older = 'b'.repeat(40);
  const refusals = {
    creator: { deployment: { creator: { login: 'someone', id: 41898282 } } },
    'creator id': {
      deployment: { creator: { login: 'github-actions[bot]', id: 1 } },
    },
    environment: { deployment: { environment: 'supabase-staging' } },
    ref: { deployment: { ref: 'refs/heads/main' } },
    'payload sha': {
      payload: {
        markerKind: 'deployment',
        refName: 'production',
        workflowName: 'supabase-production.yaml',
        sha: older,
        runId: String(MARKER_RUN),
        runAttempt: '1',
      },
    },
    'run id': {
      payload: {
        markerKind: 'deployment',
        refName: 'production',
        workflowName: 'supabase-production.yaml',
        sha,
      },
    },
    'bot type': {
      deployment: { creator: { login: 'github-actions[bot]', id: 41898282 } },
    },
    'status creator': {
      statuses: [
        markerStatus(0, { creator: { login: 'someone', id: 7, type: 'User' } }),
      ],
    },
    'status log url': {
      statuses: [
        markerStatus(0, {
          log_url: 'https://github.com/tutur3u/platform/actions/runs/1',
        }),
      ],
    },
    'status environment': {
      statuses: [markerStatus(0, { environment: 'supabase-staging' })],
    },
    'status outside the recorder window': {
      statuses: [markerStatus(0, { created_at: '2026-12-08T10:00:30Z' })],
    },
    'deployment outside the recorder window': {
      deployment: { created_at: '2026-12-01T10:00:30Z' },
    },
    'padded run id': {
      payload: {
        markerKind: 'deployment',
        refName: 'production',
        workflowName: 'supabase-production.yaml',
        sha,
        runId: `0${MARKER_RUN}`,
        runAttempt: '1',
      },
    },
    'boolean run attempt': {
      payload: {
        markerKind: 'deployment',
        refName: 'production',
        workflowName: 'supabase-production.yaml',
        sha,
        runId: String(MARKER_RUN),
        runAttempt: true,
      },
    },
    'jobs listing incomplete': { jobsListing: { total_count: 2 } },
    'job from another run': { job: { run_id: 1 } },
    'job from another attempt': { job: { run_attempt: 2 } },
    'feature branch dispatch': {
      runInfo: { event: 'workflow_dispatch', head_branch: 'feature/forged' },
    },
    'feature branch dispatch path': {
      runInfo: {
        event: 'workflow_dispatch',
        head_branch: 'production',
        path: '.github/workflows/supabase-production.yaml@refs/heads/feature/x',
      },
    },
    'pull request run': {
      runInfo: { event: 'pull_request', head_branch: 'main' },
    },
    'workflow run from a feature branch': {
      runInfo: { event: 'workflow_run', head_branch: 'feature/forged' },
    },
    'workflow run with a branch suffix': {
      runInfo: {
        path: '.github/workflows/supabase-production.yaml@refs/heads/feature/x',
      },
    },
    'run workflow': {
      runInfo: { path: '.github/workflows/supabase-staging.yaml' },
    },
    'run repository': {
      runInfo: { head_repository: { full_name: 'fork/platform' } },
    },
    'migration step': {
      steps: [
        {
          name: 'Record successful production migration marker',
          status: 'completed',
          conclusion: 'success',
        },
      ],
    },
    'recorded step': {
      steps: [
        {
          name: 'Deploy migrations to production',
          status: 'completed',
          conclusion: 'success',
        },
        {
          name: 'Record successful production migration marker',
          status: 'completed',
          conclusion: 'failure',
        },
      ],
    },
  };
  for (const [reason, extra] of Object.entries(refusals)) {
    // A genuine older marker below the lookalike must not be used instead.
    const { readJson } = github({
      markers: [marker(sha, extra), marker(older)],
    });
    await assert.rejects(
      productionMigrationMarker(readJson),
      (error) => {
        assert.equal(
          error.guardCode,
          'MEET_RELEASE_MIGRATION_MARKER_UNTRUSTED',
          reason
        );
        assert.equal(error.detail.marker, sha);
        return true;
      },
      reason
    );
  }
  for (const runInfo of [
    {},
    {
      event: 'workflow_dispatch',
      head_branch: 'production',
      path: '.github/workflows/supabase-production.yaml@refs/heads/production',
    },
  ])
    assert.deepEqual(
      await productionMigrationMarker(
        github({ markers: [marker(sha, { runInfo })] }).readJson
      ),
      { id: 100, sha }
    );
});

test('manual main migration markers require the exact first attempt', async () => {
  const sha = 'a'.repeat(40);
  const older = 'b'.repeat(40);
  const path = '.github/workflows/supabase-production.yaml';
  const check = (changes, payload = {}, job = {}) =>
    productionMigrationMarker(
      github({
        markers: [
          marker(sha, {
            payload: {
              markerKind: 'deployment',
              refName: 'production',
              ref: 'refs/heads/main',
              workflowName: 'supabase-production.yaml',
              sha,
              runId: String(MARKER_RUN),
              runAttempt: '1',
              ...payload,
            },
            runInfo: {
              event: 'workflow_dispatch',
              head_branch: 'main',
              head_sha: sha,
              run_attempt: 1,
              path,
              ...changes,
            },
            job,
          }),
          marker(older),
        ],
      }).readJson
    );

  for (const suffix of ['', '@refs/heads/main']) {
    assert.deepEqual(await check({ path: path + suffix }), { id: 100, sha });
  }
  const denied = (error) =>
    error.guardCode === 'MEET_RELEASE_MIGRATION_MARKER_UNTRUSTED' &&
    error.detail.marker === sha &&
    error.detail.reason === 'run';
  for (const change of [
    { head_sha: older },
    { head_sha: undefined },
    { run_attempt: 2 },
    { run_attempt: undefined },
    { head_branch: 'feature/other' },
    { path: path + '@refs/heads/production' },
    { path: path + '@refs/tags/main' },
    { path: '.github/workflows/supabase-staging.yaml' },
    { repository: { full_name: 'fork/platform' } },
    { head_repository: { full_name: 'fork/platform' } },
  ]) {
    await assert.rejects(check(change), denied);
  }
  await assert.rejects(check({}, { ref: 'refs/heads/production' }), denied);
  await assert.rejects(
    check({ run_attempt: 1 }, { runAttempt: '2' }, { run_attempt: 2 }),
    denied
  );
  await assert.rejects(
    check({ run_attempt: 2 }, { runAttempt: '2' }, { run_attempt: 2 }),
    denied
  );
});

test('EP-3 refuses a source behind the marker whose migration was edited or deleted later', async () => {
  const dir = 'apps/database/supabase/migrations';
  for (const [change, accepted] of [
    [{ [`${dir}/002.sql`]: 'edited' }, false],
    [{ [`${dir}/002.sql`]: null }, false],
    [{ [`${dir}/003.sql`]: 'added later' }, true],
    [{ 'apps/meet/a.ts': 'b' }, true],
  ]) {
    const repo = repository();
    try {
      repo.commit('applied', { [`${dir}/001.sql`]: 'a' });
      const source = repo.commit('adds a migration', {
        [`${dir}/002.sql`]: 'b',
      });
      const head = repo.commit('later', change);
      const attempt = admitMigrations({
        source,
        git: repo.git,
        readJson: github({ markers: [marker(head)] }).readJson,
      });
      if (accepted)
        assert.equal((await attempt).relation, 'source-behind-marker');
      else
        await assert.rejects(attempt, (error) => {
          assert.equal(error.guardCode, 'MEET_RELEASE_MIGRATIONS_PENDING');
          assert.deepEqual(error.detail.pending.files, [`${dir}/002.sql`]);
          return true;
        });
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }
});

test('EP-2 needs both analysis steps, bound to the run, in a complete jobs listing', async () => {
  const repo = repository();
  try {
    const source = repo.commit('code', { 'apps/meet/a.ts': 'b' });
    const done = (name) => ({
      name,
      status: 'completed',
      conclusion: 'success',
    });
    const both = [
      done('Perform CodeQL analysis'),
      done('Fail on new high or critical results'),
    ];
    const analyze = (extra = {}) => ({
      name: 'Analyze (actions)',
      conclusion: 'success',
      steps: both,
      ...extra,
    });
    const scope = { name: 'Resolve CodeQL scope', conclusion: 'success' };
    const bad = {
      'severity gate absent': { jobs: [scope, analyze({ steps: [both[0]] })] },
      'severity gate skipped': {
        jobs: [
          scope,
          analyze({
            steps: [both[0], { ...both[1], conclusion: 'skipped' }],
          }),
        ],
      },
      'severity gate failed': {
        jobs: [
          scope,
          analyze({ steps: [both[0], { ...both[1], conclusion: 'failure' }] }),
        ],
      },
      'analysis step absent': {
        jobs: [scope, analyze({ steps: [both[1]] })],
      },
      'duplicate step': {
        jobs: [scope, analyze({ steps: [...both, both[0]] })],
      },
      'another run': { jobs: [scope, analyze({ run_id: 1 })] },
      'another commit': {
        jobs: [scope, analyze({ head_sha: 'f'.repeat(40) })],
      },
      'another attempt': { jobs: [scope, analyze({ run_attempt: 2 })] },
      'job in progress': {
        jobs: [scope, analyze({ status: 'in_progress' })],
      },
      'unknown language': {
        jobs: [scope, analyze({ name: 'Analyze (ruby)' })],
      },
      'duplicate language': { jobs: [scope, analyze(), analyze()] },
      'mixed matrix': {
        jobs: [
          scope,
          analyze(),
          analyze({ name: 'Analyze (python)', conclusion: 'skipped' }),
        ],
      },
      'truncated listing': { total_count: 5, jobs: [scope, analyze()] },
      'scope duplicated': { jobs: [scope, scope, analyze()] },
    };
    for (const [reason, evidence] of Object.entries(bad)) {
      const { readJson } = github({
        codeql: { [source]: { run: run(source), jobs: evidence } },
      });
      await assert.rejects(
        admitCodeql({ source, runId: '1', git: repo.git, readJson }),
        /MEET_RELEASE_CODEQL_MISSING/,
        reason
      );
    }
    const good = github({
      codeql: {
        [source]: {
          run: run(source),
          jobs: {
            jobs: [
              scope,
              analyze(),
              analyze({ name: 'Analyze (javascript-typescript)' }),
            ],
          },
        },
      },
    });
    assert.equal(
      (
        await admitCodeql({
          source,
          runId: '1',
          git: repo.git,
          readJson: good.readJson,
        })
      ).mode,
      'exact'
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 ancestor search ignores foreign runs and spends reads only on allowlisted diffs', async () => {
  const repo = repository();
  try {
    const scanned = repo.commit('scanned', { 'apps/meet/a.ts': 'a' });
    const skipped = [1, 2, 3, 4].map((n) =>
      repo.commit(`docs ${n}`, { 'README.md': String(n) })
    );
    const source = repo.commit('docs', { 'README.md': 'x' });
    const foreign = {
      schedule: { event: 'schedule' },
      'pull request': { event: 'pull_request' },
      fork: { head_repository: { full_name: 'fork/platform' } },
      'other branch': { head_branch: 'feature' },
    };
    const scannedRun = run(scanned, { id: 80_000 });
    const codeql = { [scanned]: { run: scannedRun, jobs: jobs() } };
    // Four nearer docs-only commits whose runs skipped their analysis would
    // exhaust a three-read budget before reaching the scanned ancestor.
    for (const sha of skipped)
      codeql[sha] = { run: run(sha), jobs: jobs('skipped') };
    const foreignRuns = Object.values(foreign).map((extra, index) => ({
      ...run(skipped[index], { id: 800 + index }),
      ...extra,
    }));
    const reader = github({ codeql });
    const readJson = async (url) => {
      const page = await reader.readJson(url);
      if (!url.includes('branch=main')) return page;
      return { workflow_runs: [...foreignRuns, ...page.workflow_runs] };
    };
    const receipt = await admitCodeql({
      source,
      runId: '1',
      git: repo.git,
      readJson,
    });
    assert.equal(receipt.ancestor, scanned);
    assert.equal(receipt.distance, 5);
    const requestedRunIds = reader.requests.map(
      (url) => /\/runs\/(\d+)(?:\/|$)/u.exec(new URL(url).pathname)?.[1]
    );
    assert.ok(requestedRunIds.includes(String(scannedRun.id)));
    for (const { id } of foreignRuns) {
      assert.ok(
        !requestedRunIds.includes(String(id)),
        `foreign run ${id} was read`
      );
    }
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 ancestor search reads at most five runs even when every candidate is allowlisted', async () => {
  const repo = repository();
  try {
    const commits = [];
    for (let n = 1; n <= 7; n += 1)
      commits.push(repo.commit(`docs ${n}`, { 'README.md': String(n) }));
    const source = repo.commit('docs', { 'README.md': 'x' });
    const codeql = {};
    for (const sha of commits)
      codeql[sha] = { run: run(sha), jobs: jobs('skipped') };
    const fake = github({ codeql });
    await assert.rejects(
      admitCodeql({
        source,
        runId: '1',
        git: repo.git,
        readJson: fake.readJson,
      }),
      /MEET_RELEASE_CODEQL_MISSING/
    );
    assert.equal(
      fake.requests.filter((url) => url.includes('/attempts/')).length,
      5
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 requires every language from a full-scope dispatch run on main', async () => {
  const repo = repository();
  try {
    const source = repo.commit('code', { 'apps/meet/a.ts': 'b' });
    const withLanguages = (languages) => ({
      jobs: [
        { name: 'Resolve CodeQL scope', conclusion: 'success' },
        ...languages.map((language) => ({
          name: `Analyze (${language})`,
          conclusion: 'success',
        })),
      ],
    });
    const attempt = (event, languages) =>
      admitCodeql({
        source,
        runId: '1',
        git: repo.git,
        readJson: github({
          codeql: {
            [source]: {
              run: run(source, { event }),
              jobs: withLanguages(languages),
            },
          },
        }).readJson,
      });
    const partial = ['actions', 'javascript-typescript'];
    await assert.rejects(
      attempt('workflow_dispatch', partial),
      /MEET_RELEASE_CODEQL_MISSING/
    );
    assert.equal((await attempt('push', partial)).mode, 'exact');
    assert.equal(
      (await attempt('workflow_dispatch', [...partial, 'python'])).mode,
      'exact'
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});
