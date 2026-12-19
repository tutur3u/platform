#!/usr/bin/env node

/**
 * Fast changed-files gate. Maps paths changed since the merge base with
 * origin/main to the cheap checks CI most often fails on, without builds.
 *
 * Usage:
 *   bun check:changed [--base <ref>] [--committed] [--only <id>] [--skip <id>]
 *     [--checker auto|tsc|tsrs] [--fail-fast] [--dry-run] [--no-ttr]
 *     [--files <path>...]
 */

const { execFileSync, spawnSync } = require('node:child_process');
const {
  collectChanges,
  git,
  hookDecision,
  parseNameStatus,
  pushedCommitIds,
  resolveBase,
  tryGit,
  validationBranch,
} = require('./check-changed/git-inputs.js');
const {
  runChecks,
  runStep,
  runTypeCheck,
} = require('./check-changed/run-checks.js');
const fs = require('node:fs');
const path = require('node:path');
const {
  guidanceInputsChanged,
  isAgentInstructionFile,
} = require('./check-agent-guidance-paths.js');
const { selectAffectedWorkspaces } = require('./check-changed/affected.js');
const {
  findWorkflowScanningTests,
} = require('./check-changed/workflow-scanners.js');
const { findPinningTests } = require('./check-changed/pinning-tests.js');
const {
  withoutRepeatedGuard,
} = require('./check-changed/cli-usage-ratchet.js');
const { i18nUsageUntrackedNote } = require('./check-changed/i18n-usage.js');
const {
  readMeetDurableRoomTests,
} = require('./check-changed/meet-durable-room.js');
const {
  trustedTtr,
  inResourceLane,
  assertWorkspaceBins,
} = require('./trusted-ttr.js');
const {
  readWorkspaces,
  assertSafePaths,
} = require('./check-changed/workspaces.js');
const {
  OXC_VERSION,
  planChecks,
  workspaceOf,
} = require('./check-changed/plan.js');
const {
  missingDistPackages,
  typeCheckProjects,
} = require('./check-changed/type-check.js');
const {
  CHECKERS,
  TSRS_PROJECTS,
  resolveTsrs,
} = require('./check-changed/tsrs.js');
const { createChildEnv } = require('./pre-commit.js');
const ROOT = path.resolve(__dirname, '..');
// Steps that run node --test files under scripts/, plugins/ and .github/actions.
// The hook must look for untracked inputs there for each of them.
const SCRIPT_TEST_STEP_IDS = new Set(['script-tests', 'migration-guard-tests']);

function parseArgs(argv) {
  const options = {
    base: null,
    checker: 'auto',
    committed: false,
    dryRun: false,
    failFast: false,
    files: null,
    hook: false,
    hookRemote: 'origin',
    only: [],
    skip: [],
    ttr: true,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      return value;
    };
    if (arg === '--base') options.base = next();
    else if (arg === '--checker') options.checker = next();
    else if (arg === '--committed') options.committed = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--fail-fast') options.failFast = true;
    else if (arg === '--hook') options.hook = options.committed = true;
    else if (arg === '--hook-remote') options.hookRemote = next();
    else if (arg === '--only') options.only.push(next());
    else if (arg === '--skip') options.skip.push(next());
    else if (arg === '--no-ttr') options.ttr = false;
    else if (arg === '--files') options.files = argv.slice(index + 1);
    else throw new Error(`Unknown argument: ${arg}`);
    if (options.files) break;
  }
  if (options.files) assertSafePaths(options.files);
  if (!CHECKERS.has(options.checker)) {
    throw new Error(`--checker must be one of ${[...CHECKERS].join(', ')}`);
  }
  return options;
}

function ttrPrefix(
  enabled,
  execFile,
  env = process.env,
  resolveCli = trustedTtr,
  warn = console.warn
) {
  assertWorkspaceBins();
  if (!enabled || inResourceLane(env)) return null;
  let cli;
  try {
    cli = resolveCli();
  } catch (cause) {
    if (cause.code !== 'TTR_GLOBAL_NOT_INSTALLED') throw cause;
    warn(
      'check:changed: trusted global ttr is not installed; running checks sequentially with existing worker limits. Run bun add -g tuturuuu to enable resource admission. Workspace binaries are never used.'
    );
    return null;
  }
  try {
    const status = JSON.parse(
      execFile(cli, ['resources', 'status', '--json'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    );
    return status.installed && status.enabled
      ? [cli, 'resources', 'run', '--']
      : null;
  } catch (cause) {
    throw new Error(
      `Trusted global ttr resource status failed at ${cli}; refusing unadmitted validation. ${cause.message}`,
      { cause }
    );
  }
}

function localOxfmt(root = ROOT) {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(root, 'node_modules/oxfmt/package.json'),
        'utf8'
      )
    );
    return manifest.version === OXC_VERSION
      ? path.join(root, 'node_modules/.bin/oxfmt')
      : null;
  } catch {
    return null;
  }
}

