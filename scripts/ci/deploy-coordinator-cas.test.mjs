import assert from 'node:assert/strict';
import test from 'node:test';
import { pin } from '../../apps/deploy-coordinator/scripts/publication-recovery.mjs';
import { buildCasProof } from './deploy-coordinator-cas.mjs';
import { begin } from './deploy-coordinator-client.mjs';

const S1 = 'a'.repeat(40);
const S2 = 'b'.repeat(40);
const S3 = 'c'.repeat(40);
const DEP_ID = '11111111-1111-4111-8111-111111111111';
const VER_ID = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';

const comparePayload = (base, status, ahead = 0, behind = 0) => ({
  status,
  ahead_by: ahead,
  behind_by: behind,
  total_commits: ahead,
  base_commit: { sha: base },
  merge_base_commit: { sha: base },
  commits: [],
  files: [],
});

test('buildCasProof builds ahead, identical, and initial CAS payloads and refuses downgrades or invalid SHAs', async () => {
  const config = { environment: 'production', candidateSha: S2 };
  const ghAhead = ([, path]) => {
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`
    ) {
      return comparePayload(S1, 'ahead', 1);
    }
    throw new Error(`Unexpected gh path ${path}`);
  };

  assert.equal(
    await buildCasProof({ env: {}, config, gh: ghAhead }),
    undefined
  );
  assert.equal(
    await buildCasProof({
      env: { OBSERVED_CURRENT_SHA: S1 },
      config: { environment: 'staging', candidateSha: S2 },
      gh: ghAhead,
    }),
    undefined
  );
  assert.deepEqual(
    await buildCasProof({
      env: { OBSERVED_CURRENT_SHA: S1 },
      config,
      gh: ghAhead,
    }),
    {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    }
  );
  assert.deepEqual(
    await buildCasProof({
      env: { OBSERVED_CURRENT_SHA: S2 },
      config,
      gh: () => {
        throw new Error('identical should not call GitHub');
      },
    }),
    {
      observedCurrentSha: S2,
      ancestryProof: { baseSha: S2, headSha: S2, status: 'identical' },
    }
  );
  assert.deepEqual(
    await buildCasProof({
      env: { DC_CAS_INITIAL: 'true' },
      config,
      gh: ghAhead,
    }),
    { observedCurrentSha: null }
  );

  // DC_ENFORCE_CAS reads /ready from the coordinator and fails closed on API error.
  assert.deepEqual(
    await buildCasProof({
      env: { DC_ENFORCE_CAS: 'true' },
      config,
      readReady: async () => ({
        ok: true,
        status: 200,
        body: { currentSha: S1 },
      }),
      gh: ghAhead,
    }),
    {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    }
  );
  await assert.rejects(
    () =>
      buildCasProof({
        env: { DC_ENFORCE_CAS: 'true' },
        config,
        readReady: async () => ({
          ok: false,
          status: 503,
          body: { error: 'DOWN' },
        }),
        gh: ghAhead,
      }),
    /CAS \/ready lookup failed/u
  );
  await assert.rejects(
    () =>
      buildCasProof({
        env: { OBSERVED_CURRENT_SHA: 'not-a-sha' },
        config,
        gh: ghAhead,
      }),
    /OBSERVED_CURRENT_SHA must be a 40-hex SHA/u
  );
  await assert.rejects(
    () =>
      buildCasProof({
        env: { OBSERVED_CURRENT_SHA: S3 },
        config,
        gh: () => comparePayload(S3, 'behind', 0, 1),
      }),
    /A newer release is already current/u
  );
});

test('begin sends CAS payload on create and claim and skips/blocks on STALE_LIVE_SHA', async () => {
  const posts = [];
  const cas = {
    observedCurrentSha: S1,
    ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
  };
  await assert.rejects(
    () =>
      begin(
        {
          config: {
            mode: 'enforce',
            origin: 'https://deploy.tuturuuu.com',
            project: 'tools',
            environment: 'production',
            plan: null,
            workerId: 'w1',
            maxWaitMs: 5_000,
          },
          casProof: async () => cas,
          post: async (path, body) => {
            posts.push({ path, body });
            if (path === '/deployments') {
              return {
                ok: true,
                status: 201,
                body: { deployment: { id: DEP_ID, status: 'queued' } },
              };
            }
            if (path === `/deployments/${DEP_ID}/claim`) {
              return {
                ok: false,
                status: 409,
                body: { error: 'STALE_GRANT', message: 'STALE_LIVE_SHA' },
              };
            }
            return { ok: true, status: 200, body: { status: 'skipped' } };
          },
          log: () => {},
        },
        {
          now: () => 1_000,
          sleep: async () => {},
          startHeartbeat: async () => {},
          writeState: () => {},
        }
      ),
    /STALE_LIVE_SHA/u
  );
  assert.equal(posts[0].path, '/deployments');
  assert.equal(posts[0].body.observedCurrentSha, S1);
  assert.deepEqual(posts[0].body.ancestryProof, cas.ancestryProof);
  assert.equal(posts[1].path, `/deployments/${DEP_ID}/claim`);
  assert.equal(posts[1].body.observedCurrentSha, S1);
  assert.equal(posts[2].path, `/deployments/${DEP_ID}/skip`);
  assert.equal(posts[2].body.reason, 'STALE_LIVE_SHA');
});

test('deploy-coordinator publication-recovery pin accepts release tag for deploy-coordinator and rejects mismatches', () => {
  const before = {
    accountId: ACCOUNT,
    worker: 'tuturuuu-deploy-coordinator',
    stage: 'target',
    rollback: [
      { id: DEP_ID, versions: [{ version_id: VER_ID, percentage: 100 }] },
    ],
  };
  const tagRef = `refs/tags/release/deploy-coordinator/${S2.slice(0, 12)}`;
  const baseEnv = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: tagRef,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@${tagRef}`,
    GITHUB_SHA: S2,
    GITHUB_RUN_ID: '123456',
    GITHUB_RUN_ATTEMPT: '1',
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    PREVIOUS_DEPLOYMENT_ID: DEP_ID,
    PREVIOUS_VERSION_ID: VER_ID,
  };
  const pinned = pin(baseEnv, before);
  assert.equal(pinned.sha, S2);
  assert.equal(pinned.previous.deployment, DEP_ID);
  assert.equal(pinned.previous.version, VER_ID);

  // Wrong app scope tag is rejected.
  const wrongScopeRef = `refs/tags/release/tasks/${S2.slice(0, 12)}`;
  assert.throws(
    () =>
      pin(
        {
          ...baseEnv,
          GITHUB_REF: wrongScopeRef,
          GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@${wrongScopeRef}`,
        },
        before
      ),
    /refs\/tags\/release\/deploy-coordinator/u
  );

  // Mismatched sha12 prefix is rejected.
  const wrongShaRef = `refs/tags/release/deploy-coordinator/${S1.slice(0, 12)}`;
  assert.throws(
    () =>
      pin(
        {
          ...baseEnv,
          GITHUB_REF: wrongShaRef,
          GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@${wrongShaRef}`,
        },
        before
      ),
    /Release tag SHA prefix differs from GITHUB_SHA/u
  );

  // Attempt 2 remains rejected.
  assert.throws(
    () => pin({ ...baseEnv, GITHUB_RUN_ATTEMPT: '2' }, before),
    /AssertionError/u
  );
});
