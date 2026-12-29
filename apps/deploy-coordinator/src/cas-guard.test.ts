import { beforeAll, describe, expect, it } from 'vitest';
import { EnvironmentCore } from './core';
import { runOperation } from './environment-service';
import {
  resetReachabilityCacheForTests,
  verifyCommitDescendsFrom,
} from './github-reachability';
import { handle, type RouterEnv } from './http';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';
import type { CasProof, CreateInput } from './types';

const S1 = 'a'.repeat(40);
const S2 = 'b'.repeat(40);
const S3 = 'c'.repeat(40);

function makeCore(project = 'tools') {
  const store = new MemoryStore();
  let seq = 0;
  const core = new EnvironmentCore(
    store,
    project,
    'production',
    () => `id-${++seq}`
  );
  return { store, core };
}

function createInput(sha: string, runId: number, cas?: CasProof): CreateInput {
  return {
    project: 'tools',
    environment: 'production',
    lane: 'default',
    kind: 'deploy',
    sha,
    ref: `refs/tags/release/tools/${sha.slice(0, 12)}`,
    plan: null,
    sourceDeploymentId: null,
    artifact: null,
    logsUrl: `https://github.com/tutur3u/platform/actions/runs/${runId}/attempts/1`,
    actor: 'github:bot',
    runId,
    idempotencyKey: `ci:${runId}:1:default`,
    bodyDigest: `digest-${runId}-${sha}`,
    ...(cas && { cas }),
  };
}

