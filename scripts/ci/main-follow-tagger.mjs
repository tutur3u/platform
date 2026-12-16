// Job 2 (tag-and-dispatch) for .github/workflows/main-follow-driver.yaml.
// Runs ONLY inside the `release-tagger` GitHub environment (branch:main only)
// using Node.js built-ins only (zero bun/npm install, N5).
//
// 3-step execution keeps RELEASE_TAGGER_PRIVATE_KEY strictly isolated to the
// single mint-and-write step (`--step=claim`, `--step=write`, `--step=report`):
// - N5: Builds {workflow, ref, inputs} ONLY from this main-pinned catalog using
//   strict-regex-validated (app, sha, dispatchId, observedCurrentSha, stopRevision).
// - H2: Re-checks live <app>:production currentSha immediately before dispatch.
// - Cond (1)+(2)+(3)+(4) & M9: S1 floor + main reachability immediately before
//   POST /git/refs; narrow per-call tokens; strict allowlist.
// - N9: Classifies workflow-file 403 refusals separately from authFailure.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertAllowedDispatchTarget,
  buildCatalogDispatch,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';
import {
  assertNarrowInstallationPermissions,
  fetchOidcToken,
  GITHUB_API,
  isRateLimitedResponse,
  isWorkflowPermissionRefusal,
  mintNarrowToken,
  parseRetryAfterMs,
  pemToPkcs8Der,
  pkcs1ToPkcs8Der,
  signAppJwt,
} from './main-follow-tagger-auth.mjs';

export {
  assertAllowedDispatchTarget,
  assertNarrowInstallationPermissions,
  buildCatalogDispatch,
  mintNarrowToken,
  pemToPkcs8Der,
  pkcs1ToPkcs8Der,
};

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;

// Floor commit on main: refuses SHAs not descended from this commit.
// descended from S1). Updated to exact S1 SHA before enabling the kill switch.
export const S1_FLOOR_SHA =
  process.env.MAIN_FOLLOW_S1_FLOOR_SHA ||
  'b95a75b61ba00000000000000000000000000000';

function isCompareAncestor(data, base, head) {
  if (base === head) return true;
  if (!data || typeof data !== 'object' || 'message' in data) return false;
  return (
    data.status === 'ahead' &&
    Number.isSafeInteger(data.ahead_by) &&
    data.ahead_by > 0 &&
    data.behind_by === 0 &&
    data.base_commit?.sha === base &&
    data.merge_base_commit?.sha === base
  );
}

