// Map changed paths to the cheap local checks that mirror the CI gates most
// often missed before pushing. Pure functions only; the runner executes steps.

const path = require('node:path');
const { typeCheckPrerequisite } = require('./type-check-prerequisites.js');
const { isMeetConfigFile } = require('../check-meet-ai-containment.js');
const { selectLocalChecks } = require('../ci/check-map.js');
const { reverseDependents, assertSafePaths } = require('./workspaces.js');
const {
  isPausedPath,
  isSharedTypeInput,
  isTypeInput,
  workspaceOf,
  MOBILE_PREFIX,
} = require('./plan-paths.js');
const { addGuardSteps, nodeStep, OXC_VERSION } = require('./plan-guards.js');
const {
  addRepositoryTests,
  addWorkspaceTests,
  nodeScriptTests,
  siblingTests,
  PINNED_CONTRACT_FILES,
  MIGRATION_CONTRACT_TESTS,
  WORKFLOW_POLICY_TESTS,
} = require('./plan-tests.js');

// Keep in sync with .github/workflows/branch-name-check.yaml (tested).
const BRANCH_NAME_PATTERN =
  /^(feature|feat|fix|bugfix|hotfix|release|chore|docs|style|refactor|perf|dependabot|claude)\/.+|^release-please--branches--.+|^imgbot$/;
const SCRIPT_FILE = /\.(?:[cm]?js|ts)$/;
const TS_SOURCE = /\.(?:[cm]?tsx?|d\.ts)$/;
function isBranchNameValid(branch) {
  // main and production are published directly. The workflow regex stays feature-branch only.
  return (
    branch === 'main' ||
    branch === 'production' ||
    BRANCH_NAME_PATTERN.test(branch)
  );
}

/**
 * Build the ordered step list. `changes` is [{ status, file }] relative to the
 * repository root; deleted files only affect path gating.
 */
