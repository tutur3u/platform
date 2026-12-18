const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { repoRoot } = require('./workflow-config-test-helpers.js');

const workflowName = 'release-please-auto-merge.yaml';
const workflowPath = path.join(repoRoot, '.github', 'workflows', workflowName);
const workflow = fs.readFileSync(workflowPath, 'utf8');
const releasePleaseWorkflow = fs.readFileSync(
  path.join(repoRoot, '.github', 'workflows', 'release-please.yaml'),
  'utf8'
);

test('release merge runs daily at 7 AM Vietnam time and can be triggered by hand', () => {
  assert.match(workflow, /^ {2}schedule:$/m);
  assert.match(
    workflow,
    /- cron: "0 0 \* \* \*"/,
    'the release merge must run daily at 00:00 UTC (07:00 in Vietnam)'
  );
  assert.match(workflow, /07:00 in Vietnam, UTC\+7/);
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);
});

test('release merge never races release generation or another merge run', () => {
  assert.match(
    workflow,
    /^concurrency:\n {2}group: release-please-production$/m
  );
  assert.match(
    releasePleaseWorkflow,
    /^concurrency:\n {2}group: release-please-production$/m,
    'release generation must hold the same lock as release merging'
  );
  assert.match(
    workflow,
    /cancel-in-progress: false/,
    'cancelling a half-finished release merge would leave main and production split'
  );
});

test('release merge reuses the local scripts instead of reimplementing them', () => {
  // The whole point of this workflow: the merge rules live in one place, and
  // the scheduled path exercises the same code the release flow runs locally.
  assert.match(workflow, /^ {10}bun git-release-please --skip-fetch$/m);
  assert.match(
    workflow,
    /^ {8}run: bun git-sync --current-branch --only-branch production$/m
  );
  assert.match(
    workflow,
    /^ {8}run: bun git-sync --current-branch --only-branch production --no-push$/m
  );
});

test('release merge skips cleanly when there is nothing to merge', () => {
  assert.match(workflow, /should_merge=false/);
  assert.match(
    workflow,
    /merge-base --is-ancestor "\$\{branch\}" origin\/main/,
    'an already-merged release branch must not be merged twice'
  );
  assert.match(
    workflow,
    /if: steps\.plan\.outputs\.should_merge == 'true'/,
    'the merge steps must be gated on the plan'
  );
});

