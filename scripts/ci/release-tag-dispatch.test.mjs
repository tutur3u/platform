import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { evaluateExpression } from './github-expression-test-helper.js';
import {
  isAllowedReleaseDispatchRef,
  parseReleaseTagRef,
  requireMainDispatchPin,
} from './independent-release-ci.mjs';
import {
  admittedSource,
  checkCurrentProduction,
} from './satellite-workers-production.mjs';
import { tasksReleaseFence } from './tasks-release-fence.mjs';
import { wave1ReleaseRef } from './wave1-independent-publication.mjs';
import { readWorkflow } from './workflow-yaml-test-helper.js';

const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const OFF = '9'.repeat(40);
const SHA1_12 = SHA1.slice(0, 12);

const RELEASE_ENVIRONMENTS = [
  'cloudflare-release-production',
  'coordination-production',
  'cron-control-production',
  'deploy-coordinator-production',
  'devbox-control-production',
  'mastermind-production',
  'satellite-chat-production',
  'satellite-cms-production',
  'satellite-docs-app-production',
  'satellite-external-production',
  'satellite-forms-production',
  'satellite-inventory-production',
  'satellite-marketing-production',
  'satellite-pay-production',
  'satellite-rewise-production',
  'satellite-sheets-production',
  'satellite-shortener-production',
  'satellite-slides-production',
  'satellite-storefront-production',
  'satellite-workspace-production',
  'tasks-production',
  'wave1-apps-production',
  'wave1-calendar-production',
  'wave1-drive-production',
  'wave1-finance-production',
  'wave1-mail-production',
];

