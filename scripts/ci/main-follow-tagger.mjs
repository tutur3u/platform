// Job 2 (tag-and-dispatch) entrypoint for .github/workflows/main-follow-driver.yaml.
// Runs ONLY inside the `release-tagger` GitHub environment (branch:main only)
// using Node.js built-ins only (zero package installs).
//
// 3-step execution isolates RELEASE_TAGGER_PRIVATE_KEY strictly to the
// mint-and-write step (`--step=claim`, `--step=write`, `--step=report`).
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertAllowedDispatchTarget,
  buildCatalogDispatch,
} from './main-follow-catalog.mjs';
import {
  assertNarrowInstallationPermissions,
  fetchOidcToken,
  mintNarrowToken,
  pemToPkcs8Der,
  pkcs1ToPkcs8Der,
} from './main-follow-tagger-auth.mjs';
import {
  createTaggerClient,
  S1_FLOOR_SHA,
} from './main-follow-tagger-client.mjs';

export {
  assertAllowedDispatchTarget,
  assertNarrowInstallationPermissions,
  buildCatalogDispatch,
  createTaggerClient,
  mintNarrowToken,
  pemToPkcs8Der,
  pkcs1ToPkcs8Der,
  S1_FLOOR_SHA,
};

const SHA = /^[0-9a-f]{40}$/u;
const GLOBAL_STOP_REASONS = new Set(['STOPPED', 'STOP_REVISION_CHANGED']);

