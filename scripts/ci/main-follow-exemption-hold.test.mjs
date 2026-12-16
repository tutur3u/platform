import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ci } from '../../tuturuuu.ci.ts';
import {
  computeAffectedMainFollowApps,
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';
import { runPlanAndEnqueue } from './main-follow-enqueue.mjs';
import {
  checkAutomaticPublicationHold,
  executePlannedItems,
  resolvePolicyWorkflowKey,
} from './main-follow-tagger.mjs';
import { productionPublicationHold } from './production-publication-policy.ts';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

const EXEMPTED_APPS = Object.freeze([
  'calendar',
  'drive',
  'finance',
  'chat',
  'cms',
  'docs-app',
  'forms',
  'inventory',
  'marketing',
  'pay',
  'rewise',
  'sheets',
  'shortener',
  'slides',
  'storefront',
  'workspace',
  'git',
]);

const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);

test('Exemption hold: none of the 17 exempted apps (including git via serving) are admitted or selected on isolated or global changes', () => {
  for (const app of EXEMPTED_APPS) {
    const hold = productionPublicationHold(`${app}-cloudflare.yaml`, {
      automatic: true,
    });
    assert.ok(
      typeof hold === 'string' && hold.length > 0,
      `Expected automatic publication hold for ${app}`
    );
    assert.equal(
      MAIN_FOLLOW_ADMITTED_APPS.includes(app),
      false,
      `Exempted app ${app} must NOT be in MAIN_FOLLOW_ADMITTED_APPS`
    );
    const isolated = computeAffectedMainFollowApps({
      rootDir: REPO_ROOT,
      changedFiles: [`apps/${app}/src/page.tsx`],
    });
    assert.equal(
      isolated.apps.includes(app),
      false,
      `Exempted app ${app} must not be selected on isolated change`
    );
  }

  // Global fail-open (bun.lock) must STILL exclude all 17 exempted apps
  const globalPlan = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['bun.lock'],
  });
  for (const app of EXEMPTED_APPS) {
    assert.equal(
      globalPlan.apps.includes(app),
      false,
      `Exempted app ${app} must not be selected on global fail-open`
    );
  }
});