test('D191b: the daily merge never integrates a held generated release branch', () => {
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) =>
    line.endsWith('- name: Resolve work to do')
  );
  const run = lines.findIndex(
    (line, index) => index > start && line === '        run: |'
  );
  assert.ok(start >= 0 && run > start, 'Resolve work to do keeps a run block');
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line !== '' && !line.startsWith(' '.repeat(10))) break;
    body.push(line.slice(10));
  }
  const script = body.join('\n');
  assert.match(script, /should_merge=false/u);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'd191b-'));
  try {
    // A stub git: the production release branch exists and is NOT merged.
    const git = path.join(dir, 'git');
    fs.writeFileSync(
      git,
      [
        '#!/bin/sh',
        'case "$1" in',
        '  fetch) exit 0 ;;',
        '  show-ref) exit 0 ;;',
        '  merge-base) exit 1 ;;',
        '  rev-parse) echo 1111111111111111111111111111111111111111 ;;',
        '  *) exit 0 ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 }
    );
    const output = path.join(dir, 'out');
    fs.writeFileSync(output, '');
    const result = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: `${dir}:/usr/bin:/bin`, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0, result.stderr);
    const outputs = fs.readFileSync(output, 'utf8');
    assert.match(outputs, /^should_merge=false$/mu);
    assert.match(
      outputs,
      /^branch=origin\/release-please--branches--production$/mu
    );
    assert.match(result.stdout, /is held and will not be merged/u);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('D191b: release generation never opens a PR or rewrites the held branch', () => {
  assert.match(
    releasePleaseWorkflow,
    /^ {2}release-please:\n {4}needs: \[check-ci\]\n(?: {4}#.*\n)+ {4}if: \$\{\{ false && /mu,
    'the PR-producing release-please job must be hard-gated off'
  );
});

test('production waits for the exact pushed main commit and never promotes a newer unchecked head', () => {
  const push = workflow.indexOf('- name: Push verified release merge to main');
  const wait = workflow.indexOf(
    '- name: Wait for exact main CI before production'
  );
  const sync = workflow.indexOf('- name: Sync main and production');
  assert.ok(push > 0 && wait > push && sync > wait);
  assert.match(workflow, /run: node scripts\/ci\/wait-release-main\.mjs/);
  assert.match(workflow, /actions: read/);
  assert.match(
    workflow,
    /run: bun git-sync --current-branch --only-branch production/
  );
  assert.match(workflow, /MERGE_OUTCOME:/);
  assert.match(workflow, /Release merge did not complete/);
});

test('release validation bounds both task and test worker concurrency', () => {
  assert.match(workflow, /TURBO_CONCURRENCY: "2"/);
  assert.match(workflow, /VITEST_MAX_WORKERS: "2"/);
  const turbo = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8')
  );
  assert.ok(turbo.globalPassThroughEnv.includes('VITEST_MAX_WORKERS'));
});

test('release merge prefers the production release branch and ignores overflow notes', () => {
  assert.match(workflow, /origin\/release-please--branches--production/);
  assert.match(
    workflow,
    /grep -v -- '--release-notes\$'/,
    'the overflow release-notes branch is not a merge candidate'
  );
});

test('release merge ends with main and production on the same commit', () => {
  assert.match(workflow, /needs_sync=true/);
  assert.match(
    workflow,
    /- name: Verify main and production point at the same commit/
  );
  assert.match(
    workflow,
    /main \(\$\{main_sha\}\) and production \(\$\{prod_sha\}\) are not aligned/,
    'a split between main and production must fail the run, not pass quietly'
  );
});

test('release merge builds the dist-only packages before running bun validate', () => {
  // The turbo `test` task depends on `transit`, not `^build`, so nothing else
  // in the run produces `dist/**`. Locally `bun setup` covers this; CI has to
  // do it explicitly or every suite importing @tuturuuu/types,
  // @tuturuuu/supabase or @tuturuuu/internal-api dies on ERR_MODULE_NOT_FOUND.
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
  );
  const setupFilters = [...packageJson.scripts.setup.matchAll(/-F (\S+)/g)].map(
    ([, name]) => name
  );

  assert.ok(
    setupFilters.length > 0,
    'the setup script must still build packages with -F filters'
  );

  const buildIndex = workflow.indexOf('- name: Build workspace setup');

  assert.ok(buildIndex !== -1, 'the workspace build step must exist');
  assert.ok(
    buildIndex < workflow.indexOf('- name: Merge release-please branch'),
    'the workspace must be built before bun validate runs'
  );

  assert.match(
    workflow,
    /command: node scripts\/ci\/build-release-setup\.mjs --concurrency=4/
  );
});

test('release merge installs the Flutter toolchain bun check:mobile needs', () => {
  // Release-please bumps apps/mobile/pubspec.yaml on every release, so
  // touchesMobile() in scripts/git-release-please.js is always true and the
  // merge runs dart-format, flutter-analyze and flutter-test. A runner with no
  // Flutter exits 127 on all three (run 30891619937).
  const flutterIndex = workflow.indexOf('- name: Setup Flutter');

  assert.ok(flutterIndex !== -1, 'the Flutter toolchain must be installed');
  assert.ok(
    flutterIndex < workflow.indexOf('- name: Merge release-please branch'),
    'Flutter must be installed before bun check:mobile runs'
  );
  assert.match(
    workflow,
    /- name: Install mobile dependencies\n {8}if: steps\.plan\.outputs\.should_merge == 'true'\n {8}working-directory: apps\/mobile\n {8}run: flutter pub get/,
    'flutter-analyze and flutter-test need pub get (and the gen-l10n it runs)'
  );
});

test('release merge pins the same Flutter version as the mobile workflow', () => {
  const workflowsDir = path.join(repoRoot, '.github', 'workflows');
  const flutterWorkflows = fs
    .readdirSync(workflowsDir)
    .filter((workflowName) => /\.ya?ml$/u.test(workflowName))
    .map((workflowName) => ({
      source: fs.readFileSync(path.join(workflowsDir, workflowName), 'utf8'),
      workflowName,
    }))
    .filter(
      ({ source }) =>
        source.includes('subosito/flutter-action@') ||
        source.includes('./.github/actions/setup-flutter-with-cache')
    );
  const mobileWorkflow = fs.readFileSync(
    path.join(repoRoot, '.github', 'workflows', 'mobile.yaml'),
    'utf8'
  );
  const mobileVersion = mobileWorkflow.match(/flutter-version: "([^"]+)"/)?.[1];

  assert.ok(mobileVersion, 'mobile.yaml must pin a Flutter version');
  assert.equal(
    mobileVersion,
    '3.50.0',
    'The release merge resolves the mobile lockfile with the same Flutter as mobile.yaml'
  );
  assert.ok(flutterWorkflows.length > 0, 'expected Flutter workflows');

  for (const { source, workflowName } of flutterWorkflows) {
    const pins = [...source.matchAll(/flutter-version: "([^"]+)"/gu)].map(
      ([, version]) => version
    );

    assert.ok(pins.length > 0, `${workflowName} must pin Flutter`);
    assert.deepEqual(
      [...new Set(pins)],
      [mobileVersion],
      `${workflowName} must use the canonical mobile Flutter toolchain`
    );
  }
  assert.match(
    workflow,
    new RegExp(`flutter-version: "${mobileVersion.replaceAll('.', '\\.')}"`),
    'the release merge must check mobile with the version mobile CI uses'
  );
});