function envTargetMatchesRelease(envDef) {
  const name = typeof envDef === 'string' ? envDef : envDef?.name;
  if (typeof name !== 'string') return false;
  if (RELEASE_ENVIRONMENTS.includes(name)) return true;
  if (/^satellite-\$\{\{.*\}\}-production$/u.test(name)) return true;
  if (
    /wave1-\$\{\{.*\}\}-production|format\('wave1-\{0\}-production'/u.test(name)
  ) {
    return true;
  }
  return false;
}

function transitiveNeeds(jobs, jobId, seen = new Set()) {
  const job = jobs[jobId];
  if (!job?.needs) return seen;
  const list = Array.isArray(job.needs) ? job.needs : [job.needs];
  for (const dep of list) {
    if (!seen.has(dep)) {
      seen.add(dep);
      transitiveNeeds(jobs, dep, seen);
    }
  }
  return seen;
}

test('every workflow targeting any of the 26 release environments enforces an environmentless inline main-reachability gate', () => {
  assert.equal(RELEASE_ENVIRONMENTS.length, 26);
  const workflowsDir = new URL('../../.github/workflows', import.meta.url);
  const files = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/u.test(f));
  const matchedWorkflows = [];

  for (const file of files) {
    const workflow = readWorkflow(file);
    const jobs = workflow.jobs ?? {};
    const envJobs = Object.entries(jobs).filter(([, job]) =>
      envTargetMatchesRelease(job.environment)
    );
    if (envJobs.length === 0) continue;
    matchedWorkflows.push(file);

    // No workflows permission anywhere in a release-environment workflow.
    assert.equal(
      workflow.permissions?.workflows,
      undefined,
      `${file}: top-level workflows permission forbidden`
    );
    for (const [id, job] of Object.entries(jobs)) {
      assert.equal(
        job.permissions?.workflows,
        undefined,
        `${file}:${id}: workflows permission forbidden`
      );
    }

    // Must start with an environmentless inline-only verify-main-reachability gate.
    const gate = jobs['verify-main-reachability'];
    assert.ok(gate, `${file}: missing verify-main-reachability job`);
    assert.equal(
      gate.environment,
      undefined,
      `${file}: verify-main-reachability must have no environment`
    );
    assert.ok(
      Array.isArray(gate.steps) && gate.steps.length > 0,
      `${file}: verify-main-reachability must have inline steps`
    );
    for (const step of gate.steps) {
      assert.equal(
        step.uses,
        undefined,
        `${file}: verify-main-reachability must not use actions (${step.uses})`
      );
      assert.ok(
        typeof step.run === 'string' && step.run.length > 0,
        `${file}: verify-main-reachability steps must be inline run scripts`
      );
      assert.doesNotMatch(
        step.run,
        /(?:^|\s|\.?\/)(?:scripts\/|\.github\/actions\/)/u,
        `${file}: verify-main-reachability must not execute untrusted repo scripts`
      );
    }
    const gateScript = gate.steps.map((s) => s.run).join('\n');
    assert.match(
      gateScript,
      /refs\/heads\/main/u,
      `${file}: gate must check refs/heads/main`
    );
    assert.match(
      gateScript,
      /compare\/\$\{TARGET_SHA\}\.\.\.\$\{main_sha\}|merge-base --is-ancestor/u,
      `${file}: gate must verify ancestry against main`
    );
    const mainOnlyWorkflows = new Set([
      'coordinator-db-production-state.yaml',
      'coordinator-roadmap-status.yaml',
      'finance-instruments-readback.yaml',
    ]);
    if (mainOnlyWorkflows.has(file)) {
      assert.match(
        gateScript,
        /ref !== 'refs\/heads\/main'/u,
        `${file}: main-only gate must refuse every ref other than refs/heads/main`
      );
      assert.doesNotMatch(
        gateScript,
        /refs\/tags\/release\//u,
        `${file}: main-only gate must not admit release tags`
      );
    } else {
      assert.match(
        gateScript,
        /refs\/tags\/release\//u,
        `${file}: gate must allowlist refs/tags/release/ tags`
      );
      if (file !== 'release-cloudflare-package.yaml') {
        assert.match(
          gateScript,
          /!expectedScope \|\| expectedScope === 'all'/u,
          `${file}: gate must refuse empty or wildcard ('all') scope on release tags`
        );
      }
    }

    // Every environment-bearing job must depend on verify-main-reachability and fail closed.
    for (const [jobId, job] of envJobs) {
      const deps = transitiveNeeds(jobs, jobId);
      assert.ok(
        deps.has('verify-main-reachability'),
        `${file}:${jobId}: must depend on verify-main-reachability`
      );
      const cond = String(job.if ?? '');
      assert.doesNotMatch(
        cond,
        /needs\.verify-main-reachability\.result\s*==\s*'(?:skipped|failure)'/u,
        `${file}:${jobId}: must not bypass verify-main-reachability`
      );
    }
  }

  for (const required of [
    'coordination-cloudflare.yaml',
    'cron-control-cloudflare.yaml',
    'deploy-coordinator-cloudflare.yaml',
    'devbox-control-cloudflare.yaml',
    'mastermind-cloudflare.yaml',
    'release-cloudflare-package.yaml',
    'satellite-workers-production.yaml',
    'serving-worker-publish.yaml',
    'tasks-cloudflare.yaml',
    'wave1-native-production.yaml',
  ]) {
    assert.ok(
      matchedWorkflows.includes(required),
      `Expected ${required} to be covered by the 25-environment guard`
    );
  }
});

