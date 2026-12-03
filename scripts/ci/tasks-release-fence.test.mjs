import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  requireTasksForward,
  tasksGuardedUpload,
  tasksReleaseFence,
} from './tasks-release-fence.mjs';

const source = 'a'.repeat(40);
const worker = 'tuturuuu-tasks';
const dispatch = {
  TASKS_INDEPENDENT_RELEASE: 'true',
  GITHUB_ACTIONS: 'true',
  DC_PROJECT: 'tasks',
  DC_ENVIRONMENT: 'production',
  TASKS_REQUESTED_SHA: source,
  TASKS_PUBLICATION_ENVIRONMENT: 'tasks-production',
  GITHUB_SHA: source,
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@refs/heads/main',
  DEPLOY_COORDINATOR_MODE: 'enforce',
};

test('the Tasks writer admits only its protected exact main dispatch', () => {
  assert.ok(tasksReleaseFence(dispatch, source));
  for (const override of [
    { GITHUB_REF: 'refs/heads/production' },
    { DC_PROJECT: 'calendar' },
    { GITHUB_ACTIONS: 'false' },
    { GITHUB_EVENT_NAME: 'push' },
    { TASKS_PUBLICATION_ENVIRONMENT: 'other-production' },
    { DEPLOY_COORDINATOR_MODE: 'observe' },
    { TASKS_REQUESTED_SHA: 'b'.repeat(40) },
  ]) {
    assert.throws(() =>
      tasksReleaseFence({ ...dispatch, ...override }, source)
    );
  }
});

test('Tasks admission rejects a downgrade before capturing a release receipt', () => {
  const previousSha = 'b'.repeat(40);
  const check = (status) =>
    requireTasksForward({
      previousSha,
      sourceSha: source,
      gh: ([command, endpoint]) => {
        assert.equal(command, 'api');
        assert.equal(
          endpoint,
          `repos/tutur3u/platform/compare/${previousSha}...${source}?per_page=1`
        );
        return { status };
      },
    });
  assert.throws(() => check('behind'), /downgrade/u);
  assert.throws(() => check('diverged'), /downgrade/u);
  assert.doesNotThrow(() => check('ahead'));
  const publication = readFileSync(
    new URL('./tasks-native-publish.mjs', import.meta.url),
    'utf8'
  );
  assert.match(
    publication,
    /await buildSha\(previousVersion\);\s+requireTasksForward\(\{ previousSha, sourceSha \}\);\s+const receipt =/u
  );
});

test('Tasks refuses a production commit behind the serving standalone source in Git', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tasks-release-ancestry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = (message) => {
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-qm',
      message
    );
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  const production = commit('source before standalone publication');
  const serving = commit('standalone release already serving');
  const successor = commit('new production source');
  git('checkout', '--detach', production);
  const diverged = commit('unrelated production source');

  const check = (sourceSha) =>
    requireTasksForward({
      previousSha: serving,
      sourceSha,
      gh: ([, endpoint]) => {
        const comparison =
          /^repos\/tutur3u\/platform\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40})\?per_page=1$/u.exec(
            endpoint
          );
        assert.ok(comparison);
        const [, active, candidate] = comparison;
        assert.equal(active, serving);
        assert.equal(candidate, sourceSha);
        if (active === candidate) return { status: 'identical' };
        const common = git('merge-base', active, candidate);
        if (common === active) return { status: 'ahead' };
        if (common === candidate) return { status: 'behind' };
        return { status: 'diverged' };
      },
    });
  assert.throws(() => check(production), /downgrade/u);
  assert.throws(() => check(diverged), /downgrade/u);
  assert.doesNotThrow(() => check(serving));
  assert.doesNotThrow(() => check(successor));
});

for (const advanced of [false, true]) {
  test(`Tasks pinned CLI ${advanced ? 'refuses after main advances' : 'creates and records the version'}`, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'tasks-upload-pin-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const build = join(directory, 'cf-output');
    const output = join(build, '.cloudflare/output/v0');
    const dir = join(output, 'workers/default');
    mkdirSync(join(dir, 'bundle'), { recursive: true });
    writeFileSync(join(dir, 'bundle/index.js'), 'export default {};');
    writeFileSync(
      join(output, 'config.json'),
      JSON.stringify({
        buildContext: { mode: 'production', isPreview: false },
      })
    );
    writeFileSync(
      join(dir, 'worker.config.json'),
      JSON.stringify({
        name: worker,
        compatibilityDate: '2026-01-01',
        env: {},
        manifest: {
          type: 'complete',
          mainModule: 'index.js',
          modules: { 'index.js': { type: 'esm' } },
        },
      })
    );
    writeFileSync(
      join(build, 'void-cf-receipt.json'),
      JSON.stringify({ worker })
    );
    const baseline = '10000000-0000-4000-8000-000000000000';
    const candidate = '20000000-0000-4000-8000-000000000000';
    let serviceReads = 0;
    let writes = 0;
    let checkedVersion = false;
    const upload = tasksGuardedUpload({
      directory,
      env: process.env,
      gate: {
        account: 'a'.repeat(32),
        token: 'fixture',
        reserve: async (phase) => assert.equal(phase, 'upload'),
        verifyDeployment: async () => {},
        revalidate: async () => {
          checkedVersion = true;
          if (advanced) assert.equal(serviceReads, 0, 'Main advanced');
        },
        cloudflare: async (url, { method }) => {
          let result;
          if (method === 'POST') {
            assert.ok(url.pathname.endsWith('/versions'));
            writes += 1;
            result = { id: candidate, metadata: { has_preview: false } };
          } else if (url.pathname.endsWith('/deployments')) {
            result = {
              deployments: [
                { versions: [{ version_id: baseline, percentage: 100 }] },
              ],
            };
          } else if (url.pathname.endsWith(`/services/${worker}`)) {
            serviceReads += 1;
            result = {
              id: worker,
              default_environment: {
                environment: 'production',
                script: { id: worker },
              },
            };
          } else {
            result = {
              id: url.pathname.split('/').at(-1),
              bindings: [],
              compatibility_date: '2026-01-01',
              main_module: 'index.js',
            };
          }
          return Response.json({ success: true, result });
        },
      },
    });
    const receipts = [];
    const run = () =>
      upload(
        { build, message: source },
        {
          inheritedSecrets: [],
          onUploaded: (version) => receipts.push(version),
        }
      );
    if (advanced) {
      await assert.rejects(run, /refused the request/u);
      assert.deepEqual(receipts, []);
    } else {
      assert.equal((await run()).versionId, candidate);
      assert.deepEqual(receipts, [candidate]);
    }
    assert.equal(serviceReads, 1);
    assert.equal(checkedVersion, true);
    assert.equal(writes, advanced ? 0 : 1);
  });
}