test('release merge fails fast when it has no token that can push', () => {
  // main and production are covered by a ruleset whose only bypass actor is
  // OrganizationAdmin, so a run that falls back to github.token cannot push.
  // Finding that out after bun validate has already run wastes ~40 minutes.
  const gateIndex = workflow.indexOf(
    '- name: Require a token that can push protected branches'
  );

  assert.ok(gateIndex !== -1, 'a run that cannot push must say so up front');
  assert.ok(
    gateIndex < workflow.indexOf('- name: Install dependencies'),
    'the token gate must run before the expensive steps'
  );
  assert.ok(
    gateIndex > workflow.indexOf('- name: Resolve work to do'),
    'a run with nothing to merge or sync must not need a token at all'
  );

  const gateStep = workflow.slice(
    gateIndex,
    workflow.indexOf('- name: Install dependencies')
  );

  assert.match(
    gateStep,
    /RELEASE_PLEASE_TOKEN: \$\{\{ secrets\.RELEASE_PLEASE_TOKEN \}\}/,
    'the secret must reach the script through the environment'
  );
  assert.match(
    gateStep,
    /inputs\.dry_run != true/,
    'a dry run pushes nothing, so it must not require the token'
  );
  assert.match(
    gateStep,
    /::error::RELEASE_PLEASE_TOKEN is not configured/,
    'the failure must name the secret to create'
  );
});

test('release merge deletes only the merged release branch', () => {
  const cleanupIndex = workflow.indexOf(
    '- name: Delete merged release-please branch'
  );

  assert.ok(
    cleanupIndex !== -1,
    'the merged release branches must be cleaned up'
  );

  const cleanupStep = workflow.slice(
    cleanupIndex,
    workflow.indexOf('- name: Write run summary')
  );

  assert.match(
    cleanupStep,
    /delete_remote_branch "\$\{branch\}"/,
    'the merged release branch must be deleted from origin'
  );
  assert.doesNotMatch(
    cleanupStep,
    /release-notes|autorelease: pending|delete_remote_branch "\$\{notes\}"/,
    'overflow notes remain live until Release Please has created the tags'
  );
  assert.ok(
    cleanupIndex >
      workflow.indexOf(
        '- name: Verify main and production point at the same commit'
      ),
    'branches may only be deleted after main and production are verified aligned'
  );
});

test('release merge treats an already-deleted branch as success', () => {
  // Pushing production closes the release PR and GitHub deletes the head
  // branch itself, moments after this step's fetch. Run 31070227736 failed on
  // exactly that: `cannot lock ref ... unable to resolve reference`. Checking
  // first cannot close the race, so the delete has to be tolerant instead.
  const cleanupStep = workflow.slice(
    workflow.indexOf('- name: Delete merged release-please branch'),
    workflow.indexOf('- name: Write run summary')
  );

  assert.match(
    cleanupStep,
    /git ls-remote --exit-code --heads origin "\$\{target\}"/,
    'a failed delete must be re-checked against origin rather than assumed fatal'
  );
  assert.match(
    cleanupStep,
    /::error::Could not delete origin\/\$\{target\}; it is still on origin\./,
    'a delete that failed while the branch still exists is a real error'
  );
  assert.match(
    cleanupStep,
    /was already deleted, most likely by the merged pull request/,
    'a branch that is already gone must not fail the run'
  );
});

test('release merge never deletes an unmerged release branch', () => {
  const cleanupStep = workflow.slice(
    workflow.indexOf('- name: Delete merged release-please branch'),
    workflow.indexOf('- name: Write run summary')
  );

  assert.match(
    cleanupStep,
    /merge-base --is-ancestor "origin\/\$\{branch\}" origin\/main/,
    'deleting a branch whose commits are not on main would lose the release'
  );
  assert.match(
    cleanupStep,
    /if: inputs\.dry_run != true/,
    'a dry run must not delete anything'
  );
  assert.doesNotMatch(
    cleanupStep,
    /run: \|[\s\S]*\$\{\{ steps\.plan\.outputs\.branch \}\}/,
    'ref names must reach the script through the environment'
  );
});

