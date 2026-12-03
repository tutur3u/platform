import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { requireAppReleaseCi } from './independent-release-ci.mjs';

const source = 'a'.repeat(40);
const repository = { full_name: 'tutur3u/platform' };
const run = {
  id: 1,
  run_number: 10,
  run_attempt: 1,
  head_branch: 'main',
  event: 'push',
  head_sha: source,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'success',
};

const job = (name) => ({ name, conclusion: 'success' });
const jobs = [
  {
    ...job('Type Check'),
    steps: [job('Run type check')],
  },
  ...[
    'Root script tests (24)',
    ...[0, 1, 2, 3].map((n) => `Unit test shard (${n})`),
    'Oxlint Lint Check',
    'Oxfmt Format Check',
  ].map(job),
];

test('app release uses source security and executed CI evidence', () => {
  const result = requireAppReleaseCi({
    appDir: 'apps/web',
    source,
    gh: ([, path]) =>
      path.endsWith('/jobs?per_page=100') ? { jobs } : { workflow_runs: [run] },
  });
  assert.deepEqual(Object.keys(result).sort(), [
    'oxc-check.yaml',
    'security-checks.yaml',
    'turbo-unit-tests.yaml',
    'type-check.yaml',
  ]);
});

test('a newer red security check defeats an older, successful run', () => {
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source,
        gh: () => ({
          workflow_runs: [
            run,
            { ...run, run_number: 11, conclusion: 'failure' },
          ],
        }),
      }),
    /Security Checks must pass/
  );
});

test('a workflow that skipped qualification cannot provide evidence', () => {
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source,
        gh: ([, path]) =>
          path.includes('/jobs?') ? { jobs: [] } : { workflow_runs: [run] },
        git: () => {
          throw new Error('Fixture has no equivalent ancestors');
        },
      }),
    /Fixture has no equivalent ancestors/
  );
});

test('shared CI changes are recognized across multiple real git diff paths', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-ci-inputs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const put = (file, value) => {
    mkdirSync(join(cwd, dirname(file)), { recursive: true });
    writeFileSync(join(cwd, file), value);
  };
  const commit = (message) => {
    git(['add', '.']);
    git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-qm',
      message,
    ]);
    return git(['rev-parse', 'HEAD']).trim();
  };
  git(['init', '-q']);
  put('apps/web/package.json', '{"name":"@tuturuuu/web"}');
  put('apps/web/古い.ts', 'export const version = 1;');
  put('apps/other/a.ts', 'export const version = 1;');
  put(
    'packages/literal/vitest.config.ts',
    "import { defineConfig } from 'vitest/config'; export default defineConfig({ test: { setupFiles: ['./tests/setup-state-root.ts'] } });"
  );
  put('packages/literal/tests/setup-state-root.ts', 'export {};');
  put(
    'packages/dynamic/vitest.browser.config.ts',
    'export default makeConfig({ setupFiles: configureSetup() });'
  );
  const ancestor = commit('baseline');
  const prior = { ...run, head_sha: ancestor };

  const check = (candidate) =>
    requireAppReleaseCi({
      appDir: 'apps/web',
      source: candidate,
      git,
      gh: ([, path]) => {
        if (path.endsWith('/jobs?per_page=100')) return { jobs };
        if (path.includes('security-checks.yaml'))
          return { workflow_runs: [{ ...run, head_sha: candidate }] };
        if (path.includes(`head_sha=${candidate}`))
          return {
            workflow_runs: [
              { ...run, head_sha: candidate, conclusion: 'failure' },
            ],
          };
        return { workflow_runs: [prior] };
      },
    });
  put('apps/other/a.ts', 'export const version = 2;');
  put('packages/literal/ordinary.ts', 'export {};');
  const unrelated = commit('unrelated app source');
  assert.equal(check(unrelated)['type-check.yaml'].source, ancestor);

  for (const shared of [
    'scripts/ci/run-with-backoff.sh',
    'packages/literal/tests/setup-state-root.ts',
    'packages/dynamic/ordinary.ts',
    'packages/unrelated/.oxlintrc.json',
    'packages/unrelated/oxfmt.config.ts',
    'packages/unrelated/.oxfmtrc.json',
    'packages/unrelated/vitest.config.ts',
    'apps/meet/vitest.native-auth.config.ts',
    'apps/meet/vitest.browser.workspace.mts',
    'apps/meet/vitest.auth.setup.ts',
    'apps/meet/tests/setup.ts',
    'packages/unrelated/biome.jsonc',
    'apps/web/日本語.ts',
  ]) {
    git(['checkout', '--detach', unrelated]);
    put(shared, 'new shared input');
    const candidate = commit(shared);
    assert.throws(
      () => check(candidate),
      /No passing type-check.yaml evidence/u
    );
  }
  git(['checkout', '--detach', unrelated]);
  git(['mv', 'apps/web/古い.ts', 'apps/other/移動.ts']);
  assert.throws(
    () => check(commit('rename Unicode app source')),
    /No passing type-check.yaml evidence/u
  );
});
