// Runs Type Check on one of our own machines and skips workspaces that main has
// already passed with the same machine digest. `ttr cache type-check` verifies
// main's signed results and passes them on stdin. Nothing is unpacked, nothing
// is stored for later, and any doubt means that everything runs.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { machineDigests, pattern } = require('./turbo-machine-digest');
const { git, gitEnv, localState } = require('./turbo-machine-files');

const workflow = '.github/workflows/type-check.yaml';
const paused = '--filter=!@tuturuuu/tanstack-web';
const footer =
  'This does not count for a landing, a release or a review. To check everything: bun type-check';

// Both jobs name one exact version. A range would move with GitHub's image.
function pinnedNode(cwd, rev) {
  const text = git(cwd, ['show', rev + ':' + workflow]);
  const versions = ['type-check', 'type-check-pr'].map((job) => {
    const start = text.indexOf('\n  ' + job + ':\n');
    const next = text.slice(start + 1).search(/\n {2}[\w-]+:\n/);
    const body = text.slice(start, next < 0 ? undefined : start + 1 + next);
    return start < 0
      ? undefined
      : /\n\s+node-version: (\d+\.\d+\.\d+)(?=\n|$)/.exec(body)?.[1];
  });
  if (!versions[0] || versions[0] !== versions[1])
    throw new Error('main does not name one exact Node version');
  return versions[0];
}

function findNode(version, home = os.homedir()) {
  const wanted = 'v' + version;
  for (const file of [
    process.execPath,
    path.join(home, '.nvm/versions/node', wanted, 'bin/node'),
  ]) {
    try {
      const found = execFileSync(file, ['--version'], { encoding: 'utf8' });
      if (found.trim() === wanted) return file;
    } catch {
      // Not installed here.
    }
  }
  throw new Error(
    'Node ' + version + ' is missing (nvm install ' + version + ')'
  );
}

function parseInput(text) {
  const { commit, results, run } = JSON.parse(text);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('invalid results');
  const known = new Map(
    Object.entries(results).filter(([, digest]) => pattern.test(digest))
  );
  if (!known.size) throw new Error('main has no results for machines');
  return { commit, known, run };
}

