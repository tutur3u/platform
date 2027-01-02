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
import { dirname, join } from 'node:path';
import test from 'node:test';
import { githubApi, requireAppReleaseCi } from './independent-release-ci.mjs';
import {
  mainFixture,
  QUEUE_RUN,
  queueFixture,
  REFUSED,
  testAnswers,
} from './queue-test-proof-fixture.mjs';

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

const coverage = 'Run tests and collect coverage';
const job = (name) => ({ name, status: 'completed', conclusion: 'success' });
const jobs = [
  {
    ...job('Type Check'),
    steps: [job('Run type check')],
  },
  ...[0, 1, 2, 3].map((index) => ({
    ...job(`Root script shard (${index})`),
    steps: [job('Run root script shard')],
  })),
  ...[
    'Root script tests (24)',
    coverage,
    ...[0, 1, 2, 3, 4, 5].map((n) => `Unit test shard (${n})`),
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

for (const state of ['missing', 'skipped', 'superseded']) {
  test(`app release rejects ${state} coverage in the current Test attempt`, () => {
    const testRun = { ...run, id: 2, run_attempt: 2 };
    let testRunReads = 0;
    assert.throws(
      () =>
        requireAppReleaseCi({
          appDir: 'apps/web',
          source,
          gh: ([, path]) => {
            if (path.includes('/runs/2/attempts/')) {
              if (!path.includes('/attempts/2/')) return { jobs };
              if (state === 'missing') {
                return { jobs: jobs.filter(({ name }) => name !== coverage) };
              }
              if (state === 'skipped') {
                return {
                  jobs: jobs.map((entry) =>
                    entry.name === coverage
                      ? { ...entry, conclusion: 'skipped' }
                      : entry
                  ),
                };
              }
              return { jobs };
            }
            if (path.endsWith('/jobs?per_page=100')) return { jobs };
            if (!path.includes('turbo-unit-tests.yaml')) {
              return { workflow_runs: [run] };
            }
            if (path.includes('status=success')) return { workflow_runs: [] };
            testRunReads += 1;
            return {
              workflow_runs: [
                state === 'superseded' && testRunReads > 1
                  ? { ...testRun, run_attempt: 3, status: 'in_progress' }
                  : testRun,
              ],
            };
          },
          git: ([command, flag]) => {
            if (command === 'ls-tree' && flag === '--name-only') {
              return 'apps/web\n';
            }
            if (command === 'show') return '{"name":"@tuturuuu/web"}';
            return '';
          },
        }),
      /No passing turbo-unit-tests.yaml evidence/u
    );
  });
}

// Main's Test run is unfinished and no earlier commit has evidence.
function unfinishedMain(change = () => {}, later = () => {}) {
  const queue = queueFixture(source);
  const main = mainFixture(source);
  change(queue, main);
  let reads = 0;
  return requireAppReleaseCi({
    appDir: 'apps/web',
    source,
    gh: ([, url]) => {
      const path = url.replace('repos/tutur3u/platform/', '');
      if (path.includes('status=success')) return { workflow_runs: [] };
      if (path.includes('turbo-unit-tests.yaml/runs?head_sha') && ++reads > 1)
        later(main);
      const answer = testAnswers(queue, main, source)[path];
      if (answer) return structuredClone(answer);
      assert.doesNotMatch(path, /turbo-unit-tests/u);
      return path.endsWith('/jobs?per_page=100')
        ? { jobs }
        : { workflow_runs: [run] };
    },
    git: ([command, flag]) => {
      if (command === 'ls-tree' && flag === '--name-only') return 'apps/web\n';
      return command === 'show' ? '{"name":"@tuturuuu/web"}' : '';
    },
  });
}

test('the queue run proves Test while the main run of the same commit is unfinished', () => {
  const finished = (main) =>
    Object.assign(main.run, { status: 'completed', conclusion: 'success' });
  for (const later of [undefined, finished])
    assert.deepEqual(
      unfinishedMain(undefined, later)['turbo-unit-tests.yaml'],
      {
        source,
        id: QUEUE_RUN,
      }
    );
});

for (const [name, change] of Object.entries(REFUSED)) {
  test(`an app release is refused with ${name}`, () => {
    assert.throws(
      () => unfinishedMain(change),
      /No passing turbo-unit-tests.yaml evidence/u
    );
  });
}

test('an app release is refused when the main run fails during the check', () => {
  assert.throws(
    () =>
      unfinishedMain(undefined, (main) =>
        Object.assign(main.run, { status: 'completed', conclusion: 'failure' })
      ),
    /No passing turbo-unit-tests.yaml evidence/u
  );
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
    'packages/agent-quota/vitest.config.ts',
    readFileSync(
      new URL('../../packages/agent-quota/vitest.config.ts', import.meta.url),
      'utf8'
    )
  );
  put('packages/agent-quota/tests/setup-state-root.ts', 'export {};');
  const ancestor = commit('baseline');

  const check = (candidate, baseline = ancestor, exactTest = false) =>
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
              {
                ...run,
                head_sha: candidate,
                conclusion:
                  exactTest && path.includes('turbo-unit-tests.yaml')
                    ? 'success'
                    : 'failure',
              },
            ],
          };
        return { workflow_runs: [{ ...run, head_sha: baseline }] };
      },
    });
  put('apps/other/a.ts', 'export const version = 2;');
  put('packages/agent-quota/ordinary.ts', 'export {};');
  const unrelated = commit('unrelated app source');
  assert.equal(check(unrelated)['type-check.yaml'].source, ancestor);

  for (const shared of [
    'scripts/ci/run-with-backoff.sh',
    'packages/agent-quota/tests/setup-state-root.ts',
    'packages/unrelated/.oxlintrc.json',
    'packages/unrelated/oxfmt.config.ts',
    'packages/unrelated/.oxfmtrc.json',
    'packages/unrelated/vitest.config.ts',
    'packages/meet-core/ci-test-durations.json',
    'packages/meet-core/ci-test-sequencer.mjs',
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
  for (const [config, setup] of [
    ['vitest.config.ts', './fixtures/custom-hook.ts'],
    [
      'packages/dynamic/vitest.browser.config.ts',
      '../../fixtures/custom-hook.ts',
    ],
  ]) {
    git(['checkout', '--detach', unrelated]);
    put(
      config,
      `export default makeConfig({ setupFiles: configureSetup('${setup}') });`
    );
    put('fixtures/custom-hook.ts', 'export const value = 1;');
    const baseline = commit('dynamic configuration and its shared hook');
    put('fixtures/custom-hook.ts', 'export const value = 2;');
    const changed = commit('change only the out-of-workspace setup hook');
    assert.throws(
      () => check(changed, baseline),
      /Exact-source Test evidence is required/u
    );
    const admitted = check(changed, baseline, true);
    assert.equal(admitted['turbo-unit-tests.yaml'].source, changed);
    assert.equal(admitted['type-check.yaml'].source, baseline);
  }
  git(['checkout', '--detach', unrelated]);
  git(['mv', 'apps/web/古い.ts', 'apps/other/移動.ts']);
  assert.throws(
    () => check(commit('rename Unicode app source')),
    /No passing type-check.yaml evidence/u
  );
});