function selectSteps(steps, only, skip) {
  const matches = (id, prefixes) =>
    prefixes.some((prefix) => id === prefix || id.startsWith(`${prefix}:`));
  return steps.filter(
    (step) =>
      (!only.length || matches(step.id, only)) && !matches(step.id, skip)
  );
}

const MAX_PUSH_TIPS = 16;

function main(argv = process.argv.slice(2), deps = {}) {
  const execFile = deps.execFile ?? execFileSync;
  const log = deps.log ?? console.log;
  const options = parseArgs(argv);
  let pushes = [];
  let committedOnly = false;
  if (options.hook) {
    const stdin = deps.stdin ?? readStdin();
    const decision = hookDecision({
      stdin,
      env: deps.env ?? process.env,
      execFile,
    });
    if (!decision.run) {
      if (decision.reason !== 'not opted in')
        log(`check:changed skipped: ${decision.reason}`);
      return decision.failed ? 1 : 0;
    }
    pushes = decision.pushed;
    committedOnly = decision.committedOnly === true;
  }
  const pushedCommits = options.hook
    ? pushedCommitIds(pushes, options.hookRemote, execFile)
    : [];
  if (options.hook && !pushedCommits.length) {
    log('check:changed: no pushed commits to check.');
    return 0;
  }
  if (pushedCommits.length > MAX_PUSH_TIPS) {
    log(
      `check:changed refused: ${pushedCommits.length} unique commit tips; push at most ${MAX_PUSH_TIPS} at a time for agent guidance validation.`
    );
    return 1;
  }
  const wantsGuidance =
    selectSteps([{ id: 'agent-guidance-paths' }], options.only, options.skip)
      .length > 0;
  const scanPushedGuidance = wantsGuidance && pushedCommits.length > 0;
  const base = resolveBase(options.base, execFile);
  const head = options.committed ? git(['rev-parse', 'HEAD'], execFile) : null;
  const committedRefs = options.hook ? pushedCommits : head ? [head] : [];
  const changes = committedOnly
    ? []
    : options.files
      ? options.files.map((file) => ({ status: 'M', file }))
      : base
        ? collectChanges(base, options.committed, execFile)
        : [];
  const committedChanges = new Map(
    committedRefs.map((commit) => [
      commit,
      commit === head
        ? changes
        : base
          ? collectChanges(base, true, execFile, commit)
          : [],
    ])
  );
  if (
    !scanPushedGuidance &&
    !changes.length &&
    ![...committedChanges.values()].some((diff) => diff.length)
  ) {
    log('check:changed: no changed files to check.');
    return 0;
  }
  const root = deps.root ?? ROOT;
  const exists = (file) => fs.existsSync(path.join(root, file));
  const workspaces = readWorkspaces(root);
  let affectedWorkspaces;
  if (hasTypeCandidates(changes) && base) {
    const selection = (deps.selectAffected ?? selectAffectedWorkspaces)({
      root,
      mergeBase: base,
      env: deps.env ?? process.env,
      spawn: deps.spawnTurbo ?? spawnSync,
      workspaces,
    });
    if (selection.ok) {
      affectedWorkspaces = selection.workspaces;
      log(
        `  turbo dry graph selected ${selection.workspaces.length} package(s); remote cache ${selection.remote}`
      );
    } else {
      log('  turbo dry graph unavailable; using reverse dependents');
    }
  }
  const guidanceAffected =
    deps.guidanceAffected ??
    ((paths, commit) =>
      guidanceInputsChanged({ rootDir: root, changes: paths, commit }));
  const plan = planChecks(changes, {
    scanPushedGuidance,
    committedRefs,
    committedChanges,
    guidanceAffected: (paths, commit) =>
      wantsGuidance && guidanceAffected(paths, commit),
    affectedWorkspaces,
    base,
    oxfmtBinary: localOxfmt(root),
    ...validationBranch(execFile, pushes),
    exists,
    root,
    readMeetDurableRoomTests: () => readMeetDurableRoomTests(root),
    readSource: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    workflowScanningTests: () => findWorkflowScanningTests(root),
    pinningTests: (files) => findPinningTests(root, files),
    workspaces,
    hasVitest: (workspace) =>
      ['ts', 'mts', 'js', 'mjs'].some((ext) =>
        exists(`${workspace}/vitest.config.${ext}`)
      ),
  });
  const steps = withoutRepeatedGuard(
    selectSteps(plan.steps, options.only, options.skip)
  ).filter(
    (step) => !(options.hook && !changes.length) || step.readsCommittedTree
  );
  const worktreeSteps = steps.filter((step) => !step.readsCommittedTree);
  if (options.hook && worktreeSteps.length) {
    const selected = [
      ...new Set(
        [
          ...changes.map((change) => workspaceOf(change.file)),
          ...(steps.some((step) => SCRIPT_TEST_STEP_IDS.has(step.id))
            ? ['scripts', 'plugins', '.github/actions']
            : []),
          ...worktreeSteps.map((step) => step.typeCheck?.workspace ?? step.cwd),
          ...worktreeSteps.flatMap((step) => step.inputPaths ?? []),
          ...steps
            .filter((step) => SCRIPT_TEST_STEP_IDS.has(step.id))
            .flatMap((step) => step.args.filter((arg) => !arg.startsWith('-')))
            .map((file) => path.posix.dirname(file)),
        ].filter(Boolean)
      ),
    ];
    const untracked = selected.length
      ? git(
          [
            'ls-files',
            '--others',
            '--exclude-standard',
            '-z',
            '--',
            ...selected,
          ],
          execFile
        )
          .split('\0')
          .filter((file) => file && !isAgentInstructionFile(file))
      : [];
    if (untracked.length) {
      log(
        `check:changed refused: untracked files in selected workspaces or script directories can affect pushed HEAD checks: ${untracked.map((file) => JSON.stringify(file)).join(', ')}`
      );
      return 1;
    }
    // Advisory: a failed listing says nothing and never fails the push.
    const usageNote = options.dryRun
      ? null
      : i18nUsageUntrackedNote(steps, (args) => tryGit(args, execFile));
    if (usageNote) log(usageNote);
  }
  const missing = missingDistPackages(root);
  log(
    `check:changed: ${changes.length} changed file(s) since ${base?.slice(0, 10) ?? 'n/a'}; ${steps.length} step(s).`
  );
  for (const [id, reason] of plan.skipped) log(`  ${id}: ${reason}`);
  if (missing.size) {
    log(
      `  cold workspace declarations (${[...missing.keys()].join(', ')}): type errors outside changed files are advisory; CI stays authoritative.`
    );
  }
  if (options.dryRun) {
    for (const step of steps) {
      const command = step.typeCheck
        ? `${options.checker === 'tsrs' ? 'tsrs advisory + tsc' : 'tsc'} -p <projects of ${step.typeCheck.workspace}>`
        : step.inline
          ? '(inline)'
          : [step.command, ...step.args].join(' ');
      log(`  ${step.id}: ${command}`);
    }
    return 0;
  }
  const ttr = ttrPrefix(
    options.ttr,
    execFile,
    deps.env ?? process.env,
    deps.resolveCli ?? trustedTtr,
    (message) => log(`  warning: ${message}`)
  );
  const tsrs =
    options.checker === 'tsrs' &&
    steps.some((step) => {
      if (!step.typeCheck) return false;
      const { workspace } = step.typeCheck;
      const manifest = JSON.parse(
        fs.readFileSync(path.join(root, workspace, 'package.json'), 'utf8')
      );
      return typeCheckProjects(workspace, manifest.scripts).some(
        (project) => TSRS_PROJECTS.has(project) && exists(project)
      );
    })
      ? (deps.resolveTsrs ?? resolveTsrs)({
          env: deps.env ?? process.env,
          allowNetwork: !options.hook,
        })
      : null;
  if (options.checker === 'tsrs' && !tsrs) {
    log('  tsrs unavailable; type-checking with tsc.');
  }
  const context = {
    changedFiles: new Set(changes.map((change) => change.file)),
    checker: options.checker,
    checkers: {
      tsc: [...(ttr ?? []), path.join(root, 'node_modules/.bin/tsc')],
      tsrs: tsrs ? [...(ttr ?? []), tsrs] : null,
    },
    env: {
      ...createChildEnv(deps.env ?? process.env),
      TUTURUUU_CHECK_COMMITTED_TREE: head ?? '',
    },
    failFast: options.failFast,
    missing,
    root,
    spawn: deps.spawn ?? spawnSync,
    ttr,
  };
  const started = Date.now();
  const results = runChecks(steps, context, log);
  const failed = results.filter((result) => result.status === 'fail');
  log(
    `check:changed: ${failed.length ? `${failed.length} failed` : 'all passed'} in ${((Date.now() - started) / 1000).toFixed(1)}s${failed.length ? ` (${failed.map((r) => r.step.id).join(', ')})` : ''}.`
  );
  return failed.length ? 1 : 0;
}

const TYPE_CANDIDATE = /\.(?:[cm]?tsx?|d\.ts)$/;

function hasTypeCandidates(changes) {
  return changes.some((change) => {
    const workspace = workspaceOf(change.file);
    return (
      workspace &&
      workspace !== 'apps/mobile' &&
      (TYPE_CANDIDATE.test(change.file) ||
        /\/(?:tsconfig[^/]*\.json|package\.json)$/.test(change.file))
    );
  });
}

function readStdin() {
  return fs.readFileSync(0, 'utf8');
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  collectChanges,
  hookDecision,
  main,
  parseArgs,
  parseNameStatus,
  resolveBase,
  runChecks,
  runStep,
  runTypeCheck,
  selectSteps,
  ttrPrefix,
};