test('S1 release workflows admit refs/tags/release/<scope>/<sha12> and refs/heads/main while rejecting arbitrary tags', () => {
  const tagRef = `refs/tags/release/tools/${SHA1_12}`;
  const badTag = 'refs/tags/v1.0.0';
  const badBranch = 'refs/heads/topic';

  // serving-workers-production plan
  const serving = readWorkflow('serving-workers-production.yaml');
  const servingScope = (ref) => ({
    github: { event_name: 'workflow_dispatch', ref, sha: SHA1 },
    inputs: { release: true, rehearse: false, source_sha: SHA1, app: 'tools' },
    vars: {
      DEPLOY_COORDINATOR_MODE: 'enforce',
      SERVING_WORKERS_PUBLICATION: 'enabled',
    },
  });
  assert.equal(
    evaluateExpression(serving.jobs.plan.if, servingScope('refs/heads/main')),
    true
  );
  assert.equal(
    evaluateExpression(serving.jobs.plan.if, servingScope(tagRef)),
    true
  );
  assert.equal(
    evaluateExpression(serving.jobs.plan.if, servingScope(badTag)),
    false
  );
  assert.equal(
    evaluateExpression(serving.jobs.plan.if, servingScope(badBranch)),
    false
  );

  // serving-worker-publish publish
  const servingPub = readWorkflow('serving-worker-publish.yaml');
  const servingPubScope = (ref) => ({
    github: { event_name: 'workflow_dispatch', ref, sha: SHA1 },
    inputs: {
      independent_release: true,
      'independent-release': true,
      'build-ready': true,
      rehearse: false,
    },
    vars: {
      DEPLOY_COORDINATOR_MODE: 'enforce',
      SERVING_WORKERS_PUBLICATION: 'enabled',
    },
    needs: { 'verify-main-reachability': { result: 'success' } },
  });
  assert.equal(
    evaluateExpression(
      servingPub.jobs.publish.if,
      servingPubScope('refs/heads/main')
    ),
    true
  );
  assert.equal(
    evaluateExpression(servingPub.jobs.publish.if, servingPubScope(tagRef)),
    true
  );
  assert.equal(
    evaluateExpression(servingPub.jobs.publish.if, servingPubScope(badTag)),
    false
  );

  // deploy-coordinator-cloudflare deploy
  const dc = readWorkflow('deploy-coordinator-cloudflare.yaml');
  const dcTag = `refs/tags/release/deploy-coordinator/${SHA1_12}`;
  const dcScope = (ref) => ({
    github: {
      event_name: 'workflow_dispatch',
      ref,
      sha: SHA1,
      workflow_ref: `tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@${ref}`,
    },
    inputs: {
      release: true,
      source_sha: SHA1,
      recovery: '',
      release_run_id: '',
      expected_live_deployment: '',
      expected_live_version: '',
      settings_digest: '',
    },
    needs: {
      validate: { result: 'success' },
      'verify-main-reachability': { result: 'success' },
    },
    vars: {},
  });
  assert.equal(
    evaluateExpression(dc.jobs.deploy.if, dcScope('refs/heads/main')),
    true
  );
  assert.equal(evaluateExpression(dc.jobs.deploy.if, dcScope(dcTag)), true);
  assert.equal(evaluateExpression(dc.jobs.deploy.if, dcScope(badTag)), false);
});

