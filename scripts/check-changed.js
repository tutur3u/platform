#!/usr/bin/env node

/**
 * Fast changed-files gate. Maps paths changed since the merge base with
 * origin/main to the checks CI most often fails on.
 *
 * Usage:
 *   bun check:changed [--base <ref>] [--committed] [--only <id>] [--skip <id>]
 *     [--checker auto|tsc|tsrs] [--fail-fast] [--dry-run] [--no-ttr]
 *     [--files <path>...]
 *
 * CHECK_CHANGED_CONCURRENCY=<n> lets up to n source scans overlap. The default,
 * 1, runs one step at a time.
 *
 * `--hook` and `--commit-hook` are used by .githooks. Exit 1 means a check
 * failed or a required check did not run.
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
const os = require('node:os');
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
  upstreamDependencies,
} = require('./check-changed/workspaces.js');
const {
  OXC_VERSION,
  planChecks,
  workspaceOf,
} = require('./check-changed/plan.js');
const { affectsDocsInventory } = require('./generate-docs-inventory.js');
const {
  commandDeadline,
  queueReason,
  restrictedHost,
  typeCheckLimits,
  verdict,
} = require('./check-changed/hook-limits.js');
const {
  isPausedPath,
  isSharedTypeInput,
  isTypeInput,
} = require('./check-changed/plan-paths.js');
const {
  CONCURRENCY_ENV,
  checkConcurrency,
  defaultScanConcurrency,
} = require('./check-changed/parallel-steps.js');
const { notRun } = require('./check-changed/push-skip.js');
const { sourceGraph } = require('./check-changed/source-edges.js');
const { typeCheckProjects } = require('./check-changed/type-check.js');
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
    commitHook: false,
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
    else if (arg === '--commit-hook') options.commitHook = true;
    else if (arg === '--committed') options.committed = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--fail-fast') options.failFast = true;
    else if (arg === '--hook') options.hook = options.committed = true;
    else if (arg === '--hook-remote') options.hookRemote = next();
    else if (arg === '--only') options.only.push(next());
    else if (arg === '--skip') options.skip.push(next());
    else if (arg === '--no-ttr') options.ttr = false;
    else if (arg === '--files') options.files = argv.slice(index + 1);
    else if (arg.split('=')[0] === '--priority')
      throw new Error(
        '--priority is an option of the broker, not of check:changed. Use `ttr resources run --priority <level> -- bun check:changed`.'
      );
    else throw new Error(`Unknown argument: ${arg}`);
    if (options.files) break;
  }
  if (options.files) assertSafePaths(options.files);
  if (!CHECKERS.has(options.checker)) {
    throw new Error(`--checker must be one of ${[...CHECKERS].join(', ')}`);
  }
  return options;
}

// Reading the queue waits for its lock, which a busy host can hold for minutes.
const STATUS_LIMIT_MS = 5 * 60_000;
const COMMIT_STATUS_LIMIT_MS = 5_000;

function ttrPrefix(
  enabled,
  execFile,
  env = process.env,
  resolveCli = trustedTtr,
  warn = console.warn,
  onStatus = () => {},
  timeout = STATUS_LIMIT_MS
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
        timeout,
      })
    );
    onStatus(status);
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

// What tsc can read; JSON imports are typed from their content.
const COMPILED = /\.(?:[cm]?[jt]sx?|json)$/;
const MAX_PUSH_TIPS = 16;
const FORMAT_CHECKS = ['oxfmt', 'oxlint'];

function main(argv = process.argv.slice(2), deps = {}) {
  const startedAt = Date.now();
  const execFile = deps.execFile ?? execFileSync;
  const log = deps.log ?? console.log;
  const options = parseArgs(argv);
  // Why this process may not start new type-check work, or null.
  let host = restrictedHost(
    deps.hostname ?? os.hostname(),
    deps.env ?? process.env
  );
  let pushes = [];
  let committedOnly = false;
  let usedDefaultHookOnly = false;
  if (options.hook) {
    const stdin = deps.stdin ?? readStdin();
    const decision = hookDecision({
      stdin,
      env: deps.env ?? process.env,
      execFile,
      host,
      needsTree: !(
        options.only.length &&
        options.only.every((id) => id === 'agent-guidance-paths')
      ),
    });
    if (!decision.run) {
      log(notRun(decision));
      return decision.failed ? 1 : 0;
    }
    if (!decision.full && !options.only.length) {
      usedDefaultHookOnly = true;
      options.only = [
        'branch-name',
        ...FORMAT_CHECKS,
        'shadcn-lint',
        ...(decision.types ? ['type-check', ...SCRIPT_TEST_STEP_IDS] : []),
      ];
    }
    if (!decision.types)
      log('check:changed: types NOT CHECKED - the push holds only tags.');
    if (decision.unseen && !decision.full)
      log(
        `check:changed: NOT CHECKED - ${decision.unseen.join(', ')}: the commit is not checked out.`
      );
    pushes = decision.pushed;
    committedOnly = decision.committedOnly === true;
  }
  if (options.commitHook) options.only = [...FORMAT_CHECKS, 'type-check'];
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
  if (!base && !options.files && !committedOnly) {
    log(
      'check:changed refused: no common commit with origin/main, so the changes are unknown. Run `git fetch origin main`, or pass --base <ref>.'
    );
    return 1;
  }
  const head = options.committed ? git(['rev-parse', 'HEAD'], execFile) : null;
  const committedRefs = options.hook ? pushedCommits : head ? [head] : [];
  const changes = committedOnly
    ? []
    : options.files
      ? options.files.map((file) => ({
          status: fs.existsSync(path.join(deps.root ?? ROOT, file)) ? 'M' : 'D',
          file,
        }))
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
  if (
    (options.commitHook || usedDefaultHookOnly) &&
    affectsDocsInventory(changes, root)
  ) {
    options.only = [...options.only, 'docs-inventory'];
  }
  const exists = (file) => fs.existsSync(path.join(root, file));
  const workspaces = readWorkspaces(root);
  let affectedWorkspaces;
  let plannedTasks;
  let sources = null;
  // A commit checks the changed workspaces only; the push adds dependents.
  if (options.commitHook) affectedWorkspaces = [];
  else if (hasTypeCandidates(changes) && base) {
    const selection = (deps.selectAffected ?? selectAffectedWorkspaces)({
      root,
      mergeBase: base,
      env: deps.env ?? process.env,
      spawn: deps.spawnTurbo ?? spawnSync,
      timeout: typeCheckLimits(options, host).timeoutMs,
      workspaces,
    });
    if (selection.ok) {
      affectedWorkspaces = selection.workspaces;
      plannedTasks = selection.tasks;
      log(
        `  turbo dry graph selected ${selection.workspaces.length} package(s)`
      );
    } else {
      log('  turbo dry graph unavailable; using reverse dependents');
    }
  }
  // Root scripts and configuration count too: workspaces compile some of them.
  const compiled = changes
    .map((change) => change.file)
    .filter((file) => COMPILED.test(file) && !isPausedPath(file));
  if (!options.commitHook && compiled.length)
    sources = {
      changed: compiled,
      affected: sourceGraph({
        root,
        workspaces,
        git: (args) => grepGit(args, root, execFile),
      }),
    };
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
    sourceOwners: sources ? [...sources.affected(sources.changed)] : [],
    base,
    oxfmtBinary: localOxfmt(root),
    ...validationBranch(execFile, pushes),
    exists,
    root,
    readMeetDurableRoomTests: () => readMeetDurableRoomTests(root),
    readSource: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    workflowScanningTests: () => findWorkflowScanningTests(root),
    // The commit hook only runs formatting, lint and types.
    grep: options.commitHook
      ? undefined
      : (args) => grepGit(args, root, execFile),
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
  if (!options.hook && !options.commitHook) {
    const unmatched = options.only.filter(
      (id) => !selectSteps(plan.steps, [id], []).length
    );
    if (unmatched.length) {
      log(
        `check:changed: NOT CHECKED - no step for this change matches --only ${unmatched.join(', ')}. Steps: ${plan.steps.map((step) => step.id).join(', ')}.`
      );
      return 1;
    }
  }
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
          // Their builds compile the dependencies' files from the worktree.
          ...upstreamDependencies(
            worktreeSteps
              .map((step) => step.typeCheck?.workspace)
              .filter(Boolean),
            workspaces
          ),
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
  log(
    `check:changed: ${changes.length} changed file(s) since ${base?.slice(0, 10) ?? 'n/a'}; ${steps.length} step(s).`
  );
  for (const [id, reason] of plan.skipped) log(`  ${id}: ${reason}`);
  if (options.dryRun) {
    for (const step of steps) {
      const command = step.typeCheck
        ? `turbo run type-check --filter=./${step.typeCheck.workspace}${options.checker === 'tsrs' ? ', then tsrs advisory + tsc' : ''}`
        : step.inline
          ? '(inline)'
          : [step.command, ...step.args].join(' ');
      log(`  ${step.id}: ${command}`);
    }
    return 0;
  }
  let ttr = null;
  try {
    // Reading the queue takes seconds on a busy host, so only queued work asks.
    ttr = ttrPrefix(
      options.ttr && steps.some((step) => step.heavy || step.typeCheck),
      execFile,
      deps.env ?? process.env,
      deps.resolveCli ?? trustedTtr,
      (message) => log(`  warning: ${message}`),
      (status) => {
        // A commit never waits in the validation queue.
        if (options.commitHook) host ??= queueReason(status);
      },
      options.commitHook ? COMMIT_STATUS_LIMIT_MS : STATUS_LIMIT_MS
    );
  } catch (error) {
    if (!options.commitHook) throw error;
    host ??=
      error.cause?.code === 'ETIMEDOUT'
        ? 'the validation queue did not answer'
        : error.message;
  }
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
  const childEnv = createChildEnv(deps.env ?? process.env);
  // It configures this run, not the gate runs that tests start.
  delete childEnv[CONCURRENCY_ENV];
  const context = {
    checker: options.checker,
    checkers: {
      tsc: [...(ttr ?? []), path.join(root, 'node_modules/.bin/tsc')],
      tsrs: tsrs ? [...(ttr ?? []), tsrs] : null,
    },
    env: {
      ...childEnv,
      TUTURUUU_CHECK_COMMITTED_TREE: head ?? '',
    },
    concurrency: checkConcurrency(options, deps.env ?? process.env, log),
    deadline: commandDeadline(options, startedAt),
    failFast: options.failFast,
    plannedTasks,
    sources,
    root,
    spawn: deps.spawn ?? spawnSync,
    ttr,
    turbo: deps.turbo,
    typeCheck: typeCheckLimits(options, host, startedAt),
  };
  const started = Date.now();
  const finish = (results) => {
    const { exitCode, lines } = verdict(
      results,
      options,
      ((Date.now() - started) / 1000).toFixed(1)
    );
    for (const line of lines) log(line);
    return exitCode;
  };
  const results = (deps.runChecks ?? runChecks)(steps, context, log);
  // Overlapping steps finish later, so their exit code is a promise.
  return results instanceof Promise ? results.then(finish) : finish(results);
}

function hasTypeCandidates(changes) {
  return changes.some(
    ({ file }) => isTypeInput(file) || isSharedTypeInput(file)
  );
}

// git grep exits 1 when nothing matches.
function grepGit(args, cwd, execFile) {
  try {
    return git(args, execFile, { cwd, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    if (error.status === 1) return '';
    throw error;
  }
}

function readStdin() {
  return fs.readFileSync(0, 'utf8');
}

if (require.main === module) {
  (async () => {
    const cliEnv =
      process.env[CONCURRENCY_ENV] === undefined
        ? {
            ...process.env,
            [CONCURRENCY_ENV]: String(defaultScanConcurrency()),
          }
        : process.env;
    process.exitCode = await main(process.argv.slice(2), { env: cliEnv });
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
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