// The runs whose results a pull request may use too. The repository is public,
// so a machine asks GitHub without any credential. A hosted runner shares its
// address with others and passes its own token.
async function verdicts(token, send = fetch) {
  const { goodRuns } = require('./turbo-snapshot-watch');
  try {
    return await goodRuns(async (url) => {
      const response = await send(url, {
        headers: {
          accept: 'application/vnd.github+json',
          ...(token && { authorization: 'Bearer ' + token }),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      const { headers, status } = response;
      if (
        [403, 429].includes(status) &&
        headers.get('x-ratelimit-remaining') === '0'
      ) {
        const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
        const until = reset
          ? ' until ' + new Date(reset).toISOString().slice(11, 16) + ' UTC'
          : '';
        throw new Error("GitHub's hourly request limit is used up" + until);
      }
      return response;
    });
  } catch (error) {
    return error;
  }
}

function requireVerdict(good, run) {
  if (good instanceof Error)
    throw new Error("main's verdicts do not allow reuse: " + good.message);
  if (!good?.has(run))
    throw new Error("main's results have no good verdict up to its newest run");
}

// The workspaces whose result on main describes this checkout.
function reusable({ known, digests, state }) {
  if (state.doubt) throw new Error(state.doubt);
  return new Set(
    [...digests]
      .filter(
        ([dir, { digest, dirs }]) =>
          known.get(dir) === digest &&
          ![...dirs].some((name) => state.dirs.has(name))
      )
      .map(([dir]) => dir)
  );
}

const real = (tasks, kind) =>
  tasks
    .filter((task) => task.task === kind && task.command !== '<NONEXISTENT>')
    .map((task) => task.directory);
const filters = (dirs) => dirs.map((dir) => '--filter=./' + dir);

function createTurbo(cwd, env) {
  let node = process.execPath;
  const call = (args, stdio) =>
    spawnSync(node, ['scripts/turbo-local.js', 'run', ...args], {
      cwd,
      env: {
        ...gitEnv(env),
        PATH: path.dirname(node) + path.delimiter + env.PATH,
      },
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio,
    });
  const runs = path.join(cwd, '.turbo/runs');
  const summaries = () => (fs.existsSync(runs) ? fs.readdirSync(runs) : []);
  return {
    use(file) {
      node = file;
    },
    plan(args) {
      const { status, stdout } = call(
        [...args, '--dry=json'],
        ['ignore', 'pipe', 'inherit']
      );
      if (status !== 0) throw new Error('Turbo could not plan the check');
      return JSON.parse(stdout.slice(stdout.indexOf('{'))).tasks;
    },
    run: (args) => call(args, 'inherit').status ?? 1,
    // Also returns Turbo's own record of which task ended how.
    record(args) {
      const before = new Set(summaries());
      const status = call([...args, '--summarize'], 'inherit').status ?? 1;
      const added = summaries().filter((name) => !before.has(name));
      if (added.length !== 1) return { status, tasks: [] };
      const file = path.join(runs, added[0]);
      const { tasks } = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { status, tasks };
    },
  };
}

const checks = (tasks) => tasks.filter((task) => task.task === 'type-check');

// Checks everything afresh and notes where this machine and main disagree.
function compare({ turbo, reuse, commit, digests, head, log, say }) {
  const args = ['type-check', '--continue=always', '--force', paused];
  const { status, tasks } = turbo.record(args);
  const ended = new Map(
    checks(tasks).map((task) => [task.directory, task.execution?.exitCode])
  );
  const lines = [...reuse].map((dir) => ({
    time: new Date().toISOString(),
    platform: process.platform + '-' + process.arch,
    head,
    main: commit,
    workspace: dir,
    digest: digests.get(dir).digest,
    exitCode: ended.get(dir) ?? null,
  }));
  if (lines.length)
    fs.appendFileSync(
      log,
      lines.map((line) => JSON.stringify(line) + '\n').join(''),
      { mode: 0o600 }
    );
  const differ = lines.filter(({ exitCode }) => exitCode !== 0);
  say('Compared with main: ' + lines.length + ' workspaces.');
  for (const { workspace } of differ)
    say('Passed on main, not here: ' + workspace);
  return status || (differ.length ? 1 : 0);
}

function check(options) {
  const { cwd, input, platform, arch, say, turbo, compareLog } = options;
  let plan;
  try {
    const { commit, known, run } = parseInput(input);
    // Other platforms install other optional packages than main.
    if ((platform !== 'linux' || arch !== 'x64') && !compareLog)
      throw new Error('only Linux x64 machines reuse results');
    // A comparison reuses nothing, so it needs no verdict.
    if (!compareLog) requireVerdict(options.good, run);
    const head = git(cwd, ['rev-parse', '--verify', 'HEAD']).trim();
    const version = pinnedNode(cwd, head);
    turbo.use(findNode(version, options.home));
    const digests = machineDigests({
      cwd,
      rev: head,
      node: 'v' + version,
      bun: options.bun(),
    });
    const reuse = reusable({ known, digests, state: localState(cwd) });
    const all = real(turbo.plan(['type-check', paused]), 'type-check');
    for (const dir of reuse) if (!all.includes(dir)) reuse.delete(dir);
    if (!reuse.size) throw new Error('main has no result for this code');
    const rest = all.filter((dir) => !reuse.has(dir));
    // Results of other checks are not inputs, but declarations are.
    const builds = rest.length
      ? real(turbo.plan(['type-check', ...filters(rest)]), 'build')
      : [];
    // The digests and the files must describe the same commit.
    if (git(cwd, ['rev-parse', '--verify', 'HEAD']).trim() !== head)
      throw new Error('the checkout changed');
    plan = { commit, digests, head, reuse, rest, builds, all };
  } catch (error) {
    say('Checking everything: ' + error.message.split('\n')[0] + '.');
    return turbo.run(['type-check', '--continue=always', paused]);
  }
  if (compareLog) return compare({ ...plan, turbo, say, log: compareLog });

  const { commit, reuse, rest, builds, all } = plan;
  if (builds.length) {
    const status = turbo.run(['build', ...filters(builds)]);
    if (status) return status;
  }
  if (rest.length) {
    // With --only, a task's hash leaves out the dependencies that main checked.
    // An older local result would match although such a dependency changed, so
    // only results that were compiled in this run count.
    const { status, tasks } = turbo.record([
      'type-check',
      '--only',
      '--force',
      '--continue=always',
      ...filters(rest),
    ]);
    if (status) return status;
    const fresh = new Set(
      checks(tasks)
        .filter(
          ({ cache, execution }) =>
            cache?.status === 'MISS' && execution?.exitCode === 0
        )
        .map((task) => task.directory)
    );
    if (rest.some((dir) => !fresh.has(dir))) {
      say('Checking everything: Turbo did not report a new result for each.');
      return turbo.run(['type-check', '--continue=always', paused]);
    }
  }
  say('');
  say(
    `Reused from main's Linux check of ${commit}: ${reuse.size} of ${all.length} workspaces.`
  );
  say(`Checked on this machine: ${rest.length}.`);
  say(footer);
  return 0;
}

module.exports = {
  check,
  createTurbo,
  findNode,
  main,
  pinnedNode,
  reusable,
  verdicts,
};

async function main(options = {}) {
  // Removed from this process, so that no program it starts can inherit it.
  const token = process.env.TURBO_PROOF_GITHUB_TOKEN;
  delete process.env.TURBO_PROOF_GITHUB_TOKEN;
  const { cwd = path.resolve(__dirname, '../..'), send, ...rest } = options;
  const compareLog = process.env.TTR_CACHE_COMPARE_LOG;
  return check({
    cwd,
    input: rest.input ?? fs.readFileSync(0, 'utf8'),
    good: compareLog ? undefined : await verdicts(token, send),
    platform: process.platform,
    arch: process.arch,
    say: (line) => console.log(line),
    turbo: createTurbo(cwd, process.env),
    bun: () => execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(),
    compareLog,
    ...rest,
  });
}

if (require.main === module)
  main().then((status) => {
    process.exitCode = status;
  });