describe('app release tags', () => {
  it.each(['admin', 'track', 'contacts', 'learn', 'teach', 'inventory'])(
    'requires a known live ancestor for %s',
    (project) => {
      const { core } = makeCore(project);
      const input = {
        ...createInput(S2, 11),
        project,
        ref: 'refs/tags/release/' + project + '/' + S2.slice(0, 12),
      };
      for (const cas of [
        undefined,
        { observedCurrentSha: null },
        { observedCurrentSha: S2 },
      ]) {
        expect(() => core.create({ ...input, cas }, 1000)).toThrow(
          /distinct live source/
        );
      }
      expect(() =>
        core.create({ ...input, cas: { observedCurrentSha: S1 } }, 1000)
      ).toThrow(/STALE_LIVE_SHA/);
    }
  );
  it('refuses a changed live source under the lease while retaining recovery', () => {
    const { core, store } = makeCore('admin');
    const first = core.create(
      { ...createInput(S1, 10), project: 'admin', ref: 'refs/heads/main' },
      1000
    ).deployment;
    const grant = core.claim(first.id, 'first', 10, 1100);
    if (grant.decision !== 'granted') throw new Error('expected grant');
    core.complete(
      first.id,
      {
        grant: grant.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      10,
      1200
    );
    const cas: CasProof = {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    };
    const next = core.create(
      {
        ...createInput(S2, 11, cas),
        project: 'admin',
        ref: 'refs/tags/release/admin/' + S2.slice(0, 12),
      },
      1300
    ).deployment;
    const held = core.claim(next.id, 'next', 11, 1400, undefined, cas);
    if (held.decision !== 'granted') throw new Error('expected grant');
    const check = () =>
      core.check(next.id, held.grant, 11, 1500, { requireLatest: true });
    expect(check).not.toThrow();
    store.writeDeployment({ ...core.get(first.id), sha: S3 });
    expect(check).toThrow(/STALE_LIVE_SHA/);
    expect(() => core.check(next.id, held.grant, 11, 1500)).not.toThrow();
  });
});

describe('atomic DO compare-and-set (observedCurrentSha + monotonic ancestry)', () => {
  it('grants first deploy with observedCurrentSha=null and forward descendant deploy', () => {
    const { core } = makeCore('tools');
    const first = core.create(
      createInput(S1, 100, { observedCurrentSha: null }),
      1_000
    );
    const g1 = core.claim(first.deployment.id, 'w1', 100, 1_100, undefined, {
      observedCurrentSha: null,
    });
    expect(g1.decision).toBe('granted');
    if (g1.decision !== 'granted') return;
    core.complete(
      first.deployment.id,
      {
        grant: g1.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      100,
      1_200
    );

    const forwardCas: CasProof = {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    };
    const second = core.create(createInput(S2, 101, forwardCas), 2_000);
    const g2 = core.claim(
      second.deployment.id,
      'w2',
      101,
      2_100,
      undefined,
      forwardCas
    );
    expect(g2.decision).toBe('granted');
  });

  it('atomically refuses a concurrent race where two runs observed S1 and winner committed S2', () => {
    const { core } = makeCore('finance');
    // Seed S1 as live
    const d1 = core.create(createInput(S1, 10), 1_000).deployment;
    const c1 = core.claim(d1.id, 'w1', 10, 1_100);
    if (c1.decision !== 'granted') throw new Error('expected grant');
    core.complete(
      d1.id,
      {
        grant: c1.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      10,
      1_200
    );

    // Winner (run 11, S2) and racer (run 12, older SHA S3) both observed S1 before dispatch.
    const cas2: CasProof = {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    };
    const d2 = core.create(createInput(S2, 11, cas2), 2_000).deployment;
    const c2 = core.claim(d2.id, 'w2', 11, 2_100, undefined, cas2);
    expect(c2.decision).toBe('granted');
    if (c2.decision !== 'granted') return;

    // Racer queues while d2 is publishing (even with higher runId=12!).
    const casRace: CasProof = {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S3, status: 'ahead' },
    };
    const d3 = core.create(createInput(S3, 12, casRace), 2_200).deployment;
    const waitDecision = core.claim(d3.id, 'w3', 12, 2_300, undefined, casRace);
    expect(waitDecision.decision).toBe('wait');

    // Winner completes, advancing currentSha to S2.
    core.complete(
      d2.id,
      {
        grant: c2.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      11,
      2_400
    );

    // Racer retries claim with stale observedCurrentSha=S1 -> atomically refused!
    expect(() =>
      core.claim(d3.id, 'w3', 12, 2_500, undefined, casRace)
    ).toThrow(/STALE_LIVE_SHA/);

    // Omitting cas on claim cannot bypass the create-time CAS persisted on the deployment.
    expect(() => core.claim(d3.id, 'w3', 12, 2_500)).toThrow(/STALE_LIVE_SHA/);

    // Sending a different cas on claim than create is refused.
    expect(() =>
      core.claim(d3.id, 'w3', 12, 2_500, undefined, {
        observedCurrentSha: S2,
        ancestryProof: { baseSha: S2, headSha: S3, status: 'ahead' },
      })
    ).toThrow(/CAS_PROOF_MISMATCH/);
  });

  it('refuses older or non-descendant SHA even with a higher runId', () => {
    const { core } = makeCore('tasks');
    const d1 = core.create(createInput(S2, 50), 1_000).deployment;
    const c1 = core.claim(d1.id, 'w1', 50, 1_100);
    if (c1.decision !== 'granted') throw new Error('expected grant');
    core.complete(
      d1.id,
      {
        grant: c1.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      50,
      1_200
    );

    // Run 99 (higher runId) tries to deploy S1 without a valid ahead proof from S2 -> refused!
    expect(() =>
      core.create(createInput(S1, 99, { observedCurrentSha: S2 }), 2_000)
    ).toThrow(/NOT_DESCENDANT/);

    // Run 100 claims observedCurrentSha=null when S2 is already live -> refused!
    expect(() =>
      core.create(createInput(S3, 100, { observedCurrentSha: null }), 2_100)
    ).toThrow(/STALE_LIVE_SHA/);

    // Mismatched ancestry proof headSha -> refused!
    expect(() =>
      core.create(
        createInput(S1, 101, {
          observedCurrentSha: S2,
          ancestryProof: { baseSha: S2, headSha: S3, status: 'ahead' },
        }),
        2_200
      )
    ).toThrow(/NOT_DESCENDANT/);
  });

  it('allows idempotent redeploy of the exact current SHA', () => {
    const { core } = makeCore('mastermind');
    const d1 = core.create(createInput(S2, 50), 1_000).deployment;
    const c1 = core.claim(d1.id, 'w1', 50, 1_100);
    if (c1.decision !== 'granted') throw new Error('expected grant');
    core.complete(
      d1.id,
      {
        grant: c1.grant,
        outcome: 'succeeded',
        url: null,
        artifact: null,
        failureReason: null,
      },
      50,
      1_200
    );

    const sameCas: CasProof = {
      observedCurrentSha: S2,
      ancestryProof: { baseSha: S2, headSha: S2, status: 'identical' },
    };
    const d2 = core.create(createInput(S2, 51, sameCas), 2_000).deployment;
    const c2 = core.claim(d2.id, 'w2', 51, 2_100, undefined, sameCas);
    expect(c2.decision).toBe('granted');
  });
});

describe('HTTP /ready + server-side CAS ancestry verification', () => {
  let signer: Awaited<ReturnType<typeof githubSigner>>;
  beforeAll(async () => {
    signer = await githubSigner();
  });

  it('serves /ready to internal production projects and refuses spoofed ancestryProof server-side', async () => {
    const stores = new Map<string, MemoryStore>();
    let allowDescendant = true;
    const env: RouterEnv = {
      enabled: true,
      ciEnabled: false,
      mainFollowEnabled: true,
      audience: AUDIENCE,
      repositoryId: REPOSITORY_ID,
      operatorToken: undefined,
      keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
      now: Date.now,
      verifyMainReachability: async () => ({ ok: true }),
      verifyCasAncestry: async () =>
        allowDescendant
          ? { ok: true }
          : { ok: false, reason: 'NOT_DESCENDANT' },
      mainFollowCall: async () => ({
        ok: true,
        value: { ok: true, state: 'confirmed' },
      }),
      call: async (name, context, operation) => {
        if (!stores.has(name)) stores.set(name, new MemoryStore());
        return runOperation(
          stores.get(name)!,
          (work) => work(),
          context,
          operation,
          Date.now(),
          () => crypto.randomUUID()
        );
      },
      ciCall: async () => {
        throw new Error('unused');
      },
    };

    const tokenFor = (sha: string, runId: string) =>
      signer.sign({
        aud: AUDIENCE,
        repository_id: REPOSITORY_ID,
        repository: 'tutur3u/platform',
        event_name: 'workflow_dispatch',
        ref: `refs/tags/release/tasks/${sha.slice(0, 12)}`,
        sha,
        run_id: runId,
        run_attempt: '1',
        actor: 'bot',
        environment: 'tasks-production',
        workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@refs/tags/release/tasks/${sha.slice(0, 12)}`,
        job_workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@refs/tags/release/tasks/${sha.slice(0, 12)}`,
      });

    const json = (r: Response) => r.json() as Promise<Record<string, any>>;
    const t1 = await tokenFor(S1, '101');
    const ready0 = await handle(
      new Request(
        'https://coordinator.test/v1/projects/tasks/environments/production/ready',
        { headers: { Authorization: `Bearer ${t1}` } }
      ),
      env
    );
    expect(ready0.status).toBe(200);
    expect((await json(ready0)).currentSha).toBeNull();

    // Seed S1 as live
    const created1 = await handle(
      new Request(
        'https://coordinator.test/v1/projects/tasks/environments/production/deployments',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${t1}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ observedCurrentSha: null }),
        }
      ),
      env
    );
    expect(created1.status).toBe(200);
    const id1 = (await json(created1)).deployment.id as string;
    const claimed1 = await handle(
      new Request(
        `https://coordinator.test/v1/projects/tasks/environments/production/deployments/${id1}/claim`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${t1}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ workerId: 'w1', observedCurrentSha: null }),
        }
      ),
      env
    );
    const grant1 = (await json(claimed1)).grant;
    await handle(
      new Request(
        `https://coordinator.test/v1/projects/tasks/environments/production/deployments/${id1}/complete`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${t1}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            grant: { attemptId: grant1.attemptId, epoch: grant1.epoch },
            outcome: 'succeeded',
            url: null,
            artifact: null,
            failureReason: null,
          }),
        }
      ),
      env
    );

    const ready1 = await handle(
      new Request(
        'https://coordinator.test/v1/projects/tasks/environments/production/ready',
        { headers: { Authorization: `Bearer ${t1}` } }
      ),
      env
    );
    expect((await json(ready1)).currentSha).toBe(S1);

    // Spoofed ahead proof rejected server-side with 403 NOT_DESCENDANT
    allowDescendant = false;
    const t2 = await tokenFor(S2, '102');
    const spoofed = await handle(
      new Request(
        'https://coordinator.test/v1/projects/tasks/environments/production/deployments',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${t2}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            observedCurrentSha: S1,
            ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
          }),
        }
      ),
      env
    );
    expect(spoofed.status).toBe(403);
    expect((await json(spoofed)).error).toBe('NOT_DESCENDANT');

    // Valid descendant passes server-side check, then stale observation gets 409 STALE_GRANT
    allowDescendant = true;
    const stale = await handle(
      new Request(
        'https://coordinator.test/v1/projects/tasks/environments/production/deployments',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${t2}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            observedCurrentSha: S3,
            ancestryProof: { baseSha: S3, headSha: S2, status: 'ahead' },
          }),
        }
      ),
      env
    );
    expect(stale.status).toBe(409);
    expect((await json(stale)).error).toBe('STALE_GRANT');
  });

  it('verifyCommitDescendsFrom verifies GitHub compare API and fails closed on non-ahead or API errors', async () => {
    resetReachabilityCacheForTests();
    const ok = await verifyCommitDescendsFrom({
      baseSha: S1,
      headSha: S2,
      fetcher: async () =>
        Response.json({
          status: 'ahead',
          ahead_by: 2,
          behind_by: 0,
          total_commits: 2,
          base_commit: { sha: S1 },
          merge_base_commit: { sha: S1 },
        }),
    });
    expect(ok).toEqual({ ok: true });

    resetReachabilityCacheForTests();
    const behind = await verifyCommitDescendsFrom({
      baseSha: S2,
      headSha: S1,
      fetcher: async () =>
        Response.json({
          status: 'behind',
          ahead_by: 0,
          behind_by: 2,
          total_commits: 0,
          base_commit: { sha: S2 },
          merge_base_commit: { sha: S1 },
        }),
    });
    expect(behind).toEqual({ ok: false, reason: 'NOT_DESCENDANT' });

    resetReachabilityCacheForTests();
    const apiErr = await verifyCommitDescendsFrom({
      baseSha: S1,
      headSha: S3,
      fetcher: async () => new Response('', { status: 500 }),
    });
    expect(apiErr).toMatchObject({ ok: false, reason: 'GITHUB_API_500' });
  });
});
