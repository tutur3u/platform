import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { getWorkflowDecision } from '../../tuturuuu.ts';
import { liftPlannerSelectionExemptions } from './planner-selection-test-exemptions.mjs';
import {
  resolveProductionPlan,
  resolveProductionTargets,
} from './resolve-production-targets.ts';
import {
  readExtraWorkspaceEdges,
  readWorkspaceManifests,
} from './workflow-config-core.ts';

liftPlannerSelectionExemptions(['tasks', 'cron-control', 'deploy-coordinator']);

const tasks = 'tasks-cloudflare.yaml';
const database = 'supabase-production.yaml';
const migration =
  'apps/database/supabase/migrations/20261206000000_thêm_bảng.sql';
// git diff --name-only --no-renames 1818ee8cc4 67c84808fd
const tooling = [
  'apps/database/package.json',
  'apps/database/scripts/confirm-reset.js',
  'apps/database/scripts/confirm-reset.test.mjs',
  'apps/database/scripts/delete-storage-buckets.js',
  'apps/database/scripts/hosted-write-fence.js',
  'apps/database/scripts/hosted-write-fence.test.mjs',
  'apps/database/scripts/run-supabase.js',
  'apps/docs/build/development-tools/local-supabase-development.mdx',
  'apps/docs/build/development-tools/overview.mdx',
  'plugins/tuturuuu/skills/tuturuuu-database/SKILL.md',
  'scripts/run-script-tests.js',
];

function stubEnv(t, values) {
  const prior = Object.keys(values).map((name) => [name, process.env[name]]);
  const apply = ([name, value]) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  t.after(() => prior.forEach(apply));
  Object.entries(values).forEach(apply);
}

function fixture(t) {
  stubEnv(t, {
    ...Object.fromEntries(
      Object.keys(process.env)
        .filter((name) => name.startsWith('GIT_'))
        .map((name) => [name, undefined])
    ),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  });
  const rootDir = mkdtempSync(join(tmpdir(), 'production-database-tooling-'));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  function git(...args) {
    return execFileSync('git', ['-C', rootDir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }
  git('init', '-q');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'core.hooksPath', '/dev/null');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.quotePath', 'true');
  git('commit', '-qm', 'baseline', '--allow-empty');
  const baseSha = git('rev-parse', 'HEAD');
  const eventPath = join(rootDir, 'event.json');
  function push(paths) {
    const before = git('rev-parse', 'HEAD');
    for (const file of paths) {
      const destination = join(rootDir, file);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, before);
    }
    if (paths.length > 0) git('add', '--', ...paths);
    git('commit', '-qm', 'production revision', '--allow-empty');
    const headSha = git('rev-parse', 'HEAD');
    writeFileSync(
      eventPath,
      JSON.stringify({ before, after: headSha, size: 1 })
    );
    return headSha;
  }
  return { baseSha, eventPath, git, push, rootDir };
}

function mockMarkers(
  t,
  baseSha,
  { tasksHasMarker = false, appSha = baseSha, databaseStatus = 200 } = {}
) {
  stubEnv(t, {
    GITHUB_API_URL: 'https://api.github.invalid',
    GITHUB_TOKEN: 'fixture',
    GITHUB_REPOSITORY: 'fixture/repository',
    DEPLOYMENT_MARKER_SHA: undefined,
    VERCEL_DEPLOYMENT_MARKER_SHA: undefined,
  });
  t.mock.method(globalThis, 'fetch', async (value) => {
    const url = new URL(value);
    if (url.pathname === '/marker/statuses') {
      return Response.json([{ state: 'success' }]);
    }
    assert.match(url.pathname, /\/deployments$/);
    const environment = url.searchParams.get('environment');
    if (environment === 'supabase-production' && databaseStatus !== 200) {
      return new Response(null, { status: databaseStatus });
    }
    if (environment === 'tasks-cloudflare' && !tasksHasMarker)
      return Response.json([]);
    return Response.json([
      {
        sha: environment === 'supabase-production' ? baseSha : appSha,
        payload: {
          markerKind: 'deployment',
          refName: 'production',
          workflowName: `${environment}.yaml`,
        },
        statuses_url: 'https://api.github.invalid/marker/statuses',
      },
    ]);
  });
}

const workspaceManifests = readWorkspaceManifests(process.cwd());
const extraEdges = readExtraWorkspaceEdges(process.cwd());

function plan(data, headSha, overrides = {}) {
  return resolveProductionPlan({
    eventName: 'push',
    eventPath: data.eventPath,
    headSha,
    refName: 'production',
    rootDir: data.rootDir,
    workspaceManifests,
    extraEdges,
    ...overrides,
  });
}

test('a production planner dispatch verifies Web without a selected app', async (t) => {
  const data = fixture(t);
  mockMarkers(t, data.baseSha);
  const headSha = data.push(tooling);
  for (const packageResume of [false, true]) {
    const { decisions, verifyWeb } = await plan(data, headSha, {
      eventName: 'workflow_dispatch',
      targets: [],
      packageResume,
      expectedSha: headSha,
    });
    assert.deepEqual(decisions, []);
    assert.equal(verifyWeb, true);
  }
});

test('a docs-only push verifies Web without a selected app', async (t) => {
  const data = fixture(t);
  mockMarkers(t, data.baseSha, { tasksHasMarker: true });
  const headSha = data.push([
    'apps/docs/build/devops/github-actions-runbook.mdx',
  ]);
  const { decisions, verifyWeb } = await plan(data, headSha);
  assert.deepEqual(
    decisions.filter(({ shouldRun }) => shouldRun),
    []
  );
  assert.equal(verifyWeb, true);
});