export function createTaggerClient({
  appId,
  installationId,
  privateKeyPem,
  s1FloorSha = S1_FLOOR_SHA,
  fetch: fetchImpl = globalThis.fetch,
  now = Date.now,
  readLiveSha,
}) {
  async function ghCall(scope, path, init = {}) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let token;
      try {
        token = await mintNarrowToken({
          appId,
          installationId,
          privateKeyPem,
          scope,
          fetch: fetchImpl,
          now,
        });
      } catch (err) {
        return {
          ok: false,
          status: 401,
          code: err instanceof Error ? err.message : 'TOKEN_MINT_FAILED',
          rateLimited: false,
          authFailure: true,
          workflowPermissionRefused: false,
        };
      }
      try {
        const res = await fetchImpl(`${GITHUB_API}${path}`, {
          method: init.method ?? 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            ...(init.body !== undefined && {
              'Content-Type': 'application/json',
            }),
            'User-Agent': 'tuturuuu-release-tagger',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status === 401 && attempt === 1) continue;
        const rateLimited = isRateLimitedResponse(res.status, res.headers);
        const parsed =
          res.status === 204 ? null : await res.json().catch(() => null);
        const wfRefused = isWorkflowPermissionRefusal(res.status, parsed);
        return {
          ok: res.ok,
          status: res.status,
          json: parsed,
          rateLimited,
          retryAfterMs: rateLimited
            ? parseRetryAfterMs(res.headers)
            : undefined,
          workflowPermissionRefused: wfRefused,
          authFailure:
            !rateLimited &&
            !wfRefused &&
            (res.status === 401 || res.status === 403),
        };
      } catch {
        return {
          ok: false,
          status: 0,
          code: 'GITHUB_NETWORK_ERROR',
          ambiguous: true,
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: false,
        };
      }
    }
    return {
      ok: false,
      status: 401,
      code: 'GITHUB_AUTH_401',
      rateLimited: false,
      authFailure: true,
      workflowPermissionRefused: false,
    };
  }

  async function verifyAncestor(base, head) {
    if (!SHA.test(base) || !SHA.test(head)) return false;
    if (base === head) return true;
    const res = await ghCall(
      'read',
      `/repos/${REPOSITORY}/compare/${base}...${head}?per_page=1&page=2`
    );
    return Boolean(res.ok && isCompareAncestor(res.json, base, head));
  }

  return {
    async selfCheck() {
      const jwt = await signAppJwt(
        String(appId).trim(),
        privateKeyPem,
        Math.floor(now() / 1000)
      );
      const res = await fetchImpl(
        `${GITHUB_API}/app/installations/${String(installationId).trim()}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${jwt}`,
            'User-Agent': 'tuturuuu-release-tagger',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (!res.ok)
        throw new Error(`INSTALLATION_SELF_CHECK_HTTP_${res.status}`);
      const info = await res.json();
      assertNarrowInstallationPermissions(info?.permissions);
      return { ok: true, permissions: info.permissions };
    },

    // H2: Re-check live <app>:production currentSha vs observedCurrentSha and
    // verify `sha` is strictly ahead of live immediately before dispatch.
    async verifyLiveNotAdvanced({ app, sha, observedCurrentSha }) {
      if (!readLiveSha) return { ok: true };
      const liveSha = await readLiveSha(app);
      if (!liveSha) return { ok: true };
      if (observedCurrentSha && liveSha !== observedCurrentSha) {
        return { ok: false, code: 'STALE_LIVE_SHA', staleLive: true };
      }
      if (liveSha === sha || !(await verifyAncestor(liveSha, sha))) {
        return { ok: false, code: 'LIVE_ALREADY_AT_OR_AHEAD', staleLive: true };
      }
      return { ok: true };
    },

    async createReleaseTag({ app, sha, tagRef }) {
      assertAllowedDispatchTarget({
        app,
        workflow: CATALOG_BY_APP[app]?.workflow,
        ref: tagRef,
        sha,
      });

      // M9.2: S1 floor check.
      if (SHA.test(s1FloorSha)) {
        const aboveFloor = await verifyAncestor(s1FloorSha, sha);
        if (!aboveFloor) {
          return {
            ok: false,
            code: 'BELOW_S1_FLOOR',
            rateLimited: false,
            authFailure: false,
            workflowPermissionRefused: false,
          };
        }
      }

      // Condition (1) & M9.1: Check main reachability IMMEDIATELY before POST /git/refs!
      const refRes = await ghCall(
        'read',
        `/repos/${REPOSITORY}/git/ref/heads/main`
      );
      const mainHead =
        refRes.ok && refRes.json?.ref === 'refs/heads/main'
          ? refRes.json?.object?.sha
          : '';
      if (!SHA.test(mainHead ?? '') || !(await verifyAncestor(sha, mainHead))) {
        return {
          ok: false,
          code: 'NOT_REACHABLE_FROM_MAIN',
          rateLimited: Boolean(refRes.rateLimited),
          retryAfterMs: refRes.retryAfterMs,
          authFailure: Boolean(refRes.authFailure),
          workflowPermissionRefused: false,
        };
      }

      const created = await ghCall('tag', `/repos/${REPOSITORY}/git/refs`, {
        method: 'POST',
        body: { ref: tagRef, sha },
      });
      if (created.ok) return { ok: true };
      if (created.workflowPermissionRefused) {
        return {
          ok: false,
          code: 'WORKFLOW_PERMISSION_REFUSED',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: true,
        };
      }
      if (created.status === 422) {
        const refPath = tagRef.replace(/^refs\//u, '');
        const existing = await ghCall(
          'read',
          `/repos/${REPOSITORY}/git/ref/${refPath}`
        );
        const obj = existing.json?.object;
        let commitSha = obj?.type === 'commit' ? obj.sha : null;
        if (obj?.type === 'tag' && SHA.test(obj.sha ?? '')) {
          const peeled = await ghCall(
            'read',
            `/repos/${REPOSITORY}/git/tags/${obj.sha}`
          );
          commitSha =
            peeled.json?.object?.type === 'commit'
              ? peeled.json.object.sha
              : null;
        }
        if (commitSha === sha) return { ok: true };
        return {
          ok: false,
          code: 'TAG_SHA_MISMATCH',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: false,
        };
      }
      return {
        ok: false,
        code: created.code ?? `GITHUB_TAG_${created.status}`,
        rateLimited: Boolean(created.rateLimited),
        retryAfterMs: created.retryAfterMs,
        authFailure: Boolean(created.authFailure),
        workflowPermissionRefused: false,
      };
    },

    async dispatchWorkflow({ app, workflow, ref, sha, inputs }) {
      assertAllowedDispatchTarget({ app, workflow, ref, sha });
      let res = await ghCall(
        'dispatch',
        `/repos/${REPOSITORY}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
        {
          method: 'POST',
          body: { ref, inputs, return_run_details: true },
        }
      );
      if (res.status === 422) {
        res = await ghCall(
          'dispatch',
          `/repos/${REPOSITORY}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
          { method: 'POST', body: { ref, inputs } }
        );
      }
      if (res.ok || res.status === 204) {
        const runId =
          typeof res.json?.workflow_run_id === 'number'
            ? res.json.workflow_run_id
            : typeof res.json?.run_id === 'number'
              ? res.json.run_id
              : null;
        return { ok: true, runId };
      }
      return {
        ok: false,
        code: res.code ?? `GITHUB_DISPATCH_${res.status}`,
        ambiguous: Boolean(res.ambiguous || res.status >= 500),
        rateLimited: Boolean(res.rateLimited),
        retryAfterMs: res.retryAfterMs,
        authFailure: Boolean(res.authFailure),
      };
    },
  };
}

