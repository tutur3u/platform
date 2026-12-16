// GitHub client for Job 2 (release-tagger): SSH deploy-key tag push,
// GITHUB_TOKEN (actions:write) workflow dispatch, local full-checkout
// git merge-base ancestry checks with compare API fallback, fail-closed live
// SHA and gate verification, and S1 floor enforcement. Node.js built-ins only.
import {
  assertAllowedDispatchTarget,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';
import {
  checkLocalGitAncestor,
  EXPECTED_DEPLOY_KEY_FINGERPRINT,
  GITHUB_API,
  isExplicitPermissionDenied,
  isRateLimitedResponse,
  isWorkflowPermissionRefusal,
  parseRetryAfterMs,
  pushReleaseTagViaSsh,
  REPOSITORY,
  verifyDeployKeyFingerprint,
} from './main-follow-tagger-ssh.mjs';

const SHA = /^[0-9a-f]{40}$/u;
const REQUIRED_GATES = Object.freeze([
  'turbo-unit-tests.yaml',
  'security-checks.yaml',
  'type-check.yaml',
]);

// Compiled S1 floor commit on main (no process.env override): refuses SHAs not
// descended from the landed S1 release-tag dispatch commit on main.
export const S1_FLOOR_SHA = '45b648473fc1d60092597966bf7e5d56fc89aaa8';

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
  deployKey,
  expectedKeyFingerprint = EXPECTED_DEPLOY_KEY_FINGERPRINT,
  githubToken,
  s1FloorSha = S1_FLOOR_SHA,
  cwd = process.cwd(),
  fetch: fetchImpl = globalThis.fetch,
  readLiveSha,
  checkLocalAncestor = checkLocalGitAncestor,
  pushTag = pushReleaseTagViaSsh,
  verifyDeployKey = verifyDeployKeyFingerprint,
}) {
  async function ghCall(path, init = {}) {
    const token = String(githubToken ?? '').trim();
    if (!token) {
      return {
        ok: false,
        status: 0,
        code: 'GITHUB_TOKEN_MISSING',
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
      const parsed =
        res.status === 204 ? null : await res.json().catch(() => null);
      const rateLimited = isRateLimitedResponse(
        res.status,
        res.headers,
        parsed
      );
      const wfRefused = isWorkflowPermissionRefusal(res.status, parsed);
      const authFailure =
        !rateLimited &&
        !wfRefused &&
        (res.status === 401 || isExplicitPermissionDenied(res.status, parsed));
      return {
        ok: res.ok,
        status: res.status,
        json: parsed,
        rateLimited,
        retryAfterMs: rateLimited ? parseRetryAfterMs(res.headers) : undefined,
        workflowPermissionRefused: wfRefused,
        authFailure,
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

  async function verifyAncestor(base, head) {
    if (!SHA.test(base) || !SHA.test(head)) return false;
    if (base === head) return true;
    if (checkLocalAncestor) {
      const local = await checkLocalAncestor({ base, head, cwd });
      if (local?.known) return Boolean(local.ancestor);
    }
    const res = await ghCall(
      `/repos/${REPOSITORY}/compare/${base}...${head}?per_page=1&page=2`
    );
    return Boolean(res.ok && isCompareAncestor(res.json, base, head));
  }

  return {
    async selfCheck() {
      const token = String(githubToken ?? '').trim();
      if (!token) throw new Error('GITHUB_TOKEN_MISSING');
      const keyInfo = await verifyDeployKey({
        deployKey,
        expectedFingerprint: expectedKeyFingerprint,
      });
      return { ok: true, fingerprint: keyInfo.fingerprint };
    },

    // Always compares against observedCurrentSha when known AND fails closed
    // when coordinator /live is unavailable or envStopped !== false.
    async verifyLiveNotAdvanced({ app, sha, observedCurrentSha }) {
      if (observedCurrentSha) {
        if (
          observedCurrentSha === sha ||
          !(await verifyAncestor(observedCurrentSha, sha))
        ) {
          return {
            ok: false,
            code: 'OBSERVED_LIVE_AT_OR_AHEAD',
            staleLive: true,
          };
        }
      }
      if (!readLiveSha) {
        return { ok: false, code: 'LIVE_CHECK_UNCONFIGURED', staleLive: false };
      }
      let liveRes;
      try {
        liveRes = await readLiveSha(app);
      } catch {
        return { ok: false, code: 'LIVE_CHECK_UNAVAILABLE', staleLive: false };
      }
      if (!liveRes || typeof liveRes !== 'object' || liveRes.ok !== true) {
        return {
          ok: false,
          code: liveRes?.code ?? 'LIVE_CHECK_UNAVAILABLE',
          staleLive: false,
        };
      }
      if (liveRes.envStopped !== false) {
        return { ok: false, code: 'ENV_STOPPED', staleLive: false };
      }
      const liveSha = liveRes.currentSha ?? null;
      if (liveSha !== observedCurrentSha) {
        return { ok: false, code: 'STALE_LIVE_SHA', staleLive: true };
      }
      if (
        liveSha &&
        (liveSha === sha || !(await verifyAncestor(liveSha, sha)))
      ) {
        return { ok: false, code: 'LIVE_ALREADY_AT_OR_AHEAD', staleLive: true };
      }
      return { ok: true };
    },

    // Independently verifies all 3 main CI gates succeeded on exact SHA and
    // that SHA is equal to or ancestor of Job 1's newestGreenSha.
    async verifyGreenSha({ sha, newestGreenSha }) {
      if (newestGreenSha) {
        if (
          !SHA.test(newestGreenSha) ||
          !(await verifyAncestor(sha, newestGreenSha))
        ) {
          return { ok: false, code: 'SHA_AHEAD_OF_NEWEST_GREEN' };
        }
      }
      for (const workflow of REQUIRED_GATES) {
        const res = await ghCall(
          `/repos/${REPOSITORY}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=20`
        );
        if (!res.ok) {
          return {
            ok: false,
            code: res.rateLimited
              ? 'GATE_CHECK_RATE_LIMITED'
              : res.authFailure
                ? 'GATE_CHECK_AUTH_FAILED'
                : 'SHA_NOT_GREEN',
            rateLimited: Boolean(res.rateLimited),
            retryAfterMs: res.retryAfterMs,
            authFailure: Boolean(res.authFailure),
          };
        }
        const runs = Array.isArray(res.json?.workflow_runs)
          ? res.json.workflow_runs
          : [];
        const matching = runs
          .filter(
            (r) =>
              r &&
              r.head_sha === sha &&
              r.head_branch === 'main' &&
              r.event === 'push' &&
              r.repository?.full_name === REPOSITORY &&
              r.head_repository?.full_name === REPOSITORY
          )
          .sort(
            (a, b) =>
              (b.run_number ?? 0) - (a.run_number ?? 0) ||
              (b.run_attempt ?? 0) - (a.run_attempt ?? 0) ||
              (b.id ?? 0) - (a.id ?? 0)
          );
        const newest = matching[0];
        if (
          !newest ||
          newest.status !== 'completed' ||
          newest.conclusion !== 'success'
        ) {
          return {
            ok: false,
            code: 'SHA_NOT_GREEN',
            rateLimited: false,
            authFailure: false,
          };
        }
        if (workflow === 'turbo-unit-tests.yaml') {
          const jobsRes = await ghCall(
            `/repos/${REPOSITORY}/actions/runs/${newest.id}/attempts/${newest.run_attempt}/jobs?per_page=100`
          );
          if (!jobsRes.ok) {
            return {
              ok: false,
              code: jobsRes.rateLimited
                ? 'GATE_CHECK_RATE_LIMITED'
                : jobsRes.authFailure
                  ? 'GATE_CHECK_AUTH_FAILED'
                  : 'SHA_NOT_GREEN',
              rateLimited: Boolean(jobsRes.rateLimited),
              retryAfterMs: jobsRes.retryAfterMs,
              authFailure: Boolean(jobsRes.authFailure),
            };
          }
          const jobs = Array.isArray(jobsRes.json?.jobs)
            ? jobsRes.json.jobs
            : [];
          const hasCov = jobs.some(
            (j) =>
              j.name === 'Run tests and collect coverage' &&
              j.status === 'completed' &&
              j.conclusion === 'success'
          );
          if (!hasCov) {
            return {
              ok: false,
              code: 'SHA_NOT_GREEN',
              rateLimited: false,
              authFailure: false,
            };
          }
        }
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

      const refRes = await ghCall(`/repos/${REPOSITORY}/git/ref/heads/main`);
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

      const pushed = await pushTag({ deployKey, sha, tagRef, cwd });
      if (pushed.ok) return { ok: true };
      if (pushed.workflowPermissionRefused) {
        return {
          ok: false,
          code: 'WORKFLOW_PERMISSION_REFUSED',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: true,
        };
      }
      if (pushed.alreadyExists) {
        const refPath = tagRef.replace(/^refs\//u, '');
        const existing = await ghCall(
          `/repos/${REPOSITORY}/git/ref/${refPath}`
        );
        const obj = existing.json?.object;
        let commitSha = obj?.type === 'commit' ? obj.sha : null;
        if (obj?.type === 'tag' && SHA.test(obj.sha ?? '')) {
          const peeled = await ghCall(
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
        code: pushed.code ?? 'SSH_TAG_PUSH_FAILED',
        rateLimited: Boolean(pushed.rateLimited),
        retryAfterMs: pushed.retryAfterMs,
        authFailure: Boolean(pushed.authFailure),
        workflowPermissionRefused: false,
      };
    },

    async dispatchWorkflow({ app, workflow, ref, sha, inputs, reverifyStop }) {
      assertAllowedDispatchTarget({ app, workflow, ref, sha });
      let res = await ghCall(
        `/repos/${REPOSITORY}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
        {
          method: 'POST',
          body: { ref, inputs, return_run_details: true },
        }
      );
      if (
        res.status === 422 &&
        String(res.json?.message ?? '')
          .toLowerCase()
          .includes('return_run_details')
      ) {
        if (reverifyStop && !(await reverifyStop())) {
          return {
            ok: false,
            code: 'STOPPED_BEFORE_DISPATCH_RETRY',
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
          };
        }
        res = await ghCall(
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