test('release merge holds write access at the job, not the workflow', () => {
  const jobsIndex = workflow.indexOf('\njobs:');
  const preamble = workflow.slice(0, jobsIndex);

  assert.match(preamble, /^permissions: \{\}$/m);
  assert.match(workflow, /^ {4}permissions:\n {6}contents: write$/m);
  assert.doesNotMatch(
    preamble,
    /contents: write/,
    'write access must not be granted to every job in the file'
  );
});

test('release merge checks out main with push-capable credentials and full history', () => {
  assert.match(workflow, /ref: main/);
  assert.match(
    workflow,
    /fetch-depth: 0/,
    'the merge needs real history, not a shallow clone'
  );
  assert.match(
    workflow,
    /token: \$\{\{ secrets\.RELEASE_PLEASE_TOKEN \|\| github\.token \}\}/
  );
});

test('release merge follows the repo CI tooling conventions', () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
  );
  const bunVersion = packageJson.packageManager.replace(/^bun@/, '');

  assert.doesNotMatch(workflow, /oven-sh\/setup-bun/);
  assert.doesNotMatch(workflow, /^\s*run:\s*bun (?:install|setup)\b/m);
  assert.doesNotMatch(workflow, /^\s*run:\s*bunx\b/m);
  assert.match(
    workflow,
    new RegExp(`bun-version: ${bunVersion.replaceAll('.', '\\.')}`)
  );
  assert.match(
    workflow,
    /run: bash scripts\/ci\/run-with-backoff\.sh bun install --frozen-lockfile/
  );
  assert.ok(
    workflow.indexOf('actions/checkout') <
      workflow.indexOf('./.github/actions/setup-bun-with-retry'),
    'the repo must be checked out before the local Bun setup action runs'
  );
});

test('release merge keeps ref names out of inline shell', () => {
  const summaryStepIndex = workflow.indexOf('- name: Write run summary');
  const summaryStep = workflow.slice(summaryStepIndex);

  assert.match(
    summaryStep,
    /MERGED_BRANCH: \$\{\{ steps\.plan\.outputs\.branch \}\}/
  );
  assert.doesNotMatch(
    summaryStep,
    /run: \|[\s\S]*\$\{\{ steps\.plan\.outputs\.branch \}\}/,
    'ref names must reach the script through the environment'
  );
});

function simulateAdvancedMain({ mobile = false, failInstall = false } = {}) {
  const step = workflow.slice(
    workflow.indexOf('- name: Push verified release merge to main'),
    workflow.indexOf('- name: Wait for exact main CI before production')
  );
  const script = step
    .slice(
      step.indexOf('command: |') + 'command: |'.length,
      step.indexOf('          token:')
    )
    .split('\n')
    .map((line) => line.replace(/^ {12}/, ''))
    .join('\n');
  // Execute the actual retry shell, replacing only external commands. An
  // advanced checkout requires dependency setup before validation can succeed.
  const harness = `
    merged=false
    installed=false
    built=false
    git() {
      case "$1" in
        fetch) return 0 ;;
        merge-base) [[ "$merged" == true ]] ;;
        diff)
          if [[ "$*" == *--name-only* && "$MOBILE_CHANGED" == true ]]; then
            echo apps/mobile/pubspec.yaml
          fi
          return 0 ;;
        merge) merged=true; echo merge ;;
        push) echo push ;;
        *) return 99 ;;
      esac
    }
    bun() {
      case "$1" in
        install)
          [[ "$2" == --frozen-lockfile ]] || return 98
          echo install
          [[ "$FAIL_INSTALL" != true ]] || return 97
          installed=true ;;
        turbo:local)
          [[ "$installed" == true ]] || return 96
          echo build
          built=true ;;
        validate|check:mobile)
          [[ "$installed" == true && "$built" == true ]] || return 95
          echo "$1" ;;
        *) return 94 ;;
      esac
    }
    node() { [[ "$1" == scripts/ci/build-release-setup.mjs ]] || return 93; bun turbo:local; }
    flutter() { echo "flutter $*"; }
    bash() { shift; "$@"; }
  `;
  return spawnSync('bash', ['-c', harness + script], {
    cwd: repoRoot,
    env: {
      ...process.env,
      MOBILE_CHANGED: String(mobile),
      FAIL_INSTALL: String(failInstall),
    },
    encoding: 'utf8',
  });
}