test('parseReleaseTagRef and requireMainDispatchPin validate release tags and reachability from main', () => {
  assert.deepEqual(parseReleaseTagRef(`refs/tags/release/tools/${SHA1_12}`), {
    scope: 'tools',
    sha12: SHA1_12,
    tagName: `release/tools/${SHA1_12}`,
  });
  assert.deepEqual(parseReleaseTagRef(`refs/tags/release/train/${SHA1_12}`), {
    scope: 'train',
    sha12: SHA1_12,
    tagName: `release/train/${SHA1_12}`,
  });
  for (const invalid of [
    'refs/heads/main',
    'refs/tags/v1.0.0',
    `refs/tags/train/${SHA1_12}`,
    `refs/tags/release/tools/${SHA1_12.toUpperCase()}`,
    `refs/tags/release/tools/${SHA1_12.slice(0, 8)}`,
    `refs/tags/release/Tools/${SHA1_12}`,
    `refs/tags/release/a/b/${SHA1_12}`,
  ]) {
    assert.equal(parseReleaseTagRef(invalid), null, invalid);
  }
  assert.equal(isAllowedReleaseDispatchRef('refs/heads/main'), true);
  assert.equal(
    isAllowedReleaseDispatchRef(`refs/tags/release/tools/${SHA1_12}`),
    true
  );
  assert.equal(isAllowedReleaseDispatchRef('refs/tags/v1.0.0'), false);

  const tagRef = `refs/tags/release/tools/${SHA1_12}`;
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: tagRef,
    GITHUB_SHA: SHA1,
  };
  const compareAhead = (base, head) => {
    const url = `https://api.github.com/repos/tutur3u/platform/compare/${base}...${head}?per_page=1&page=2`;
    return {
      ...comparisonFor(url, 'ahead'),
      ahead_by: 1,
      total_commits: 1,
      commits: [],
    };
  };

  // Lightweight tag reachable from main -> ACCEPTED
  const ghLight = ([, path]) => {
    if (
      path === `repos/tutur3u/platform/git/ref/tags/release/tools/${SHA1_12}`
    ) {
      return { ref: tagRef, object: { type: 'commit', sha: SHA1 } };
    }
    if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: SHA2 } };
    }
    if (
      path ===
      `repos/tutur3u/platform/compare/${SHA1}...${SHA2}?per_page=1&page=2`
    ) {
      return compareAhead(SHA1, SHA2);
    }
    throw new Error(`Unexpected path ${path}`);
  };
  assert.deepEqual(
    requireMainDispatchPin(env, SHA1, ghLight, {
      head: SHA1,
      expectedScope: 'tools',
    }),
    { source: SHA1, mainHead: SHA2 }
  );

  // Annotated tag peeling -> ACCEPTED
  const tagObjSha = 'c'.repeat(40);
  const ghAnnotated = ([, path]) => {
    if (
      path === `repos/tutur3u/platform/git/ref/tags/release/tools/${SHA1_12}`
    ) {
      return { ref: tagRef, object: { type: 'tag', sha: tagObjSha } };
    }
    if (path === `repos/tutur3u/platform/git/tags/${tagObjSha}`) {
      return { object: { type: 'commit', sha: SHA1 } };
    }
    return ghLight(['api', path]);
  };
  assert.deepEqual(
    requireMainDispatchPin(env, SHA1, ghAnnotated, {
      head: SHA1,
      expectedScope: 'tools',
    }),
    { source: SHA1, mainHead: SHA2 }
  );

  // Wrong scope -> REFUSED
  assert.throws(
    () =>
      requireMainDispatchPin(env, SHA1, ghLight, {
        head: SHA1,
        expectedScope: 'finance',
      }),
    /scope/u
  );

  // Wrong sha12 suffix -> REFUSED
  assert.throws(
    () =>
      requireMainDispatchPin(
        { ...env, GITHUB_REF: `refs/tags/release/tools/${SHA2.slice(0, 12)}` },
        SHA1,
        ghLight,
        { head: SHA1, expectedScope: 'tools' }
      ),
    /SHA prefix/u
  );

  // Rogue tag whose GitHub commit != GITHUB_SHA -> REFUSED
  assert.throws(
    () =>
      requireMainDispatchPin(
        env,
        SHA1,
        ([, path]) => {
          if (path.includes('/git/ref/tags/')) {
            return { ref: tagRef, object: { type: 'commit', sha: OFF } };
          }
          return ghLight(['api', path]);
        },
        { head: SHA1, expectedScope: 'tools' }
      ),
    /tag commit/u
  );

  // Rogue tag pointing to off-main commit -> REFUSED
  const offTag = `refs/tags/release/tools/${OFF.slice(0, 12)}`;
  assert.throws(
    () =>
      requireMainDispatchPin(
        { ...env, GITHUB_REF: offTag, GITHUB_SHA: OFF },
        OFF,
        ([, path]) => {
          if (path.includes('/git/ref/tags/')) {
            return { ref: offTag, object: { type: 'commit', sha: OFF } };
          }
          if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
            return { ref: 'refs/heads/main', object: { sha: SHA2 } };
          }
          return comparisonFor(
            `https://api.github.com/repos/tutur3u/platform/compare/${OFF}...${SHA2}?per_page=1&page=2`,
            'diverged'
          );
        },
        { head: OFF, expectedScope: 'tools' }
      ),
    /not reachable from refs\/heads\/main/u
  );
});