test('Exemption hold: plan/enqueue skips all 17 exempted apps even when dirty=true and logs each skip with its reason', async () => {
  const logs = [];
  const plan = computePerAppAffectedPlan({
    rootDir: REPO_ROOT,
    headSha: SHA2,
    appStates: [
      ...EXEMPTED_APPS.map((app) => ({ app, liveSha: SHA1, dirty: true })),
      { app: 'tasks', liveSha: SHA1, dirty: true },
    ],
    log: (line) => logs.push(line),
  });
  for (const app of EXEMPTED_APPS) {
    assert.equal(
      plan.includes(app),
      false,
      `Dirty exempted app ${app} must be skipped in computePerAppAffectedPlan`
    );
    assert.ok(
      logs.some(
        (line) =>
          line.includes(app) && line.includes('held from automatic publication')
      ),
      `Expected skip log with reason for ${app}; got:\n${logs.join('\n')}`
    );
  }
  assert.equal(plan.includes('tasks'), true);

  // End-to-end runPlanAndEnqueue must never enqueue any exempted app (including calendar & git)
  const enqueueLogs = [];
  let enqueuedPayload = null;
  await runPlanAndEnqueue({
    env: {
      DEPLOY_COORDINATOR_ORIGIN: 'https://coord.test',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.local/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'bearer',
      GITHUB_EVENT_NAME: 'workflow_run',
      MAIN_FOLLOW_SHA: SHA2,
    },
    fetch: async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.origin === 'https://oidc.local') {
        return Response.json({ value: 'oidc-jwt' });
      }
      if (parsed.pathname === '/v1/main-follow/state') {
        return Response.json({
          meta: { stopped: false },
          hasDueWork: false,
          apps: [
            ...MAIN_FOLLOW_ADMITTED_APPS.filter((a) => a !== 'tasks').map(
              (app) => ({
                app,
                liveSha: SHA2,
                dirty: false,
                inFlight: null,
                queued: null,
              })
            ),
            {
              app: 'calendar',
              liveSha: SHA1,
              dirty: true,
              inFlight: null,
              queued: null,
            },
            {
              app: 'drive',
              liveSha: SHA1,
              dirty: true,
              inFlight: null,
              queued: null,
            },
            {
              app: 'git',
              liveSha: SHA1,
              dirty: true,
              inFlight: null,
              queued: null,
            },
            {
              app: 'tasks',
              liveSha: SHA1,
              dirty: true,
              inFlight: null,
              queued: null,
            },
          ],
        });
      }
      if (parsed.pathname === '/v1/main-follow/enqueue') {
        enqueuedPayload = JSON.parse(init.body);
        return Response.json({ ok: true, results: [] });
      }
      return Response.json({}, { status: 404 });
    },
    gh: (args) => {
      const endpoint = args[1] ?? '';
      if (
        endpoint.includes('/actions/workflows/') &&
        endpoint.includes('/runs')
      ) {
        return {
          workflow_runs: [
            {
              id: 100,
              run_number: 1,
              run_attempt: 1,
              event: 'push',
              head_sha: SHA2,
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
      if (endpoint.includes(`/compare/${SHA1}...${SHA2}`)) {
        return {
          status: 'ahead',
          ahead_by: 1,
          behind_by: 0,
          merge_base_commit: { sha: SHA1 },
        };
      }
      throw new Error(`Unexpected gh endpoint: ${endpoint}`);
    },
    git: () => SHA2,
    sleep: async () => {},
    log: (line) => enqueueLogs.push(line),
  });

  const enqueuedApps = (enqueuedPayload?.items ?? []).map((i) => i.app);
  assert.deepEqual(enqueuedApps, ['tasks']);
  for (const app of ['calendar', 'drive', 'git']) {
    assert.ok(
      enqueueLogs.some(
        (line) =>
          line.includes(app) && line.includes('held from automatic publication')
      ),
      `Expected runPlanAndEnqueue skip log with reason for ${app}`
    );
  }
});

test('Exemption hold: dispatch-time re-read blocks exempted apps, policy changes between plan and dispatch, and unreadable policy (fail closed)', async () => {
  const mkClaim = (app) => ({
    app,
    sha: SHA2,
    dispatchId: `${app}:${SHA2}:1:112233445566`,
    observedCurrentSha: null,
    stopRevision: 0,
  });

  // 1. Even if coordinator already handed Job 2 claims for all 17 exempted apps
  //    (16 catalog apps + git via serving route), executePlannedItems MUST refuse
  //    to tag or dispatch ANY of them and still dispatch tasks!
  assert.equal(resolvePolicyWorkflowKey('git'), 'git-cloudflare.yaml');
  const gitHold = checkAutomaticPublicationHold('git');
  assert.equal(gitHold.held, true);
  assert.match(gitHold.reason, /held from automatic publication/u);

  const dispatched = [];
  const tagged = [];
  const logs = [];
  const stubTagger = {
    verifyLiveNotAdvanced: async () => ({ ok: true }),
    verifyGreenSha: async () => ({ ok: true }),
    createReleaseTag: async ({ app }) => {
      tagged.push(app);
      return { ok: true };
    },
    dispatchWorkflow: async ({ app }) => {
      dispatched.push(app);
      return { ok: true, runId: 500 };
    },
  };

  const res = await executePlannedItems({
    planned: [
      ...EXEMPTED_APPS.map((app) =>
        app === 'git'
          ? {
              ...mkClaim('git'),
              workflow: 'serving-workers-production.yaml',
            }
          : mkClaim(app)
      ),
      mkClaim('tasks'),
    ],
    newestGreenSha: SHA2,
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger: stubTagger,
    log: (line) => logs.push(line),
  });

  assert.deepEqual(tagged, ['tasks']);
  assert.deepEqual(dispatched, ['tasks']);
  assert.equal(res.dispatched, 1);
  for (const app of EXEMPTED_APPS) {
    const out = res.outcomes.find((o) => o.payload.app === app);
    assert.ok(out, `Expected fail outcome for exempted app ${app}`);
    assert.equal(out.kind, 'fail');
    assert.equal(out.payload.reason, 'PRODUCTION_PUBLICATION_HELD');
    assert.ok(
      logs.some(
        (line) =>
          line.includes(app) && line.includes('held from automatic publication')
      ),
      `Expected dispatch skip log with reason for ${app}`
    );
  }

  // 2. Policy change between plan and dispatch (e.g. tasks exempted after Job 1 planned it)
  //    AND serving route for git (simulated policy lookup) MUST be refused at dispatch time.
  const policyChangeLogs = [];
  let policyChangeDispatched = 0;
  const changedRes = await executePlannedItems({
    planned: [mkClaim('tasks')],
    newestGreenSha: SHA2,
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger: {
      ...stubTagger,
      createReleaseTag: async () => {
        policyChangeDispatched += 1;
        return { ok: true };
      },
      dispatchWorkflow: async () => {
        policyChangeDispatched += 1;
        return { ok: true, runId: 501 };
      },
    },
    checkPublicationHold: async (app) =>
      app === 'tasks'
        ? {
            held: true,
            reason:
              'held from automatic publication: mid-flight incident exemption added after plan',
          }
        : { held: false, reason: null },
    log: (line) => policyChangeLogs.push(line),
  });
  assert.equal(policyChangeDispatched, 0);
  assert.equal(changedRes.dispatched, 0);
  assert.equal(changedRes.outcomes[0].kind, 'fail');
  assert.equal(
    changedRes.outcomes[0].payload.reason,
    'PRODUCTION_PUBLICATION_HELD'
  );
  assert.ok(
    policyChangeLogs.some((line) =>
      line.includes('mid-flight incident exemption added after plan')
    )
  );

  // 3. Unreadable / throwing policy at dispatch time MUST fail closed (never tag/dispatch!)
  let failClosedDispatched = 0;
  const failClosedLogs = [];
  const failClosedRes = await executePlannedItems({
    planned: [mkClaim('tasks')],
    newestGreenSha: SHA2,
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger: {
      ...stubTagger,
      createReleaseTag: async () => {
        failClosedDispatched += 1;
        return { ok: true };
      },
      dispatchWorkflow: async () => {
        failClosedDispatched += 1;
        return { ok: true, runId: 502 };
      },
    },
    checkPublicationHold: async () => {
      throw new Error('EACCES: tuturuuu.ci.ts unreadable');
    },
    log: (line) => failClosedLogs.push(line),
  });
  assert.equal(failClosedDispatched, 0);
  assert.equal(failClosedRes.dispatched, 0);
  assert.equal(failClosedRes.outcomes[0].kind, 'fail');
  assert.equal(
    failClosedRes.outcomes[0].payload.reason,
    'PRODUCTION_PUBLICATION_HELD'
  );
  assert.ok(
    failClosedLogs.some((line) => line.includes('tuturuuu.ci.ts unreadable'))
  );
});

test('L-B: sharedWorkflow switchboard hold is enforced at dispatch and enqueue re-reads', async () => {
  const mkClaim = (app) => ({
    app,
    sha: SHA2,
    dispatchId: `${app}:${SHA2}:1:112233445566`,
    observedCurrentSha: null,
    stopRevision: 0,
  });

  // Behavioural reproducer: flip wave1-native-production.yaml=false in switchboard.
  // An already-queued mail claim MUST be blocked at dispatch time (not dispatched!).
  const prevWave1 = ci['wave1-native-production.yaml'];
  ci['wave1-native-production.yaml'] = false;
  try {
    const tagged = [];
    const dispatched = [];
    const logs = [];
    const res = await executePlannedItems({
      planned: [mkClaim('mail')],
      newestGreenSha: SHA2,
      coordinator: {
        verifyStop: async () => ({ ok: true, value: { allowed: true } }),
      },
      tagger: {
        verifyLiveNotAdvanced: async () => ({ ok: true }),
        verifyGreenSha: async () => ({ ok: true }),
        createReleaseTag: async ({ app }) => {
          tagged.push(app);
          return { ok: true };
        },
        dispatchWorkflow: async ({ app }) => {
          dispatched.push(app);
          return { ok: true, runId: 600 };
        },
      },
      log: (line) => logs.push(line),
    });
    assert.deepEqual(tagged, []);
    assert.deepEqual(dispatched, []);
    assert.equal(res.dispatched, 0);
    assert.equal(res.outcomes[0].kind, 'fail');
    assert.equal(res.outcomes[0].payload.reason, 'PRODUCTION_PUBLICATION_HELD');
    assert.ok(
      logs.some((l) => l.includes('wave1-native-production.yaml')),
      `Expected skip log naming sharedWorkflow; got: ${logs.join('\n')}`
    );
  } finally {
    ci['wave1-native-production.yaml'] = prevWave1;
  }

  // Enqueue re-read MUST also pass sharedWorkflow='wave1-native-production.yaml' for mail.
  const observedSharedWorkflows = [];
  let enqueuedPayload = null;
  await runPlanAndEnqueue({
    env: {
      DEPLOY_COORDINATOR_ORIGIN: 'https://coord.test',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.local/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'bearer',
      GITHUB_EVENT_NAME: 'workflow_run',
      MAIN_FOLLOW_SHA: SHA2,
    },
    fetch: async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.origin === 'https://oidc.local') {
        return Response.json({ value: 'oidc-jwt' });
      }
      if (parsed.pathname === '/v1/main-follow/state') {
        return Response.json({
          meta: { stopped: false },
          hasDueWork: false,
          apps: MAIN_FOLLOW_ADMITTED_APPS.map((app) => ({
            app,
            liveSha: app === 'mail' ? SHA1 : SHA2,
            dirty: app === 'mail',
            inFlight: null,
            queued: null,
          })),
        });
      }
      if (parsed.pathname === '/v1/main-follow/enqueue') {
        enqueuedPayload = JSON.parse(init.body);
        return Response.json({ ok: true, results: [] });
      }
      return Response.json({}, { status: 404 });
    },
    gh: (args) => {
      const endpoint = args[1] ?? '';
      if (
        endpoint.includes('/actions/workflows/') &&
        endpoint.includes('/runs')
      ) {
        return {
          workflow_runs: [
            {
              id: 200,
              run_number: 1,
              run_attempt: 1,
              event: 'push',
              head_sha: SHA2,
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
      if (endpoint.includes(`/compare/${SHA1}...${SHA2}`)) {
        return {
          status: 'ahead',
          ahead_by: 1,
          behind_by: 0,
          merge_base_commit: { sha: SHA1 },
        };
      }
      throw new Error(`Unexpected gh endpoint: ${endpoint}`);
    },
    git: () => SHA2,
    sleep: async () => {},
    checkHold: (app, opts) => {
      if (app === 'mail') observedSharedWorkflows.push(opts?.sharedWorkflow);
      return checkAutomaticPublicationHold(app, opts);
    },
    log: () => {},
  });
  assert.ok(observedSharedWorkflows.length >= 2);
  for (const wf of observedSharedWorkflows) {
    assert.equal(
      wf,
      'wave1-native-production.yaml',
      'Both plan and enqueue checkHold calls must pass sharedWorkflow'
    );
  }
  assert.deepEqual(
    (enqueuedPayload?.items ?? []).map((i) => i.app),
    ['mail']
  );
});

test('L-A: malformed policy/hold results and smuggled fields fail closed across policy helper, plan, and dispatch', async () => {
  // M6: malformed holdFn returns and non-string app inputs fail closed
  for (const bad of [
    {},
    { reason: 'x' },
    1,
    true,
    '',
    '   ',
    null,
    ['held'],
    Symbol('s'),
  ]) {
    const r = checkAutomaticPublicationHold('tasks', { holdFn: () => bad });
    assert.equal(
      r.held,
      true,
      `Expected fail-closed for holdFn -> ${typeof bad === 'symbol' ? 'symbol' : JSON.stringify(bad)}`
    );
  }
  for (const badApp of [
    undefined,
    null,
    42,
    ['calendar'],
    { toString: () => 'tasks' },
  ]) {
    assert.equal(checkAutomaticPublicationHold(badApp).held, true);
  }

  // M3: malformed checkPublicationHold results at dispatch time fail closed
  const claim = (app) => ({
    app,
    sha: SHA2,
    dispatchId: `${app}:${SHA2}:1:aabbccddeeff`,
    observedCurrentSha: null,
    stopRevision: 0,
  });
  for (const bad of [
    undefined,
    null,
    'no',
    0,
    false,
    {},
    { held: 0 },
    { held: 'false' },
    { held: null },
    { held: undefined, reason: { x: 1 } },
  ]) {
    const tagged = [];
    const dispatched = [];
    const res = await executePlannedItems({
      planned: [claim('tasks')],
      newestGreenSha: SHA2,
      coordinator: {
        verifyStop: async () => ({ ok: true, value: { allowed: true } }),
      },
      tagger: {
        verifyLiveNotAdvanced: async () => ({ ok: true }),
        verifyGreenSha: async () => ({ ok: true }),
        createReleaseTag: async ({ app }) => {
          tagged.push(app);
          return { ok: true };
        },
        dispatchWorkflow: async ({ app }) => {
          dispatched.push(app);
          return { ok: true, runId: 1 };
        },
      },
      checkPublicationHold: async () => bad,
      log: () => {},
    });
    assert.equal(
      tagged.length + dispatched.length,
      0,
      `Dispatch must fail closed on bad=${JSON.stringify(bad)}`
    );
    assert.equal(res.outcomes[0].payload.reason, 'PRODUCTION_PUBLICATION_HELD');
  }

  // Smuggled non-string app variants never pass dispatch-time re-read
  for (const raw of [
    { ...claim('calendar'), app: ['calendar'] },
    { ...claim('calendar'), app: { toString: () => 'calendar' } },
    {
      ...claim('calendar'),
      workflow: 'tasks-cloudflare.yaml',
      inputs: { app: 'calendar' },
    },
  ]) {
    const tagged = [];
    const dispatched = [];
    await executePlannedItems({
      planned: [raw],
      newestGreenSha: SHA2,
      coordinator: {
        verifyStop: async () => ({ ok: true, value: { allowed: true } }),
      },
      tagger: {
        verifyLiveNotAdvanced: async () => ({ ok: true }),
        verifyGreenSha: async () => ({ ok: true }),
        createReleaseTag: async ({ app }) => {
          tagged.push(app);
          return { ok: true };
        },
        dispatchWorkflow: async ({ app }) => {
          dispatched.push(app);
          return { ok: true, runId: 1 };
        },
      },
      log: () => {},
    });
    assert.equal(tagged.length + dispatched.length, 0);
  }

  // M7: plan fails closed when checkHold throws or returns a malformed object
  assert.deepEqual(
    computePerAppAffectedPlan({
      rootDir: REPO_ROOT,
      headSha: SHA2,
      appStates: [{ app: 'tasks', liveSha: null, dirty: true }],
      checkHold: () => {
        throw new Error('unreadable');
      },
      log: () => {},
    }),
    []
  );
  assert.deepEqual(
    computePerAppAffectedPlan({
      rootDir: REPO_ROOT,
      headSha: SHA2,
      appStates: [{ app: 'tasks', liveSha: null, dirty: true }],
      checkHold: () => ({ held: 'no' }),
      log: () => {},
    }),
    []
  );
});
