// Type-check the selected workspaces with the Turbo task CI runs. Its `^build`
// edge builds workspace declarations before any dependent is checked, so every
// diagnostic is real and blocks, wherever the file is. One Turbo run also means
// one resource admission and reuse of cached results.

const fs = require('node:fs');
const path = require('node:path');
const { pruneDist } = require('../prune-dist.js');
const { localBinary, localRun } = require('../turbo-local.js');
const { parseDryJson } = require('./affected.js');
const { driveSync } = require('./drive-commands.js');

const MAX_PRINTED_LINES = 120;
// GitHub runners use 2 on four CPUs; validation hosts have more.
const DEFAULT_CONCURRENCY = '4';

function localTurbo(args, env) {
  const run = localRun(args, env);
  return { command: localBinary(), args: run.args, env: run.env };
}

function failure(detail, output = '') {
  return { status: 'fail', detail, output };
}

// Neither a pass nor a failure. Callers print it and decide what it means.
function unchecked(reason, detail) {
  return { status: 'unchecked', reason, detail };
}

function printable(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    .replace(/\u001b\[[0-9;]*m/g, '')
    .trim();
}

function lastLines(output) {
  return output.split('\n').slice(-MAX_PRINTED_LINES).join('\n');
}

// TypeScript without its own type-check. Importers compile this source, and
// the scripts among it run without a compiler.
const NO_TYPE_CHECK = new Set([
  'apps/database',
  'apps/storage-unzip-proxy',
  'packages/fleet-board-schemas',
  'packages/worlds',
]);

function typeCheckState(root, workspace) {
  const manifest = path.join(root, workspace, 'package.json');
  if (!fs.existsSync(manifest)) return 'none';
  if (JSON.parse(fs.readFileSync(manifest, 'utf8')).scripts?.['type-check'])
    return 'script';
  const source = path.join(root, workspace, 'src');
  return !NO_TYPE_CHECK.has(workspace) &&
    fs.existsSync(source) &&
    fs
      .readdirSync(source, { recursive: true })
      .some((file) => /\.[cm]?tsx?$/.test(file))
    ? 'missing'
    : 'none';
}

// Turbo's own record of the run: which tasks ran, from where, and their result.
function readSummary(root, output) {
  const file = /Summary:\s+(\S.*\.json)/.exec(output)?.[1];
  if (!file) return null;
  try {
    const target = path.resolve(root, file.trim());
    const { tasks } = JSON.parse(fs.readFileSync(target, 'utf8'));
    fs.rmSync(target, { force: true });
    return Array.isArray(tasks) ? tasks : null;
  } catch {
    return null;
  }
}

function diagnosticLines(output) {
  const lines = output.split('\n').filter((line) => /error TS\d+:/.test(line));
  if (!lines.length) return lastLines(output);
  const shown = lines.slice(0, MAX_PRINTED_LINES);
  if (shown.length < lines.length)
    shown.push(`... and ${lines.length - shown.length} more`);
  return shown.join('\n');
}

function clearBuildInfo(directory) {
  for (const folder of ['', '.turbo', '.next/cache', 'dist']) {
    const parent = path.join(directory, folder);
    if (!fs.existsSync(parent)) continue;
    for (const name of fs.readdirSync(parent))
      if (name.endsWith('.tsbuildinfo'))
        fs.rmSync(path.join(parent, name), { force: true });
  }
}

/**
 * `context.typeCheck` holds the limits of the calling hook:
 * - `host`: why this machine may not run checks, or null
 * - `warmOnly`: run only when every prerequisite is already cached
 * - `timeoutMs`: limit for the run, including the wait for admission
 *
 * Yields each Turbo command; see drive-commands.js.
 */
function* typeCheckRequests(steps, context) {
  const states = steps.map(({ typeCheck: { workspace } }) => ({
    workspace,
    state: typeCheckState(context.root, workspace),
  }));
  const named = (state) =>
    states
      .filter((entry) => entry.state === state)
      .map((entry) => entry.workspace);
  const missing = named('missing');
  const workspaces = named('script');
  const result = workspaces.length
    ? yield* checkWorkspaces(workspaces, context)
    : { status: 'skip', detail: 'no type-check script' };
  return missing.length && ['pass', 'skip'].includes(result.status)
    ? unchecked(
        'no-script',
        `TypeScript without a type-check script in ${missing.join(', ')}`
      )
    : result;
}

function runTurboTypeCheck(steps, context) {
  return driveSync(typeCheckRequests(steps, context), context.spawn);
}

// Cached passes whose key misses a changed file that the workspace compiles.
// `context.sources` holds the changed files and the source graph.
function stalePasses(workspaces, tasks, sources) {
  if (!sources) return [];
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  return workspaces.filter((workspace) => {
    const own = tasks.find(
      (task) => task.task === 'type-check' && task.directory === workspace
    );
    if (own?.cache?.status !== 'HIT') return false;
    const covered = new Set();
    const closure = new Set([own]);
    for (const task of closure) {
      for (const file of Object.keys(task.inputs ?? {}))
        covered.add(path.posix.join(task.directory, file));
      for (const id of task.dependencies ?? [])
        if (byId.has(id)) closure.add(byId.get(id));
    }
    const missed = sources.changed.filter((file) => !covered.has(file));
    return missed.length > 0 && sources.affected(missed).has(workspace);
  });
}

function* checkWorkspaces(workspaces, context) {
  const limits = context.typeCheck ?? {};
  // A commit does not plan work that it cannot start.
  if (limits.warmOnly && limits.host) return unchecked('host', limits.host);
  const startedAt = limits.startedAt ?? Date.now();
  const timeLeft = () =>
    limits.timeoutMs
      ? {
          timeout: Math.max(1, limits.timeoutMs - (Date.now() - startedAt)),
        }
      : {};
  const timedOut = () =>
    unchecked(
      'timeout',
      `stopped after ${Math.round(limits.timeoutMs / 1000)}s, including planning and the wait for a validation slot`
    );

  function* spawnTurbo(
    extra,
    prefix = [],
    options = {},
    selected = workspaces
  ) {
    const turbo = (context.turbo ?? localTurbo)(
      [
        'run',
        'type-check',
        ...selected.map((workspace) => `--filter=./${workspace}`),
        ...extra,
      ],
      context.env ?? process.env
    );
    const [command, ...args] = [...prefix, turbo.command, ...turbo.args];
    return yield [
      command,
      args,
      {
        cwd: context.root,
        encoding: 'utf8',
        env: turbo.env,
        maxBuffer: 256 * 1024 * 1024,
        ...options,
      },
    ];
  }

  const directories = (tasks) =>
    new Set(
      tasks
        .filter((task) => task.task === 'type-check')
        .map((task) => task.directory?.replaceAll('\\', '/'))
    );
  const covers = (tasks) => {
    const planned = directories(tasks);
    return workspaces.every((workspace) => planned.has(workspace));
  };
  // Planning hashes every input, so reuse the selection's plan when it fits.
  let tasks = context.plannedTasks?.filter((task) =>
    ['build', 'type-check'].includes(task.task)
  );
  if (!tasks || !covers(tasks)) {
    let planned;
    try {
      planned = yield* spawnTurbo(['--dry=json'], [], timeLeft());
    } catch (error) {
      // Turbo is missing, as in a checkout without `bun install`.
      if (limits.host) return unchecked('host', limits.host);
      if (limits.warmOnly) return unchecked('cold', error.message);
      return failure(
        `Turbo could not start: ${error.message} Run \`bun install\` and retry.`
      );
    }
    if (planned.error?.code === 'ETIMEDOUT') return timedOut();
    tasks = parseDryJson(planned.stdout)?.tasks;
    if (planned.error || planned.status !== 0 || !Array.isArray(tasks)) {
      return failure(
        'Turbo could not plan the type-check.',
        planned.error?.message ?? lastLines(printable(planned))
      );
    }
    if (!covers(tasks))
      return failure(`Turbo did not plan all of: ${workspaces.join(', ')}`);
  }

  const misses = tasks.filter(
    (task) => task.command !== '<NONEXISTENT>' && task.cache?.status !== 'HIT'
  );
  const stale = stalePasses(workspaces, tasks, context.sources);
  if ((misses.length || stale.length) && limits.host)
    return unchecked('host', limits.host);
  if (limits.warmOnly) {
    const own = new Set(workspaces);
    const cold = misses.filter(
      (task) => task.task !== 'type-check' || !own.has(task.directory)
    );
    if (cold.length)
      return unchecked(
        'cold',
        `${cold.length} prerequisite task(s) are not cached`
      );
  }

  // Turbo restores a cached build over `dist` without removing what a branch
  // switch left there, and importers would still resolve it.
  for (const task of tasks)
    if (task.task === 'build' && task.command?.includes('prune-dist.js'))
      pruneDist(path.join(context.root, task.directory));

  // tsc can repeat errors saved while declarations were missing. Work that runs
  // starts without saved state, as on a fresh CI checkout.
  for (const task of misses)
    if (task.directory) clearBuildInfo(path.join(context.root, task.directory));

  function* run(selected, extra, work) {
    // Replaying cached results is cheap. Only new work waits for admission.
    const result = yield* spawnTurbo(
      [
        ...extra,
        // A dependent checked against the old declarations of a failed build
        // would cache a pass under the build's inputs, and a retry would replay
        // it. CI may continue past failures: its checkout has no old `dist`.
        '--continue=dependencies-successful',
        '--output-logs=errors-only',
        '--log-order=grouped',
        '--summarize',
        `--concurrency=${context.env?.TURBO_CONCURRENCY || DEFAULT_CONCURRENCY}`,
      ],
      work ? (context.ttr ?? []) : [],
      timeLeft(),
      selected
    );
    if (result.error?.code === 'ETIMEDOUT') return timedOut();
    const output = printable(result);
    if (result.error) return failure(result.error.message, lastLines(output));

    if (result.status !== 0) {
      const failed = (/^\s*Failed:\s+(.+)$/m.exec(output)?.[1] ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
      const builds = failed.filter((name) => !name.endsWith('#type-check'));
      const detail = builds.length
        ? `could not build ${builds.join(', ')}, so its dependents are not verified`
        : `failed: ${failed.join(', ') || `Turbo exited ${result.status}`}`;
      return failure(detail, diagnosticLines(output));
    }
    // An exit code alone cannot show that the selected work ran.
    const ran = readSummary(context.root, output);
    const passed = directories(
      (ran ?? []).filter((task) => task.execution?.exitCode === 0)
    );
    const open = selected.filter((workspace) => !passed.has(workspace));
    if (open.length)
      return failure(
        `Turbo reported no type-check result for ${open.join(', ')}`,
        lastLines(output)
      );
    const tasks = ran.filter((task) => task.command !== '<NONEXISTENT>');
    const cached = tasks.filter((task) => task.cache?.status === 'HIT');
    return {
      status: 'pass',
      detail: `${selected.length} workspace(s), ${cached.length} of ${tasks.length} tasks cached`,
    };
  }

  const result = yield* run(workspaces, [], misses.length > 0);
  if (result.status !== 'pass' || !stale.length) return result;
  // Their declarations are in place now, so only the check itself runs again.
  for (const workspace of stale)
    clearBuildInfo(path.join(context.root, workspace));
  const again = yield* run(stale, ['--only', '--force'], true);
  return again.status === 'pass'
    ? {
        status: 'pass',
        detail: `${result.detail}; ${stale.length} checked again without the cache`,
      }
    : again;
}

module.exports = { runTurboTypeCheck, typeCheckRequests, typeCheckState };