function planChecks(changes, context) {
  const exists = context.exists;
  const all = changes.map((change) => change.file);
  assertSafePaths(all);
  const present = changes
    .filter((change) => change.status !== 'D')
    .map((change) => change.file)
    .filter((file) => !isPausedPath(file));
  const any = (pattern) => all.some((file) => pattern.test(file));
  const selected = selectLocalChecks(all);
  if (all.some(isMeetConfigFile)) selected.add('meet-ai-containment');
  const steps = [];
  const skipped = [];
  const sharedConfig = all.filter((file) =>
    /^(?:tsconfig\.json|oxfmtrc\.json|turbo\.json|package\.json|bun\.lock|bunfig\.toml|\.npmrc|vitest\.config\.ts|\.oxlintrc\.json|\.oxfmtrc\.json)$|^packages\/typescript-config\/.*\.json$/.test(
      file
    )
  );
  if (sharedConfig.length)
    skipped.push([
      'shared-config',
      `not covered; CI only: root/shared configuration, except types (${sharedConfig.join(', ')})`,
    ]);

  const branches =
    context.pushedBranches ?? (context.branch ? [context.branch] : []);
  if (branches.length) {
    steps.push({
      id: 'branch-name',
      label: `branch name ${branches.join(', ')}${context.localBranch ? ` (tracking for ${context.localBranch})` : ''}`,
      inline: () => branches.every(isBranchNameValid),
      failureHint:
        'Use a type/description branch, for example chore/<topic>; ci/ is rejected.',
    });
  } else {
    skipped.push([
      'branch-name',
      context.pushedBranches ? 'no pushed branch refs' : 'detached HEAD',
    ]);
  }

  addGuardSteps({ changes, context, all, present, selected, steps, skipped });
  const { relatedTests, runnerOf, vitestContracts } = addRepositoryTests({
    changes,
    all,
    present,
    context,
    selected,
    steps,
    skipped,
  });

  const mobileFiles = present.filter((file) => file.startsWith(MOBILE_PREFIX));
  if (all.some((file) => file.startsWith(MOBILE_PREFIX))) {
    const cwd = 'apps/mobile';
    // Without resolved packages the formatter cannot read the project's
    // analysis_options include and formats with defaults, which reports drift
    // that is not there. Resolve them before any Dart step.
    if (!exists('apps/mobile/.dart_tool/package_config.json')) {
      steps.push({
        id: 'flutter-pub-get',
        label: 'flutter pub get',
        command: 'flutter',
        args: ['pub', 'get'],
        cwd,
      });
    }
    if (any(/^apps\/mobile\/lib\/l10n\/arb\/.*\.arb$/)) {
      steps.push({
        id: 'flutter-gen-l10n',
        label: 'flutter gen-l10n',
        command: 'flutter',
        args: ['gen-l10n'],
        cwd,
      });
    }
    const dartFiles = mobileFiles
      .filter((file) => /^apps\/mobile\/(lib|test)\/.*\.dart$/.test(file))
      .filter((file) => !/\.(g|freezed|gen)\.dart$|\/l10n\/gen\//.test(file))
      .map((file) => file.slice(cwd.length + 1));
    if (dartFiles.length) {
      steps.push({
        id: 'dart-format',
        label: `dart format (${dartFiles.length} files)`,
        command: 'dart',
        args: [
          'format',
          '--output=none',
          '--set-exit-if-changed',
          ...dartFiles,
        ],
        cwd,
      });
    }
    // Same invocation as .github/workflows/mobile.yaml; infos are fatal there.
    steps.push({
      id: 'flutter-analyze',
      label: 'flutter analyze lib test',
      command: 'flutter',
      args: ['analyze', 'lib', 'test'],
      cwd,
      heavy: true,
    });
  }

  addWorkspaceTests({
    present,
    context,
    steps,
    relatedTests,
    runnerOf,
    vitestContracts,
  });

  // A deleted manifest means the workspace itself was removed: nothing is
  // left to type-check, and its dependents changed their own manifests.
  const removedWorkspaces = new Set(
    changes
      .filter(
        (change) =>
          change.status === 'D' &&
          workspaceOf(change.file) &&
          change.file === `${workspaceOf(change.file)}/package.json`
      )
      .map((change) => workspaceOf(change.file))
  );
  const typeWorkspaces = new Set();
  for (const file of all) {
    const workspace = workspaceOf(file);
    if (isTypeInput(file) && !removedWorkspaces.has(workspace))
      typeWorkspaces.add(workspace);
  }
  const turboSelected = Array.isArray(context.affectedWorkspaces)
    ? context.affectedWorkspaces.filter(
        (workspace) => workspace && !isPausedPath(`${workspace}/keep`)
      )
    : null;
  // Turbo reads dependency changes from bun.lock. Without its answer, or after
  // a change to the root compiler or task configuration, check everything.
  if (
    all.some(
      (file) =>
        isSharedTypeInput(file) && !(turboSelected && file === 'bun.lock')
    )
  )
    for (const { workspace } of context.workspaces ?? [])
      typeWorkspaces.add(workspace);
  const typeTargets = [
    ...new Set([
      ...(turboSelected
        ? [...typeWorkspaces, ...turboSelected]
        : reverseDependents(typeWorkspaces, context.workspaces)),
      ...(context.sourceOwners ?? []),
    ]),
  ]
    .filter((workspace) => workspace !== 'apps/mobile')
    .sort();
  for (const workspace of typeTargets) {
    const prerequisite = typeCheckPrerequisite(workspace, context);
    steps.push({
      id: `type-check:${workspace}`,
      label: `type-check ${workspace}`,
      typeCheck: { workspace, ...(prerequisite && { prerequisite }) },
      heavy: true,
    });
  }

  if (
    !steps.some(
      (step) =>
        step.typeCheck ||
        step.id.startsWith('vitest:') ||
        step.id.startsWith('bun-test:')
    ) &&
    !present.some((file) => SCRIPT_FILE.test(file) || TS_SOURCE.test(file))
  ) {
    skipped.push(['vitest/type-check', 'no TypeScript or JavaScript changes']);
  }
  steps.push(
    nodeStep('staging-hosts', 'Staging cookie-domain isolation', [
      'scripts/check-staging-hosts.js',
    ])
  );
  return { steps, skipped };
}

module.exports = {
  OXC_VERSION,
  BRANCH_NAME_PATTERN,
  PINNED_CONTRACT_FILES,
  MIGRATION_CONTRACT_TESTS,
  WORKFLOW_POLICY_TESTS,
  isBranchNameValid,
  isPausedPath,
  nodeScriptTests,
  planChecks,
  siblingTests,
  workspaceOf,
};