export async function executePlannedItems({
  planned,
  newestGreenSha,
  coordinator,
  tagger,
  log = console.log,
}) {
  const outcomes = [];
  let dispatched = 0;

  const emitRemainingFails = (fromIdx, reason) => {
    for (let j = fromIdx; j < planned.length; j += 1) {
      const rem = planned[j];
      if (
        !rem ||
        typeof rem.app !== 'string' ||
        typeof rem.dispatchId !== 'string'
      ) {
        continue;
      }
      outcomes.push({
        kind: 'fail',
        payload: {
          app: rem.app,
          dispatchId: rem.dispatchId,
          reason,
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      });
    }
  };

  for (let idx = 0; idx < planned.length; idx += 1) {
    const raw = planned[idx];
    const item = buildCatalogDispatch(raw);

    if (tagger.verifyLiveNotAdvanced) {
      const liveCheck = await tagger.verifyLiveNotAdvanced({
        app: item.app,
        sha: item.sha,
        observedCurrentSha: item.observedCurrentSha,
      });
      if (!liveCheck.ok) {
        outcomes.push({
          kind: 'fail',
          payload: {
            app: item.app,
            dispatchId: item.dispatchId,
            reason: liveCheck.code ?? 'STALE_LIVE_SHA',
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
            staleLive: Boolean(liveCheck.staleLive),
          },
        });
        continue;
      }
    }

    if (tagger.verifyGreenSha) {
      const greenCheck = await tagger.verifyGreenSha({
        sha: item.sha,
        newestGreenSha,
      });
      if (!greenCheck.ok) {
        outcomes.push({
          kind: 'fail',
          payload: {
            app: item.app,
            dispatchId: item.dispatchId,
            reason: greenCheck.code ?? 'SHA_NOT_GREEN',
            ambiguous: false,
            rateLimited: Boolean(greenCheck.rateLimited),
            retryAfterMs: greenCheck.retryAfterMs,
            authFailure: Boolean(greenCheck.authFailure),
          },
        });
        continue;
      }
    }

    const preTag = await coordinator.verifyStop({
      app: item.app,
      dispatchId: item.dispatchId,
      stopRevision: item.stopRevision,
    });
    if (!preTag.ok || !preTag.value?.allowed) {
      const reason =
        typeof preTag.value?.reason === 'string' &&
        preTag.value.reason.length > 0
          ? preTag.value.reason
          : 'STOPPED_BEFORE_TAG';
      if (!preTag.ok || GLOBAL_STOP_REASONS.has(reason)) {
        emitRemainingFails(idx, reason);
        break;
      }
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason,
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      });
      continue;
    }

    const tagRes = await tagger.createReleaseTag({
      app: item.app,
      sha: item.sha,
      tagRef: item.tag,
    });
    if (!tagRes.ok) {
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason: tagRes.code ?? 'TAG_FAILED',
          ambiguous: false,
          rateLimited: Boolean(tagRes.rateLimited),
          retryAfterMs: tagRes.retryAfterMs,
          authFailure: Boolean(tagRes.authFailure),
          workflowPermissionRefused: Boolean(tagRes.workflowPermissionRefused),
        },
      });
      continue;
    }

    const preDispatch = await coordinator.verifyStop({
      app: item.app,
      dispatchId: item.dispatchId,
      stopRevision: item.stopRevision,
    });
    if (!preDispatch.ok || !preDispatch.value?.allowed) {
      const reason =
        typeof preDispatch.value?.reason === 'string' &&
        preDispatch.value.reason.length > 0
          ? preDispatch.value.reason
          : 'STOPPED_BEFORE_DISPATCH';
      if (!preDispatch.ok || GLOBAL_STOP_REASONS.has(reason)) {
        emitRemainingFails(idx, reason);
        break;
      }
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason,
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      });
      continue;
    }

    const dispRes = await tagger.dispatchWorkflow({
      app: item.app,
      workflow: item.workflow,
      ref: item.tag,
      sha: item.sha,
      inputs: item.inputs,
      reverifyStop: async () => {
        const recheck = await coordinator.verifyStop({
          app: item.app,
          dispatchId: item.dispatchId,
          stopRevision: item.stopRevision,
        });
        return Boolean(recheck.ok && recheck.value?.allowed);
      },
    });
    if (!dispRes.ok) {
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason: dispRes.code ?? 'DISPATCH_FAILED',
          ambiguous: Boolean(dispRes.ambiguous),
          rateLimited: Boolean(dispRes.rateLimited),
          retryAfterMs: dispRes.retryAfterMs,
          authFailure: Boolean(dispRes.authFailure),
        },
      });
      continue;
    }

    dispatched += 1;
    outcomes.push({
      kind: 'confirm',
      payload: {
        app: item.app,
        dispatchId: item.dispatchId,
        runId: dispRes.runId ?? null,
      },
    });
    log(
      `Dispatched ${item.app} @ ${item.tag} (runId=${dispRes.runId ?? 'pending'})`
    );
  }
  return { dispatched, outcomes };
}

export async function runTaggerCycle({
  coordinator,
  tagger,
  newestGreenSha,
  log = console.log,
}) {
  await tagger.selfCheck();
  const claimRes = await coordinator.claim({ maxCount: 2 });
  if (!claimRes.ok) {
    log(`Claim declined: ${claimRes.code ?? 'error'}`);
    return { dispatched: 0, status: claimRes.code ?? 'declined' };
  }
  const rawClaimed = Array.isArray(claimRes.value?.claimed)
    ? claimRes.value.claimed
    : [];
  const { dispatched, outcomes } = await executePlannedItems({
    planned: rawClaimed,
    newestGreenSha,
    coordinator,
    tagger,
    log,
  });
  for (const out of outcomes) {
    if (out.kind === 'confirm') await coordinator.confirm(out.payload);
    else await coordinator.fail(out.payload);
  }
  return { dispatched, status: 'ok' };
}

