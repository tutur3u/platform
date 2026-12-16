import assert from 'node:assert/strict';
import test from 'node:test';
import { runPlanAndEnqueue } from './main-follow-enqueue.mjs';
import {
  createTaggerClient,
  executePlannedItems,
} from './main-follow-tagger.mjs';

const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const FLOOR = '0'.repeat(40);
const DUMMY_KEY = 'stub-deploy-key';

test('H2: verifyLiveNotAdvanced fails closed unless envStopped === false', async () => {
  const mk = (liveResp) =>
    createTaggerClient({
      deployKey: DUMMY_KEY,
      githubToken: 'ghs_actions_write_token',
      s1FloorSha: FLOOR,
      checkLocalAncestor: null,
      fetch: async () => {
        throw new Error('must not call GitHub when envStopped is not false');
      },
      readLiveSha: async () => liveResp,
    });

  const stopped = await mk({
    ok: true,
    currentSha: null,
    envStopped: true,
  }).verifyLiveNotAdvanced({
    app: 'calendar',
    sha: SHA2,
    observedCurrentSha: null,
  });
  assert.equal(stopped.ok, false);
  assert.equal(stopped.code, 'ENV_STOPPED');

  const missingFlag = await mk({
    ok: true,
    currentSha: null,
  }).verifyLiveNotAdvanced({
    app: 'calendar',
    sha: SHA2,
    observedCurrentSha: null,
  });
  assert.equal(missingFlag.ok, false);
  assert.equal(missingFlag.code, 'ENV_STOPPED');
});

test('H4: verifyGreenSha uses githubToken for /actions/*, selects newest run, and propagates authFailure + jobs rateLimited', async () => {
  const actionsAuthHeaders = [];

  const clientWithGhToken = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_read_token',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/actions/')) {
        actionsAuthHeaders.push(init.headers?.Authorization);
      }
      if (u.includes('/runs?')) {
        // Older run succeeded, NEWEST run_number failed -> MUST reject!
        return Response.json({
          workflow_runs: [
            {
              id: 10,
              run_number: 1,
              run_attempt: 1,
              head_sha: SHA2,
              head_branch: 'main',
              event: 'push',
              repository: { full_name: 'tutur3u/platform' },
              head_repository: { full_name: 'tutur3u/platform' },
              status: 'completed',
              conclusion: 'success',
            },
            {
              id: 20,
              run_number: 2,
              run_attempt: 1,
              head_sha: SHA2,
              head_branch: 'main',
              event: 'push',
              repository: { full_name: 'tutur3u/platform' },
              head_repository: { full_name: 'tutur3u/platform' },
              status: 'completed',
              conclusion: 'failure',
            },
          ],
        });
      }
      return Response.json({}, { status: 200 });
    },
  });

  const newestFailed = await clientWithGhToken.verifyGreenSha({
    sha: SHA2,
    newestGreenSha: SHA2,
  });
  assert.equal(newestFailed.ok, false);
  assert.equal(newestFailed.code, 'SHA_NOT_GREEN');
  assert.equal(actionsAuthHeaders[0], 'Bearer ghs_actions_read_token');

  // 403 permission denied on /actions/* propagates authFailure: true.
  const authFailClient = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_read_token',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async () =>
      Response.json(
        { message: 'Resource not accessible by integration' },
        { status: 403 }
      ),
  });
  const authRes = await authFailClient.verifyGreenSha({
    sha: SHA2,
    newestGreenSha: SHA2,
  });
  assert.equal(authRes.ok, false);
  assert.equal(authRes.authFailure, true);

  // jobsRes 403 secondary rate limit MUST propagate rateLimited + retryAfterMs through executePlannedItems.
  const jobsRlClient = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_read_token',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    readLiveSha: async () => ({
      ok: true,
      currentSha: null,
      envStopped: false,
    }),
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('/runs?')) {
        return Response.json({
          workflow_runs: [
            {
              id: 42,
              run_number: 5,
              run_attempt: 1,
              head_sha: SHA2,
              head_branch: 'main',
              event: 'push',
              repository: { full_name: 'tutur3u/platform' },
              head_repository: { full_name: 'tutur3u/platform' },
              status: 'completed',
              conclusion: 'success',
            },
          ],
        });
      }
      if (u.includes('/jobs?')) {
        return Response.json(
          { message: 'You have exceeded a secondary rate limit.' },
          { status: 403, headers: { 'retry-after': '120' } }
        );
      }
      return Response.json({}, { status: 200 });
    },
  });
  const execRes = await executePlannedItems({
    planned: [
      {
        app: 'roadmap',
        sha: SHA2,
        dispatchId: `roadmap:${SHA2}:1:abcdefabcdef`,
        observedCurrentSha: null,
        stopRevision: 0,
      },
    ],
    newestGreenSha: SHA2,
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger: jobsRlClient,
    log: () => {},
  });
  assert.equal(execRes.dispatched, 0);
  assert.equal(execRes.outcomes[0].payload.rateLimited, true);
  assert.equal(execRes.outcomes[0].payload.retryAfterMs, 120_000);
});

