// Job 2 (tag-and-dispatch) entrypoint for .github/workflows/main-follow-driver.yaml.
// Runs ONLY inside the `release-tagger` GitHub environment (branch:main only)
// using Node.js built-ins only (zero package installs).
//
// 3-step execution isolates RELEASE_TAGGER_DEPLOY_KEY strictly to the
// tag-and-dispatch-writes step (`--step=claim`, `--step=write`, `--step=report`).
import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertAllowedDispatchTarget,
  buildCatalogDispatch,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';
import {
  checkAutomaticPublicationHold,
  resolvePolicyWorkflowKey,
} from './main-follow-policy-hold.mjs';
import {
  createTaggerClient,
  S1_FLOOR_SHA,
} from './main-follow-tagger-client.mjs';
import {
  checkLocalGitAncestor,
  EXPECTED_DEPLOY_KEY_FINGERPRINT,
  fetchOidcToken,
  GITHUB_SSH_HOST_KEYS,
  pushReleaseTagViaSsh,
  verifyDeployKeyFingerprint,
} from './main-follow-tagger-ssh.mjs';

import { defaultGit } from './main-follow-enqueue.mjs';
import { verifyPublisherFailure } from './main-follow-failure.mjs';
import {
  checkedApps,
  matchesPlan,
  verifyMigrations,
} from './main-follow-hourly.mjs';

export {
  assertAllowedDispatchTarget,
  buildCatalogDispatch,
  checkAutomaticPublicationHold,
  checkLocalGitAncestor,
  createTaggerClient,
  EXPECTED_DEPLOY_KEY_FINGERPRINT,
  GITHUB_SSH_HOST_KEYS,
  pushReleaseTagViaSsh,
  resolvePolicyWorkflowKey,
  S1_FLOOR_SHA,
  verifyDeployKeyFingerprint,
};

const SHA = /^[0-9a-f]{40}$/u;
const GLOBAL_STOP_REASONS = new Set(['STOPPED', 'STOP_REVISION_CHANGED']);