export async function executePlannedItems({
  planned,
  coordinator,
  tagger,
  log = console.log,
}) {
  const outcomes = [];
  let dispatched = 0;

  for (const raw of planned) {
    const item = buildCatalogDispatch(raw);

    // H2: Pre-dispatch live SHA check against <app>:production currentSha.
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
            staleLive: true,
          },
        });
        continue;
      }
    }

    // M3: Re-read stopRevision synchronously BEFORE tag creation.
    const preTag = await coordinator.verifyStop({
      app: item.app,
      dispatchId: item.dispatchId,
      stopRevision: item.stopRevision,
    });
    if (!preTag.ok || !preTag.value?.allowed) {
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason: 'STOPPED_BEFORE_TAG',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      });
      break;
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

    // M3: Re-read stopRevision synchronously BEFORE workflow dispatch.
    const preDispatch = await coordinator.verifyStop({
      app: item.app,
      dispatchId: item.dispatchId,
      stopRevision: item.stopRevision,
    });
    if (!preDispatch.ok || !preDispatch.value?.allowed) {
      outcomes.push({
        kind: 'fail',
        payload: {
          app: item.app,
          dispatchId: item.dispatchId,
          reason: 'STOPPED_BEFORE_DISPATCH',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      });
      break;
    }

    const dispRes = await tagger.dispatchWorkflow({
      app: item.app,
      workflow: item.workflow,
      ref: item.tag,
      sha: item.sha,
      inputs: item.inputs,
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
      return r.ok && typeof r.value?.currentSha === 'string'
        ? r.value.currentSha
        : null;
    },
  };
}

async function main() {
  const env = process.env;
  const stepArg =
    process.argv.find((a) => a.startsWith('--step='))?.slice(7) ?? 'all';
  const planFile = env.MAIN_FOLLOW_PLAN_FILE || '/tmp/mf-plan.json';
  const resultsFile = env.MAIN_FOLLOW_RESULTS_FILE || '/tmp/mf-results.json';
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
      readLiveSha: coordinator.readLiveSha,
    });
    await tagger.selfCheck();
    const { outcomes } = await executePlannedItems({
      planned,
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
  await runTaggerCycle({ coordinator, tagger });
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
