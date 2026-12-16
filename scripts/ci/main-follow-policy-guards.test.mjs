import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { productionPublicationExemptions } from '../../tuturuuu.ci.ts';
import {
  APP_WORKFLOWS,
  computeAffectedMainFollowApps,
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { runPlanAndEnqueue } from './main-follow-enqueue.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';
import { executePlannedItems } from './main-follow-tagger.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);

function makeGreenGh(sha1, sha2) {
  return (args) => {
    const endpoint = args[1] ?? '';
    if (
      endpoint.includes('/actions/workflows/') &&
      endpoint.includes('/runs')
    ) {
      return {
        workflow_runs: [
          {
            id: 300,
            run_number: 1,
            run_attempt: 1,
            event: 'push',
            head_sha: sha2,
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
    if (endpoint.includes(`/compare/${sha1}...${sha2}`)) {
      return {
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        merge_base_commit: { sha: sha1 },
      };
    }
    throw new Error(`Unexpected gh endpoint: ${endpoint}`);
  };
}

test('L1 (kills MB5): enqueue-time checkHold throw fails closed and skips the app', async () => {
  let enqueuedPayload = null;
  let callsForRoadmap = 0;
  const logs = [];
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
            liveSha: app === 'roadmap' ? SHA1 : SHA2,
            dirty: app === 'roadmap',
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
    gh: makeGreenGh(SHA1, SHA2),
    git: () => SHA2,
    sleep: async () => {},
    // Allow plan step to pass roadmap, then THROW on the enqueue re-read!
    checkHold: (app, opts) => {
      if (app === 'roadmap') {
        callsForRoadmap += 1;
        if (callsForRoadmap >= 2) {
          throw new Error('simulated enqueue policy read error');
        }
        return { held: false, reason: null };
      }
      return checkAutomaticPublicationHold(app, opts);
    },
    log: (line) => logs.push(line),
  });

  assert.ok(callsForRoadmap >= 2, 'Expected both plan and enqueue checkHold');
  assert.equal(
    enqueuedPayload,
    null,
    'Must not enqueue when enqueue checkHold throws'
  );
  assert.ok(
    logs.some((l) => l.includes('simulated enqueue policy read error')),
    'Expected skip log with thrown error reason'
  );
});

test('Entry point 3 (enqueue re-read): live-exempted app admitted by plan is still blocked at enqueue re-read', async () => {
  let enqueuedPayload = null;
  let callsForTasks = 0;
  const logs = [];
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
            liveSha: app === 'tasks' ? SHA1 : SHA2,
            dirty: app === 'tasks',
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
    gh: makeGreenGh(SHA1, SHA2),
    git: () => SHA2,
    sleep: async () => {},
    // Simulate plan allowing tasks, then live policy re-read blocking tasks at enqueue!
    checkHold: (app, opts) => {
      if (app === 'tasks') {
        callsForTasks += 1;
        if (callsForTasks === 1) {
          return { held: false, reason: null };
        }
      }
      return checkAutomaticPublicationHold(app, opts);
    },
    log: (line) => logs.push(line),
  });

  assert.ok(callsForTasks >= 2, 'Expected plan + enqueue re-read checkHold');
  assert.equal(
    enqueuedPayload,
    null,
    'Enqueue re-read must block live-exempted tasks even if plan returned it'
  );
  assert.ok(
    logs.some(
      (l) => l.includes('Skipping tasks at enqueue') && l.includes('held')
    )
  );
});

test('End-to-end live exemptions: zero exempted apps get selected, planned, enqueued, or dispatched across all 4 runtime entry points', async () => {
  const allExempted = Object.keys(productionPublicationExemptions);
  assert.ok(allExempted.includes('calendar'));
  assert.ok(allExempted.includes('drive'));
  assert.ok(allExempted.includes('finance'));
  assert.ok(allExempted.includes('git'));
  assert.ok(allExempted.includes('tasks'));
  assert.ok(allExempted.includes('coordination'));
  assert.ok(allExempted.includes('cron-control'));
  assert.ok(allExempted.includes('devbox-control'));

  // 1. Entry point: computeAffectedMainFollowApps (both isolated and global fail-open)
  const globalSel = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['bun.lock'],
    log: () => {},
  });
  for (const app of allExempted) {
    assert.equal(
      globalSel.apps.includes(app),
      false,
      `computeAffectedMainFollowApps(global) must skip live-exempted ${app}`
    );
  }
  assert.equal(globalSel.apps.includes('roadmap'), true);

  // 2. Entry point: computePerAppAffectedPlan (with all exempted apps dirty=true)
  const planned = computePerAppAffectedPlan({
    rootDir: REPO_ROOT,
    headSha: SHA2,
    appStates: [
      ...allExempted.map((app) => ({ app, liveSha: SHA1, dirty: true })),
      ...MAIN_FOLLOW_ADMITTED_APPS.filter((a) => !allExempted.includes(a)).map(
        (app) => ({
          app,
          liveSha: app === 'roadmap' ? SHA1 : SHA2,
          dirty: app === 'roadmap',
        })
      ),
    ],
    log: () => {},
  });
  for (const app of allExempted) {
    assert.equal(
      planned.includes(app),
      false,
      `computePerAppAffectedPlan must skip live-exempted ${app}`
    );
  }
  assert.deepEqual(planned, ['roadmap']);

  // 3. Entry point: runPlanAndEnqueue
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
            ...allExempted.map((app) => ({
              app,
              liveSha: SHA1,
              dirty: true,
              inFlight: null,
              queued: null,
            })),
            ...MAIN_FOLLOW_ADMITTED_APPS.filter(
              (a) => !allExempted.includes(a)
            ).map((app) => ({
              app,
              liveSha: app === 'roadmap' ? SHA1 : SHA2,
              dirty: app === 'roadmap',
              inFlight: null,
              queued: null,
            })),
          ],
        });
      }
      if (parsed.pathname === '/v1/main-follow/enqueue') {
        enqueuedPayload = JSON.parse(init.body);
        return Response.json({ ok: true, results: [] });
      }
      return Response.json({}, { status: 404 });
    },
    gh: makeGreenGh(SHA1, SHA2),
    git: () => SHA2,
    sleep: async () => {},
    log: () => {},
  });
  const enqueuedApps = (enqueuedPayload?.items ?? []).map((i) => i.app);
  assert.deepEqual(enqueuedApps, ['roadmap']);
  for (const app of allExempted) {
    assert.equal(enqueuedApps.includes(app), false, `enqueued ${app}`);
  }

  // 4. Entry point: executePlannedItems (even if coordinator hands claims for every exempted app)
  const tagged = [];
  const dispatched = [];
  const claim = (app) => ({
    app,
    sha: SHA2,
    dispatchId: `${app}:${SHA2}:1:112233445566`,
    observedCurrentSha: null,
    stopRevision: 0,
  });
  const execRes = await executePlannedItems({
    planned: [...allExempted.map(claim), claim('roadmap')],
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
        return { ok: true, runId: 900 };
      },
    },
    log: () => {},
  });
  assert.deepEqual(tagged, ['roadmap']);
  assert.deepEqual(dispatched, ['roadmap']);
  assert.equal(execRes.dispatched, 1);
  for (const app of allExempted) {
    const out = execRes.outcomes.find((o) => o.payload.app === app);
    assert.equal(out?.kind, 'fail', app);
    assert.equal(out?.payload.reason, 'PRODUCTION_PUBLICATION_HELD', app);
  }
  // Ensure every catalog app in APP_WORKFLOWS matches CATALOG_BY_APP
  for (const [app, wf] of Object.entries(APP_WORKFLOWS)) {
    assert.equal(wf, CATALOG_BY_APP[app]?.workflow, app);
  }
});
