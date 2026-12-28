import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import {
  admitMigrations,
  productionMigrationMarker,
} from './meet-release-gates.mjs';
import {
  MARKER_RUN,
  github,
  marker,
  markerStatus,
  repository,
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