test('advanced release main refreshes the frozen graph and setup before checks and push', () => {
  const result = simulateAdvancedMain();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'merge',
    'install',
    'build',
    'validate',
    'push',
  ]);
});

test('advanced mobile release refreshes Flutter dependencies before mobile checks', () => {
  const result = simulateAdvancedMain({ mobile: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'merge',
    'install',
    'build',
    'flutter pub get',
    'validate',
    'check:mobile',
    'push',
  ]);
});

test('failed frozen install never validates or pushes the advanced release head', () => {
  const result = simulateAdvancedMain({ failInstall: true });
  assert.equal(result.status, 97, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['merge', 'install']);
});

test('setup filters follow changed canonical package scripts without executing shell text', async () => {
  const { releaseSetupArgs } = await import('./build-release-setup.mjs');
  const setup =
    'bun i && bun portless:setup && bun turbo:local run build -F @tuturuuu/types -F changed_package';
  assert.deepEqual(releaseSetupArgs(setup, 2), [
    'turbo:local',
    'run',
    'build',
    '--concurrency=2',
    '--filter=@tuturuuu/types',
    '--filter=changed_package',
  ]);
  for (const invalid of [
    `${setup} && echo unsafe`,
    `${setup} -F $(echo)`,
    `${setup} -F`,
    setup.replace(' -F changed_package', ' --filter=changed_package'),
  ])
    assert.throws(() => releaseSetupArgs(invalid, 2));
});
// The merge job holds the release token, so it builds without the Turbo
// remote cache that main build jobs write.
test('initial and advanced setup use the same step-scoped wrapper without a remote cache', () => {
  const initial = workflow.slice(
    workflow.indexOf('- name: Build workspace setup'),
    workflow.indexOf('- name: Setup Flutter')
  );
  const retry = workflow.slice(
    workflow.indexOf('- name: Push verified release merge to main'),
    workflow.indexOf('- name: Wait for exact main CI before production')
  );
  for (const step of [initial, retry]) {
    assert.match(
      step,
      /uses: \.\/\.github\/actions\/run-with-turbo-remote-cache/
    );
    assert.match(step, /\n {10}token: ''\n/);
    assert.match(step, /\n {10}team: ''\n/);
  }
});

test('release setup refuses local invocation before running a build', () => {
  const root = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'release-setup-refusal-')
  );
  try {
    fs.writeFileSync(
      path.join(root, 'bun'),
      '#!/bin/sh\necho UNEXPECTED_BUILD >&2\nexit 97\n',
      { mode: 0o755 }
    );
    for (const ciEnv of [
      { CI: 'false', GITHUB_ACTIONS: 'false' },
      { CI: 'true', GITHUB_ACTIONS: 'false' },
      { CI: 'false', GITHUB_ACTIONS: 'true' },
    ]) {
      const result = spawnSync(
        process.execPath,
        ['scripts/ci/build-release-setup.mjs', '--concurrency=2'],
        {
          cwd: repoRoot,
          env: {
            ...process.env,
            ...ciEnv,
            PATH: `${root}:${process.env.PATH}`,
          },
          encoding: 'utf8',
          timeout: 5000,
        }
      );
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Release setup build is CI-only/);
      assert.doesNotMatch(result.stderr, /UNEXPECTED_BUILD/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('release automation reads its admin PAT only from the branch-restricted environment', () => {
  // Repository secrets reach any pushed branch; the release-please environment
  // only releases RELEASE_PLEASE_TOKEN to main and production.
  for (const text of [workflow, releasePleaseWorkflow]) {
    assert.equal(
      (text.match(/^ {4}environment: release-please$/gmu) ?? []).length,
      1
    );
  }
});

test('release readiness gates read with the job token, not the admin PAT', () => {
  // A fine-grained PAT cannot be granted Checks, so check runs must be read
  // with the job token; the PAT stays on the checkout and push paths.
  assert.match(workflow, /^ {6}checks: read$/mu);
  assert.match(workflow, /^ {6}statuses: read$/mu);
  for (const script of ['wait-release-pr.mjs', 'wait-release-main.mjs']) {
    for (const { index } of workflow.matchAll(
      new RegExp(`node scripts/ci/${script}`, 'gu')
    )) {
      const step = workflow.slice(
        workflow.lastIndexOf('- name:', index),
        index
      );
      assert.match(step, /GH_TOKEN: \$\{\{ github\.token \}\}/u, script);
    }
  }
});
