import { beforeAll, describe, expect, it } from 'vitest';
import { runOperation } from './environment-service';
import { handle, type RouterEnv } from './http';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import {
  CLAIM_LEASE_TTL_MS,
  CONFIRMED_CLAIM_TTL_MS,
  MAIN_FOLLOW_LIMITS,
} from './main-follow-types';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';
import type { Deployment } from './types';

const S1 = 'a'.repeat(40);
const S2 = 'b'.repeat(40);
const S3 = 'c'.repeat(40);

describe('B4 UNCLAIMED_RELEASE_TAG enforcement in createDeployment', () => {
  let signer: Awaited<ReturnType<typeof githubSigner>>;
  beforeAll(async () => {
    signer = await githubSigner();
  });

  function makeHarness({
    nowMs = Date.now(),
    mainFollowEnabled = true,
    mainFollowThrows = false,
    omitMainFollowCall = false,
  } = {}) {
    let clock = nowMs;
    const envStores = new Map<string, MemoryStore>();
    const mfStore = new MemoryMainFollowStore();
    const env: RouterEnv = {
      enabled: true,
      ciEnabled: false,
      mainFollowEnabled,
      audience: AUDIENCE,
      repositoryId: REPOSITORY_ID,
      operatorToken: undefined,
      keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
      now: () => clock,
      verifyMainReachability: async () => ({ ok: true }),
      verifyCasAncestry: async () => ({ ok: true }),
      call: async (name, context, operation) => {
        if (!envStores.has(name)) envStores.set(name, new MemoryStore());
        return runOperation(
          envStores.get(name)!,
          (work) => work(),
          context,
          operation,
          clock,
          () => crypto.randomUUID()
        );
      },
      ciCall: async () => {
        throw new Error('unused');
      },
      ...(omitMainFollowCall
        ? {}
        : {
            mainFollowCall: async (operation) => {
              if (mainFollowThrows) throw new Error('DO unavailable');
              return runMainFollowOperation(
                mfStore,
                (work) => work(),
                operation,
                clock
              );
            },
          }),
    };

    const signTaskDispatch = (
      sha: string,
      ref: string,
      runId: string,
      actor = 'github-actions[bot]'
    ) => {
      const nowSec = Math.floor(clock / 1000);
      return signer.sign({
        aud: AUDIENCE,
        iat: nowSec,
        nbf: nowSec,
        exp: nowSec + 300,
        repository_id: REPOSITORY_ID,
        repository: 'tutur3u/platform',
        event_name: 'workflow_dispatch',
        ref,
        sha,
        run_id: runId,
        run_attempt: '1',
        actor,
        environment: 'tasks-production',
        workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${ref}`,
        job_workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${ref}`,
      });
    };

    const postDeploy = async (
      sha: string,
      ref: string,
      runId: string,
      { actor, body = {} }: { actor?: string; body?: unknown } = {}
    ) => {
      const token = await signTaskDispatch(sha, ref, runId, actor);
      return handle(
        new Request(
          'https://coordinator.test/v1/projects/tasks/environments/production/deployments',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          }
        ),
        env
      );
    };

    const advance = (ms: number) => {
      clock += ms;
    };

    const enqueueAndClaim = (sha: string) => {
      runMainFollowOperation(
        mfStore,
        (w) => w(),
        {
          op: 'enqueue',
          sha,
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        clock
      );
      const claimed = runMainFollowOperation(
        mfStore,
        (w) => w(),
        { op: 'claim', maxCount: 1 },
        clock
      );
      if (!claimed.ok) throw new Error('claim failed');
      const items = (claimed.value as { claimed: { dispatchId: string }[] })
        .claimed;
      return items[0]!.dispatchId;
    };

    // Releases `sha` from main and records it as the live Tasks build.
    const makeLive = async (sha: string, runId: string) => {
      const response = await postDeploy(sha, 'refs/heads/main', runId);
      expect(response.status).toBe(200);
      const { deployment } = (await response.json()) as {
        deployment: Deployment;
      };
      for (const store of envStores.values()) {
        store.writeDeployment({
          ...deployment,
          status: 'succeeded',
          attempt: { epoch: Number(runId) } as Deployment['attempt'],
        });
      }
    };

    return { env, mfStore, postDeploy, advance, enqueueAndClaim, makeLive };
  }

  it('rejects unclaimed tag, disabled mainFollow, missing mainFollowCall, and DO error with 403 UNCLAIMED_RELEASE_TAG', async () => {
    const tagRef = `refs/tags/release/tasks/${S1.slice(0, 12)}`;

    const h1 = makeHarness();
    const r1 = await h1.postDeploy(S1, tagRef, '101');
    expect(r1.status).toBe(403);
    expect(((await r1.json()) as { error: string }).error).toBe(
      'UNCLAIMED_RELEASE_TAG'
    );

    const h2 = makeHarness({ mainFollowEnabled: false });
    h2.enqueueAndClaim(S1);
    const r2 = await h2.postDeploy(S1, tagRef, '102');
    expect(r2.status).toBe(403);
    expect(((await r2.json()) as { error: string }).error).toBe(
      'UNCLAIMED_RELEASE_TAG'
    );

    const h3 = makeHarness({ omitMainFollowCall: true });
    const r3 = await h3.postDeploy(S1, tagRef, '103');
    expect(r3.status).toBe(403);
    expect(((await r3.json()) as { error: string }).error).toBe(
      'UNCLAIMED_RELEASE_TAG'
    );

    const h4 = makeHarness({ mainFollowThrows: true });
    const r4 = await h4.postDeploy(S1, tagRef, '104');
    expect(r4.status).toBe(403);
    expect(((await r4.json()) as { error: string }).error).toBe(
      'UNCLAIMED_RELEASE_TAG'
    );

    // Direct refs/heads/main dispatches remain unaffected when mainFollowEnabled is false.
    const rMain = await h2.postDeploy(S1, 'refs/heads/main', '105');
    expect(rMain.status).toBe(200);
  });

  it('admits active claimed, confirming, and confirmed tags within bounded TTLs and refuses expired or superseded tags', async () => {
    const h = makeHarness();
    const tag1 = `refs/tags/release/tasks/${S1.slice(0, 12)}`;
    const tag2 = `refs/tags/release/tasks/${S2.slice(0, 12)}`;

    const dispatchId = h.enqueueAndClaim(S1);

    // Active claimed (dispatching) -> 200
    expect((await h.postDeploy(S1, tag1, '201')).status).toBe(200);

    // Different (unclaimed) SHA for same app -> 403
    expect((await h.postDeploy(S2, tag2, '202')).status).toBe(403);

    // Ambiguous failure -> confirming (dispatched) within confirmWindowMs -> 200
    runMainFollowOperation(
      h.mfStore,
      (w) => w(),
      {
        op: 'fail',
        app: 'tasks',
        dispatchId,
        reason: 'AMBIGUOUS',
        ambiguous: true,
        rateLimited: false,
        authFailure: false,
      },
      h.env.now()
    );
    expect((await h.postDeploy(S1, tag1, '203')).status).toBe(200);

    // Expired confirm window before confirmation -> 403
    h.advance(MAIN_FOLLOW_LIMITS.confirmWindowMs + 1);
    expect((await h.postDeploy(S1, tag1, '204')).status).toBe(403);

    // Confirmed within CONFIRMED_CLAIM_TTL_MS (75m, covers wave1 45m qualify + 15m restored) -> 200
    runMainFollowOperation(
      h.mfStore,
      (w) => w(),
      { op: 'confirm', app: 'tasks', dispatchId, runId: 205 },
      h.env.now()
    );
    // Different runId for the exact same tag/SHA while confirmed -> 403 (run-bound!)
    expect((await h.postDeploy(S1, tag1, '299')).status).toBe(403);
    // Matching runId after 45m build time -> 200
    h.advance(45 * 60_000);
    expect((await h.postDeploy(S1, tag1, '205')).status).toBe(200);

    // Expired past CONFIRMED_CLAIM_TTL_MS (75m) -> 403
    h.advance(CONFIRMED_CLAIM_TTL_MS - 45 * 60_000 + 1);
    expect(CLAIM_LEASE_TTL_MS).toBeGreaterThan(CONFIRMED_CLAIM_TTL_MS);
    const expired = await h.postDeploy(S1, tag1, '205');
    expect(expired.status).toBe(403);
    expect(((await expired.json()) as { error: string }).error).toBe(
      'UNCLAIMED_RELEASE_TAG'
    );

    // Superseded / completed claim -> 403
    runMainFollowOperation(
      h.mfStore,
      (w) => w(),
      {
        op: 'report',
        app: 'tasks',
        dispatchId,
        outcome: 'succeeded',
        runId: 205,
        reason: null,
      },
      h.env.now()
    );
    const afterDone = await h.postDeploy(S1, tag1, '207');
    expect(afterDone.status).toBe(403);
  });

  it('registers an older main commit that a person starts on its release tag', async () => {
    const tag = `refs/tags/release/tasks/${S2.slice(0, 12)}`;
    const body = {
      observedCurrentSha: S1,
      ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
    };
    const start = (
      h: ReturnType<typeof makeHarness>,
      options: { actor?: string; body?: unknown } = {}
    ) =>
      h.postDeploy(S2, tag, '301', {
        actor: 'release-owner',
        body,
        ...options,
      });

    for (const mainFollowEnabled of [true, false]) {
      const h = makeHarness({ mainFollowEnabled });
      await h.makeLive(S1, '300');
      const admitted = await start(h);
      expect(admitted.status).toBe(200);
      expect(await admitted.json()).toMatchObject({
        deployment: { sha: S2, ref: tag, status: 'queued' },
      });
    }

    // The same start by the workflow token still needs the driver's claim.
    const h = makeHarness();
    await h.makeLive(S1, '300');
    expect((await start(h, { actor: 'github-actions[bot]' })).status).toBe(403);
    expect((await start(h, { body: {} })).status).toBe(403);

    // Something else went live after the start named its live commit.
    const moved = makeHarness();
    await moved.makeLive(S3, '300');
    const stale = await start(moved);
    expect(stale.status).toBe(409);
    expect(JSON.stringify(await stale.json())).toContain('STALE_LIVE_SHA');
  });

  it('refuses a person starting a commit off main or older than the live one', async () => {
    const tag = `refs/tags/release/tasks/${S2.slice(0, 12)}`;
    const options = {
      actor: 'release-owner',
      body: {
        observedCurrentSha: S1,
        ancestryProof: { baseSha: S1, headSha: S2, status: 'ahead' },
      },
    };
    const offMain = makeHarness();
    await offMain.makeLive(S1, '300');
    offMain.env.verifyMainReachability = async () => ({
      ok: false,
      reason: 'not on main',
    });
    expect((await offMain.postDeploy(S2, tag, '301', options)).status).toBe(
      403
    );

    const older = makeHarness();
    await older.makeLive(S1, '300');
    older.env.verifyCasAncestry = async () => ({
      ok: false,
      reason: 'not a descendant',
    });
    const refused = await older.postDeploy(S2, tag, '301', options);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: string }).error).toBe(
      'NOT_DESCENDANT'
    );
  });
});