test('N3: runPlanAndEnqueue refreshes /state after Step 2 /report so Step 4 uses updated inFlight', async () => {
  const S0 = 'a'.repeat(40);
  const S1 = 'b'.repeat(40);
  const S2 = 'c'.repeat(40);
  let reported = false;
  let enqueuePayload = null;
  let stateReads = 0;

  const makeApps = (withInFlight) => [
    {
      app: 'roadmap',
      liveSha: S0,
      dirty: true,
      inFlight: withInFlight
        ? {
            sha: S1,
            dispatchId: `roadmap:${S1}:1:deadbeefcafe`,
            workflow: 'serving-workers-production.yaml',
            dispatchedAt: Date.parse('2026-12-16T10:00:00Z'),
          }
        : null,
      queued: null,
      lastFailedSha: withInFlight ? null : S1,
    },
  ];

  const fetchImpl = async (url, init) => {
    const parsed = new URL(String(url));
    if (parsed.origin === 'https://oidc.local') {
      return Response.json({ value: 'oidc-jwt' });
    }
    if (parsed.pathname === '/v1/main-follow/state') {
      stateReads += 1;
      return Response.json({
        meta: { stopped: false },
        hasDueWork: false,
        apps: makeApps(!reported),
      });
    }
    if (parsed.pathname === '/v1/main-follow/report') {
      reported = true;
      return Response.json({ ok: true, applied: true });
    }
    if (parsed.pathname === '/v1/main-follow/enqueue') {
      enqueuePayload = JSON.parse(init.body);
      return Response.json({ ok: true, results: [] });
    }
    return Response.json({}, { status: 404 });
  };

  const gh = (args) => {
    const endpoint = args[1] ?? '';
    if (endpoint.includes('serving-workers-production.yaml/runs')) {
      return {
        workflow_runs: [
          {
            id: 777,
            event: 'workflow_dispatch',
            head_sha: S1,
            head_branch: `release/roadmap/${S1.slice(0, 12)}`,
            repository: { full_name: 'tutur3u/platform' },
            status: 'completed',
            conclusion: 'failure',
            created_at: '2026-12-16T10:01:00Z',
          },
        ],
      };
    }
    if (
      endpoint.includes('/actions/workflows/') &&
      endpoint.includes('/runs')
    ) {
      return {
        workflow_runs: [
          {
            id: 999,
            run_number: 1,
            run_attempt: 1,
            event: 'push',
            head_sha: S2,
            head_branch: 'main',
            repository: { full_name: 'tutur3u/platform' },
            head_repository: { full_name: 'tutur3u/platform' },
            status: 'completed',
            conclusion: 'success',
          },
        ],
      };
    }
    if (endpoint.includes('/jobs')) {
      return {
        jobs: [
          {
            name: 'Run tests and collect coverage',
            status: 'completed',
            conclusion: 'success',
          },
        ],
      };
    }
    if (endpoint.includes(`/compare/${S0}...${S2}`)) {
      return {
        status: 'ahead',
        ahead_by: 2,
        behind_by: 0,
        merge_base_commit: { sha: S0 },
      };
    }
    if (endpoint.includes(`/compare/${S1}...${S2}`)) {
      return {
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        merge_base_commit: { sha: S1 },
      };
    }
    throw new Error(`Unexpected gh endpoint: ${endpoint}`);
  };

  await runPlanAndEnqueue({
    env: {
      DEPLOY_COORDINATOR_ORIGIN: 'https://coord.test',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.local/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'bearer',
      GITHUB_EVENT_NAME: 'workflow_run',
      MAIN_FOLLOW_SHA: S2,
    },
    fetch: fetchImpl,
    gh,
    git: () => S2,
    sleep: async () => {},
    log: () => {},
  });

  assert.equal(reported, true);
  assert.ok(
    stateReads >= 3,
    `expected /state refresh between /report and /enqueue, got ${stateReads} reads`
  );
  const roadmapItem = enqueuePayload?.items?.find((i) => i.app === 'roadmap');
  assert.ok(roadmapItem, 'roadmap should be enqueued');
  assert.equal(roadmapItem.ancestry.expectedInFlightSha, null);
  assert.equal(roadmapItem.ancestry.vsInFlight, 'none');
});