for (const [description, reason] of [
  ['off the target history', /deployment marker is not an ancestor/],
  ['missing from the checkout', /base or head commit is unavailable/],
]) {
  test(`the planner selects a Worker with a deployment marker ${description}`, async (t) => {
    const data = fixture(t);
    const markerSha =
      description === 'off the target history'
        ? data.push(['apps/cron-control/src/old-route.ts'])
        : 'f'.repeat(40);
    data.git('switch', '--detach', data.baseSha);
    const headSha = data.push(tooling);
    mockMarkers(t, data.baseSha, { appSha: markerSha });
    const { decisions } = await plan(data, headSha, {
      targets: [{ productionWorkflow: 'cron-control-cloudflare.yaml' }],
    });
    const [decision] = decisions;
    assert.equal(decision.changeResult.source, 'deployment-marker');
    assert.equal(decision.changeResult.available, false);
    assert.equal(decision.changeResult.baseSha, markerSha);
    assert.match(decision.changeResult.reason, reason);
    assert.equal(decision.shouldRun, true);
  });
}

for (const tasksHasMarker of [false, true]) {
  test(`the 67c84808fd paths select no app or migration with Tasks marker ${tasksHasMarker}`, async (t) => {
    const data = fixture(t);
    mockMarkers(t, data.baseSha, { tasksHasMarker });
    const headSha = data.push(tooling);
    const { decisions, verifyWeb } = await plan(data, headSha);
    assert.deepEqual(
      decisions
        .filter((decision) => decision.shouldRun)
        .map((decision) => decision.workflowName),
      []
    );
    assert.equal(verifyWeb, false);
    assert.equal(
      getWorkflowDecision({
        changedFiles: tooling,
        eventName: 'workflow_run',
        workflowName: database,
      }).shouldRun,
      false
    );
  });
}

for (const path of [
  'apps/tasks/src/app.ts',
  'packages/tasks-api/src/index.ts',
]) {
  test(`a changed Tasks input selects Tasks and its Web prerequisite: ${path}`, async (t) => {
    const data = fixture(t);
    mockMarkers(t, data.baseSha);
    const headSha = data.push([path]);
    const { decisions, verifyWeb } = await plan(data, headSha);
    const decision = decisions.find(
      ({ workflowName }) => workflowName === tasks
    );
    assert.equal(decision?.shouldRun, true);
    assert.ok(decision.matchedPaths.includes(path));
    assert.equal(verifyWeb, true);
  });
}

for (const databaseStatus of [200, 503, 429]) {
  test(`database marker HTTP ${databaseStatus} keeps Web verification with no app selected`, async (t) => {
    const data = fixture(t);
    const appSha = data.push([migration]);
    mockMarkers(t, data.baseSha, {
      tasksHasMarker: true,
      appSha,
      databaseStatus,
    });
    const headSha = data.push(tooling);
    const { decisions, verifyWeb } = await plan(data, headSha);
    assert.deepEqual(
      decisions.filter(({ shouldRun }) => shouldRun),
      []
    );
    assert.equal(verifyWeb, true);
  });
}

test('an empty Tasks range skips only when Git proves there is no change', async (t) => {
  const data = fixture(t);
  const headSha = data.push([]);
  assert.notEqual(headSha, data.baseSha);
  mockMarkers(t, data.baseSha, { tasksHasMarker: true });
  const input = {
    eventName: 'push',
    eventPath: data.eventPath,
    headSha,
    refName: 'production',
    rootDir: data.rootDir,
    targets: [{ productionWorkflow: tasks }],
    workspaceManifests,
  };
  const [empty] = await resolveProductionTargets(input);
  assert.equal(empty.changeResult.available, true);
  assert.deepEqual(empty.changeResult.files, []);
  assert.equal(empty.shouldRun, false);

  const previousPath = process.env.PATH;
  const bin = join(data.rootDir, 'bin');
  mkdirSync(bin);
  const gitPath = execFileSync('sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
  }).trim();
  writeFileSync(
    join(bin, 'git'),
    '#!/bin/sh\nif [ "$1" = diff ] || [ "$3" = diff ]; then exit 128; fi\nexec "$RANGE_GIT" "$@"\n',
    { mode: 0o755 }
  );
  const previousGit = process.env.RANGE_GIT;
  process.env.PATH = `${bin}:${previousPath}`;
  process.env.RANGE_GIT = gitPath;
  try {
    const [failed] = await resolveProductionTargets(input);
    assert.equal(failed.shouldRun, true);
    assert.equal(failed.changeResult.available, false);
    assert.equal(failed.changeResult.source, 'git-diff-error');

    writeFileSync(
      data.eventPath,
      JSON.stringify({
        before: data.baseSha,
        after: headSha,
        size: 1,
        commits: [{ modified: [tooling[0]] }],
      })
    );
    const [pushFailed] = await resolveProductionTargets({
      ...input,
      targets: [{ productionWorkflow: 'deploy-coordinator-cloudflare.yaml' }],
    });
    assert.equal(pushFailed.shouldRun, true);
    assert.equal(pushFailed.changeResult.available, false);
    assert.equal(pushFailed.changeResult.source, 'git-diff-error');
  } finally {
    process.env.PATH = previousPath;
    if (previousGit === undefined) delete process.env.RANGE_GIT;
    else process.env.RANGE_GIT = previousGit;
  }
});