test('docs-only and mobile-only pushes find ancestor Test/Type Check evidence and skipped runs never count as green', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'release-ci-skipped-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  const put = (file, body) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  };
  const commit = (message) => {
    git(['add', '-A']);
    git([
      '-c',
      'user.name=test',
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
  put('apps/web/index.ts', 'export const v = 1;');
  const baseline = commit('baseline');

  put('apps/docs/build/devops/guide.mdx', '# docs\n');
  put('docs-internal/note.md', '# internal\n');
  put('docs/guide.md', '# guide\n');
  put('apps/mobile/lib/main.dart', 'void main() {}\n');
  const docsAndMobile = commit('docs and mobile only');

  const evidence = requireAppReleaseCi({
    appDir: 'apps/web',
    source: docsAndMobile,
    git,
    gh: ([, path]) => {
      if (path.endsWith('/jobs?per_page=100')) return { jobs };
      if (path.includes('security-checks.yaml'))
        return { workflow_runs: [{ ...run, head_sha: docsAndMobile }] };
      if (path.includes(`head_sha=${docsAndMobile}`)) {
        // Path-filtered workflows either do not run or conclude skipped; neither is green.
        return {
          workflow_runs: path.includes('turbo-unit-tests.yaml')
            ? [{ ...run, head_sha: docsAndMobile, conclusion: 'skipped' }]
            : [],
        };
      }
      return { workflow_runs: [{ ...run, head_sha: baseline }] };
    },
  });
  assert.equal(evidence['security-checks.yaml'].source, docsAndMobile);
  assert.equal(evidence['turbo-unit-tests.yaml'].source, baseline);
  assert.equal(evidence['type-check.yaml'].source, baseline);

  // Without an executed green ancestor, a skipped Test run must fail closed.
  put('apps/web/index.ts', 'export const v = 2;');
  const appTouch = commit('touch app code');
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source: appTouch,
        git,
        gh: ([, path]) => {
          if (path.endsWith('/jobs?per_page=100')) return { jobs };
          if (path.includes('security-checks.yaml'))
            return { workflow_runs: [{ ...run, head_sha: appTouch }] };
          if (path.includes(`head_sha=${appTouch}`))
            return {
              workflow_runs: [
                { ...run, head_sha: appTouch, conclusion: 'skipped' },
              ],
            };
          return { workflow_runs: [{ ...run, head_sha: baseline }] };
        },
      }),
    /No passing type-check\.yaml evidence/u
  );
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source: appTouch,
        git,
        gh: ([, path]) => {
          if (path.endsWith('/jobs?per_page=100')) return { jobs };
          if (path.includes('security-checks.yaml'))
            return { workflow_runs: [{ ...run, head_sha: appTouch }] };
          if (path.includes(`head_sha=${appTouch}`))
            return {
              workflow_runs: [
                {
                  ...run,
                  head_sha: appTouch,
                  conclusion: path.includes('turbo-unit-tests.yaml')
                    ? 'skipped'
                    : 'success',
                },
              ],
            };
          return { workflow_runs: [{ ...run, head_sha: baseline }] };
        },
      }),
    /No passing turbo-unit-tests\.yaml evidence/u
  );
});

test('githubApi reads a response larger than the default output buffer', () => {
  // A real child process writes 2 MiB through githubApi's own exec options,
  // twice Node's 1 MiB default that fails a large compare with ENOBUFS. Only
  // the time limit is left out: it would measure how fast the host starts Node.
  const size = 2 * 1024 * 1024;
  const exec = (command, args, options) => {
    assert.equal(command, 'gh');
    assert.deepEqual(args, ['api', 'repos/tutur3u/platform/compare/a...b']);
    const { timeout, ...rest } = options;
    assert.equal(timeout, 20_000);
    return execFileSync(
      process.execPath,
      [
        '-e',
        `process.stdout.write(JSON.stringify({ status: 'ahead', files: 'x'.repeat(${size}) }))`,
      ],
      rest
    );
  };
  const payload = githubApi(
    ['api', 'repos/tutur3u/platform/compare/a...b'],
    exec
  );
  assert.equal(payload.status, 'ahead');
  assert.equal(payload.files.length, size);
});