test('N4: executePlannedItems continues on per-app refusal and fails all remaining items on global stop', async () => {
  const mkItem = (app, sha) => ({
    app,
    sha,
    dispatchId: `${app}:${sha}:1:112233445566`,
    observedCurrentSha: null,
    stopRevision: 0,
  });

  const dispatchedApps = [];
  const stubTagger = {
    verifyLiveNotAdvanced: async () => ({ ok: true }),
    verifyShaStillGreen: async () => ({ ok: true }),
    createReleaseTag: async () => ({ ok: true }),
    dispatchWorkflow: async ({ app }) => {
      dispatchedApps.push(app);
      return { ok: true, runId: 100 };
    },
  };

  // Case 1: per-app APP_HELD on roadmap must NOT break out of learn!
  const perAppRes = await executePlannedItems({
    planned: [mkItem('roadmap', SHA1), mkItem('learn', SHA1)],
    newestGreenSha: SHA1,
    coordinator: {
      verifyStop: async ({ app }) =>
        app === 'roadmap'
          ? { ok: true, value: { allowed: false, reason: 'APP_HELD' } }
          : { ok: true, value: { allowed: true } },
    },
    tagger: stubTagger,
    log: () => {},
  });
  assert.deepEqual(dispatchedApps, ['learn']);
  assert.equal(perAppRes.dispatched, 1);
  assert.equal(perAppRes.outcomes.length, 2);
  assert.equal(perAppRes.outcomes[0].kind, 'fail');
  assert.equal(perAppRes.outcomes[0].payload.app, 'roadmap');
  assert.equal(perAppRes.outcomes[0].payload.reason, 'APP_HELD');
  assert.equal(perAppRes.outcomes[1].kind, 'confirm');
  assert.equal(perAppRes.outcomes[1].payload.app, 'learn');

  // Case 2: global STOPPED on first item must emit fail outcomes for ALL remaining items
  const globalStopRes = await executePlannedItems({
    planned: [mkItem('roadmap', SHA1), mkItem('learn', SHA1)],
    newestGreenSha: SHA1,
    coordinator: {
      verifyStop: async () => ({
        ok: true,
        value: { allowed: false, reason: 'STOPPED' },
      }),
    },
    tagger: stubTagger,
    log: () => {},
  });
  assert.equal(globalStopRes.dispatched, 0);
  assert.equal(globalStopRes.outcomes.length, 2);
  assert.deepEqual(
    globalStopRes.outcomes.map((o) => ({
      app: o.payload.app,
      kind: o.kind,
      reason: o.payload.reason,
    })),
    [
      { app: 'roadmap', kind: 'fail', reason: 'STOPPED' },
      { app: 'learn', kind: 'fail', reason: 'STOPPED' },
    ]
  );

  // Case 3: coordinator verifyStop HTTP/network error (!ok) emits VERIFY_STOP_UNAVAILABLE
  // (bounded infra retry), NOT STOPPED_BEFORE_TAG
  const verifyErrRes = await executePlannedItems({
    planned: [mkItem('roadmap', SHA1), mkItem('learn', SHA1)],
    newestGreenSha: SHA1,
    coordinator: {
      verifyStop: async () => ({ ok: false, code: 'HTTP_503' }),
    },
    tagger: stubTagger,
    log: () => {},
  });
  assert.deepEqual(
    verifyErrRes.outcomes.map((o) => ({
      app: o.payload.app,
      kind: o.kind,
      reason: o.payload.reason,
    })),
    [
      { app: 'roadmap', kind: 'fail', reason: 'VERIFY_STOP_UNAVAILABLE' },
      { app: 'learn', kind: 'fail', reason: 'VERIFY_STOP_UNAVAILABLE' },
    ]
  );
});