test('satellite, wave1, and tasks release fences accept valid release tags and refuse rogue tags', async () => {
  // Satellite
  const chatTag = `refs/tags/release/chat/${SHA1_12}`;
  const satEnv = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: chatTag,
    GITHUB_SHA: SHA1,
    INDEPENDENT_RELEASE: 'true',
    SOURCE_SHA: SHA1,
    APP: 'chat',
    GITHUB_TOKEN: 'synthetic-token',
  };
  assert.equal(admittedSource(satEnv), SHA1);
  assert.throws(() =>
    admittedSource({
      ...satEnv,
      GITHUB_REF: `refs/tags/release/cms/${SHA1_12}`,
    })
  );
  await assert.doesNotReject(() =>
    checkCurrentProduction(
      satEnv,
      async (url) => {
        if (url.endsWith(`/git/ref/tags/release/chat/${SHA1_12}`)) {
          return Response.json({
            ref: chatTag,
            object: { type: 'commit', sha: SHA1 },
          });
        }
        if (url.endsWith('/git/ref/heads/main')) {
          return Response.json({
            ref: 'refs/heads/main',
            object: { sha: SHA1 },
          });
        }
        return new Response('', { status: 404 });
      },
      { head: SHA1 }
    )
  );

  // Wave-1
  const finTag = `refs/tags/release/finance/${SHA1_12}`;
  assert.equal(
    wave1ReleaseRef(
      {
        WAVE1_INDEPENDENT_RELEASE: 'true',
        APP: 'finance',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: finTag,
        GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/wave1-native-production.yaml@${finTag}`,
        WAVE1_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
      },
      SHA1
    ),
    'refs/heads/main'
  );
  assert.throws(() =>
    wave1ReleaseRef(
      {
        WAVE1_INDEPENDENT_RELEASE: 'true',
        APP: 'finance',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: `refs/tags/release/mail/${SHA1_12}`,
        GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/tags/release/mail/${SHA1_12}`,
        WAVE1_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
      },
      SHA1
    )
  );

  // Tasks
  const tasksTag = `refs/tags/release/tasks/${SHA1_12}`;
  assert.ok(
    tasksReleaseFence(
      {
        TASKS_INDEPENDENT_RELEASE: 'true',
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: tasksTag,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${tasksTag}`,
        TASKS_PUBLICATION_ENVIRONMENT: 'tasks-production',
        TASKS_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
        DC_PROJECT: 'tasks',
        DC_ENVIRONMENT: 'production',
      },
      SHA1
    )
  );
  assert.throws(() =>
    tasksReleaseFence(
      {
        TASKS_INDEPENDENT_RELEASE: 'true',
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: 'refs/tags/v1.0.0',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_WORKFLOW_REF:
          'tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@refs/tags/v1.0.0',
        TASKS_PUBLICATION_ENVIRONMENT: 'tasks-production',
        TASKS_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
        DC_PROJECT: 'tasks',
        DC_ENVIRONMENT: 'production',
      },
      SHA1
    )
  );

  // M1: satellite app=all is refused for release tags.
  assert.throws(
    () =>
      admittedSource({
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: `refs/tags/release/cms/${SHA1_12}`,
        GITHUB_SHA: SHA1,
        INDEPENDENT_RELEASE: 'true',
        SOURCE_SHA: SHA1,
        APP: 'all',
      }),
    /single app/u
  );

  // L1 + L2: wave1 refuses empty GITHUB_REF and omitted APP on release tags.
  assert.throws(() =>
    wave1ReleaseRef(
      {
        WAVE1_INDEPENDENT_RELEASE: 'true',
        APP: 'finance',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: '',
        GITHUB_WORKFLOW_REF:
          'tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/heads/main',
        WAVE1_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
      },
      SHA1
    )
  );
  assert.throws(() =>
    wave1ReleaseRef(
      {
        WAVE1_INDEPENDENT_RELEASE: 'true',
        APP: '',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: finTag,
        GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/wave1-native-production.yaml@${finTag}`,
        WAVE1_REQUESTED_SHA: SHA1,
        GITHUB_SHA: SHA1,
        DEPLOY_COORDINATOR_MODE: 'enforce',
      },
      SHA1
    )
  );

  // L2: requireMainDispatchPin refuses release tags without a concrete expectedScope.
  assert.throws(
    () =>
      requireMainDispatchPin(
        {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_REF: `refs/tags/release/tools/${SHA1_12}`,
          GITHUB_SHA: SHA1,
        },
        SHA1,
        () => {
          throw new Error('should fail before GitHub call');
        },
        { head: SHA1 }
      ),
    /concrete expectedScope/u
  );
});