export async function executePlannedItems({
  planned,
  newestGreenSha,
  coordinator,
  tagger,
  checkPublicationHold = checkAutomaticPublicationHold,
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
    const rawApp = typeof raw?.app === 'string' ? raw.app : '';
    const rawDispatchId =
      typeof raw?.dispatchId === 'string' ? raw.dispatchId : '';

    // Re-read automatic publication hold at dispatch time (fail closed if
    // unreadable or throwing) before catalog/tag/dispatch so no policy change
    // between plan and dispatch or serving route bypasses exemptions.
    let holdCheck;
    try {
      const sharedWorkflow = Object.hasOwn(CATALOG_BY_APP, rawApp)
        ? CATALOG_BY_APP[rawApp].workflow
        : undefined;
      holdCheck = await checkPublicationHold(rawApp, { sharedWorkflow });
    } catch (error) {
      holdCheck = {
        held: true,
        reason: `POLICY_UNREADABLE: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (
      !holdCheck ||
      typeof holdCheck !== 'object' ||
      holdCheck.held !== false
    ) {
      const reason =
        typeof holdCheck?.reason === 'string' &&
        holdCheck.reason.trim().length > 0
          ? holdCheck.reason
          : 'POLICY_UNREADABLE: malformed hold check result';
      log(`Skipping ${rawApp || 'unknown'} at dispatch: ${reason}`);
      if (rawApp && rawDispatchId) {
        outcomes.push({
          kind: 'fail',
          payload: {
            app: rawApp,
            dispatchId: rawDispatchId,
            reason: 'PRODUCTION_PUBLICATION_HELD',
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
          },
        });
      }
      continue;
    }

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
      if (!preTag.ok) {
        emitRemainingFails(idx, 'VERIFY_STOP_UNAVAILABLE');
        break;
      }
      const reason =
        typeof preTag.value?.reason === 'string' &&
        preTag.value.reason.length > 0
          ? preTag.value.reason
          : 'VERIFY_STOP_UNAVAILABLE';
      if (GLOBAL_STOP_REASONS.has(reason)) {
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
      if (!preDispatch.ok) {
        emitRemainingFails(idx, 'VERIFY_STOP_UNAVAILABLE');
        break;
      }
      const reason =
        typeof preDispatch.value?.reason === 'string' &&
        preDispatch.value.reason.length > 0
          ? preDispatch.value.reason
          : 'VERIFY_STOP_UNAVAILABLE';
      if (GLOBAL_STOP_REASONS.has(reason)) {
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
  const claimRes = await coordinator.claim({ maxCount: 1 });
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

export function requireClaim(reply) {
  assert.ok(reply?.ok, 'Claim refused: ' + (reply?.code ?? 'unknown'));
  const claimed = reply.value?.claimed;
  assert.ok(
    Array.isArray(claimed) && claimed.length === 1,
    'Expected one claim'
  );
  return claimed.map((item) => buildCatalogDispatch(item));
}

export async function reportDispatch(coordinator, planned, outcomes) {
  assert.equal(planned.length, 1);
  const [item] = planned;
  const result = outcomes?.length === 1 ? outcomes[0] : null;
  const bound =
    result?.payload?.app === item.app &&
    result?.payload?.dispatchId === item.dispatchId &&
    ['confirm', 'fail'].includes(result.kind);
  const kind = bound ? result.kind : 'fail';
  const payload = bound
    ? result.payload
    : {
        app: item.app,
        dispatchId: item.dispatchId,
        reason: 'TAGGER_STEP_INTERRUPTED',
        ambiguous: true,
        rateLimited: false,
        authFailure: false,
      };
  const reply = await coordinator[kind](payload);
  assert.ok(reply?.ok && reply.value?.applied === true, 'Unresolved ' + kind);
  assert.equal(kind, 'confirm', 'Dispatch failed: ' + payload.reason);
  assert.ok(
    Number.isSafeInteger(payload.runId) && payload.runId > 0,
    'Missing publisher receipt'
  );
  return payload.runId;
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
    state: () => call('GET', '/state'),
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

export function failureMessage(app, result) {
  const messages = {
    started: `Release of ${app} failed. Check the live version of ${app} now, it may have changed. The app is paused until a release started by hand succeeds.`,
    paused: `Release of ${app} failed again before it changed anything. The app is paused until a release started by hand succeeds.`,
    retried: `Release of ${app} failed before it changed anything. A newer commit is tried once more.`,
  };
  assert.ok(Object.hasOwn(messages, result), 'Unknown failure state');
  return messages[result];
}

// Claims the planned app and no other.
export async function claimSelected(coordinator, app) {
  assert.ok(app, 'No selected app');
  const validated = requireClaim(await coordinator.claim({ maxCount: 1, app }));
  if (validated[0].app !== app) {
    // A coordinator that ignores the name may hand out another app. Give that
    // claim back and publish nothing.
    await coordinator.fail({
      app: validated[0].app,
      dispatchId: validated[0].dispatchId,
      reason: 'CLAIMED_ANOTHER_APP',
      ambiguous: false,
      rateLimited: false,
      authFailure: false,
    });
    throw new Error('Claimed another app: ' + validated[0].app);
  }
  return validated;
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
    const validated = await claimSelected(
      coordinator,
      env.MAIN_FOLLOW_SELECTED
    );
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
    assert.ok(planned.length === 1 && matchesPlan(planned[0], env));
    await verifyMigrations(planned[0].sha, defaultGit(process.cwd()));
    const tagger = createTaggerClient({
      deployKey: env.RELEASE_TAGGER_DEPLOY_KEY,
      githubToken: env.GH_TOKEN || env.GITHUB_TOKEN,
      readLiveSha: coordinator.readLiveSha,
    });
    try {
      await tagger.selfCheck();
    } catch (error) {
      const reason =
        error instanceof Error && error.message
          ? error.message.slice(0, 120)
          : 'SELF_CHECK_FAILED';
      const outcomes = planned
        .filter(
          (item) =>
            item &&
            typeof item.app === 'string' &&
            typeof item.dispatchId === 'string'
        )
        .map((item) => ({
          kind: 'fail',
          payload: {
            app: item.app,
            dispatchId: item.dispatchId,
            reason,
            ambiguous: false,
            rateLimited: false,
            authFailure: true,
          },
        }));
      writeFileSync(resultsFile, JSON.stringify({ outcomes }), { mode: 0o600 });
      throw error;
    }
    const { outcomes } = await executePlannedItems({
      planned,
      newestGreenSha,
      coordinator,
      tagger,
    });
    writeFileSync(resultsFile, JSON.stringify({ outcomes }), { mode: 0o600 });
    return;
  }

  if (stepArg === 'verify-failure') {
    const state = await coordinator.state();
    const result = verifyPublisherFailure(
      checkedApps({ ok: state.ok, body: state.value }),
      env
    );
    const message = failureMessage(env.MAIN_FOLLOW_SELECTED, result);
    // This line stays even if the driver is switched off before the later job,
    // which turns the run red.
    console.log('::error::' + message);
    appendFileSync(
      env.GITHUB_OUTPUT,
      `failed_app=${env.MAIN_FOLLOW_SELECTED}\nfailure=${message}\n`
    );
    return;
  }
  if (stepArg === 'report') {
    const { planned } = JSON.parse(readFileSync(planFile, 'utf8'));
    const results = existsSync(resultsFile)
      ? JSON.parse(readFileSync(resultsFile, 'utf8'))
      : null;
    const run = await reportDispatch(coordinator, planned, results?.outcomes);
    appendFileSync(env.GITHUB_OUTPUT, 'publisher_run=' + run + '\n');
    return;
  }

  const tagger = createTaggerClient({
    deployKey: env.RELEASE_TAGGER_DEPLOY_KEY,
    githubToken: env.GH_TOKEN || env.GITHUB_TOKEN,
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