async function makeCoordinatorHttp(env) {
  const origin = (env.DEPLOY_COORDINATOR_ORIGIN ?? '').replace(/\/+$/u, '');
  assert.match(
    origin,
    /^https:\/\/[^/]+$/u,
    'Invalid DEPLOY_COORDINATOR_ORIGIN'
  );
  const token = await fetchOidcToken(env);
  const call = async (method, path, body) => {
    const res = await fetch(`${origin}/v1/main-follow${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const parsed = await res.json().catch(() => null);
    return res.ok
      ? { ok: true, value: parsed }
      : { ok: false, code: parsed?.error ?? `HTTP_${res.status}` };
  };
  return {
    claim: (body) => call('POST', '/claim', body),
    verifyStop: (body) => call('POST', '/verify-stop', body),
    confirm: (body) => call('POST', '/confirm', body),
    fail: (body) => call('POST', '/fail', body),
    readLiveSha: async (app) => {
      const r = await call('GET', `/live/${encodeURIComponent(app)}`);
      if (!r.ok) return { ok: false, code: r.code ?? 'LIVE_CHECK_FAILED' };
      return {
        ok: true,
        currentSha:
          typeof r.value?.currentSha === 'string' ? r.value.currentSha : null,
        envStopped:
          typeof r.value?.envStopped === 'boolean'
            ? r.value.envStopped
            : undefined,
      };
    },
  };
}

async function main() {
  const env = process.env;
  const stepArg =
    process.argv.find((a) => a.startsWith('--step='))?.slice(7) ?? 'all';
  const planFile = env.MAIN_FOLLOW_PLAN_FILE || '/tmp/mf-plan.json';
  const resultsFile = env.MAIN_FOLLOW_RESULTS_FILE || '/tmp/mf-results.json';
  const newestGreenSha = SHA.test(env.MAIN_FOLLOW_NEWEST_GREEN_SHA ?? '')
    ? env.MAIN_FOLLOW_NEWEST_GREEN_SHA
    : undefined;
  const coordinator = await makeCoordinatorHttp(env);

  if (stepArg === 'claim') {
    const claimRes = await coordinator.claim({ maxCount: 2 });
    const raw =
      claimRes.ok && Array.isArray(claimRes.value?.claimed)
        ? claimRes.value.claimed
        : [];
    const validated = raw.map((item) => buildCatalogDispatch(item));
    writeFileSync(planFile, JSON.stringify({ planned: validated }), {
      mode: 0o600,
    });
    console.log(`Claimed ${validated.length} release(s) for dispatch.`);
    return;
  }

  if (stepArg === 'write') {
    const { planned = [] } = JSON.parse(readFileSync(planFile, 'utf8'));
    if (planned.length === 0) {
      writeFileSync(resultsFile, JSON.stringify({ outcomes: [] }), {
        mode: 0o600,
      });
      return;
    }
    const tagger = createTaggerClient({
      appId: env.RELEASE_TAGGER_APP_ID,
      installationId: env.RELEASE_TAGGER_INSTALLATION_ID,
      privateKeyPem: env.RELEASE_TAGGER_PRIVATE_KEY,
      githubToken: env.GH_TOKEN || env.GITHUB_TOKEN,
      readLiveSha: coordinator.readLiveSha,
    });
    await tagger.selfCheck();
    const { outcomes } = await executePlannedItems({
      planned,
      newestGreenSha,
      coordinator,
      tagger,
    });
    writeFileSync(resultsFile, JSON.stringify({ outcomes }), { mode: 0o600 });
    return;
  }

  if (stepArg === 'report') {
    const { outcomes = [] } = JSON.parse(readFileSync(resultsFile, 'utf8'));
    for (const out of outcomes) {
      if (out.kind === 'confirm') await coordinator.confirm(out.payload);
      else await coordinator.fail(out.payload);
    }
    return;
  }

  const tagger = createTaggerClient({
    appId: env.RELEASE_TAGGER_APP_ID,
    installationId: env.RELEASE_TAGGER_INSTALLATION_ID,
    privateKeyPem: env.RELEASE_TAGGER_PRIVATE_KEY,
    readLiveSha: coordinator.readLiveSha,
  });
  await runTaggerCycle({ coordinator, tagger, newestGreenSha });
}

function invokedDirectly() {
  try {
    return (
      import.meta.url ===
      pathToFileURL(realpathSync(process.argv[1] ?? '')).href
    );
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.error(
      `main-follow tagger error: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  });
}
