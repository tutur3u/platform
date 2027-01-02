import { execFileSync } from 'node:child_process';

const repository = 'tutur3u/platform';
const workflow = 'security-checks.yaml';
const jobName = 'Findings register';
const sha = /^[0-9a-f]{40}$/u;
const maxAge = 26 * 60 * 60 * 1000;
const lockfiles = [
  '*.lock',
  '*.lockb',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'lockfile.json',
  'composer.lock',
  'packages.lock.json',
  'Podfile.lock',
  'gradle.lockfile',
].map((name) => ':(glob)**/' + name);

const git = (args) =>
  execFileSync('git', args, {
    stdio: 'ignore',
    timeout: 15000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });

function matchingLocks(register, candidate) {
  const missing = [register, candidate].filter((commit) => {
    try {
      git(['cat-file', '-e', commit + '^{commit}']);
      return false;
    } catch {
      return true;
    }
  });
  if (missing.length)
    git([
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      '--depth=1',
      '--filter=blob:none',
      'https://github.com/' + repository + '.git',
      ...missing,
    ]);
  try {
    git([
      'diff',
      '--no-ext-diff',
      '--no-renames',
      '--quiet',
      register,
      candidate,
      '--',
      ...lockfiles,
    ]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

const active = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];

function runQuery(event) {
  return `actions/workflows/${workflow}/runs?branch=main&event=${event}`;
}

async function listedRuns(read, event, size, status) {
  const path =
    runQuery(event) + '&per_page=' + size + (status ? '&status=' + status : '');
  const { workflow_runs: runs, total_count: count } = await read(path);
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    !Array.isArray(runs) ||
    runs.length !== Math.min(count, size)
  )
    throw new Error('Incomplete security register history');
  for (const run of runs) {
    if (
      run.event !== event ||
      run.path !== '.github/workflows/' + workflow ||
      !(status
        ? run.status === status
        : ['completed', ...active].includes(run.status)) ||
      run.head_branch !== 'main' ||
      run.repository?.full_name !== repository ||
      run.head_repository?.full_name !== repository ||
      !sha.test(run.head_sha ?? '') ||
      !Number.isFinite(Date.parse(run.created_at)) ||
      !Number.isSafeInteger(run.id) ||
      run.id < 1 ||
      !Number.isSafeInteger(run.run_attempt) ||
      run.run_attempt < 1
    )
      throw new Error('Invalid security register run');
  }
  return { runs, count };
}

async function registerHistory(read, event) {
  const { runs, count } = await listedRuns(read, event, 100);
  if (runs.some((run) => active.includes(run.status)))
    return { pending: true, runs };
  // Reruns retain their creation date. Beyond the recent page, ask for active
  // runs directly so an older rerun cannot disappear behind newer receipts.
  if (count > runs.length) {
    const unfinished = await Promise.all(
      active.map((status) => listedRuns(read, event, 1, status))
    );
    if (unfinished.some(({ count }) => count > 0))
      return { pending: true, runs };
  }
  return { pending: false, runs };
}

/** Read the register and a stable reason code suitable for a release job. */
export async function readFreshSecurityRegister(read, now = Date.now()) {
  const hold = (reason) => ({ source: null, reason });
  if (!Number.isFinite(now)) return hold('register-unreadable');
  try {
    const histories = await Promise.all(
      ['schedule', 'workflow_dispatch'].map((event) =>
        registerHistory(read, event)
      )
    );
    if (histories.some(({ pending }) => pending))
      return hold('register-pending');
    const [run] = histories
      .flatMap(({ runs }) => runs)
      .sort(
        (a, b) =>
          Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id
      );
    if (!run) return hold('register-missing');
    if (Date.parse(run.created_at) > now) return hold('register-unreadable');
    const { jobs, total_count: total } = await read(
      `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
    );
    if (!Array.isArray(jobs) || jobs.length !== total)
      return hold('register-unreadable');
    const matches = jobs.filter(({ name }) => name === jobName);
    const [job] = matches;
    if (!matches.length) return hold('register-missing');
    if (
      matches.length !== 1 ||
      job.status !== 'completed' ||
      job.run_id !== run.id ||
      job.run_attempt !== run.run_attempt ||
      job.head_sha !== run.head_sha
    )
      return hold('register-unreadable');
    if (job.conclusion !== 'success') return hold('register-failed');
    const ended = Date.parse(job.completed_at);
    if (
      !Number.isFinite(ended) ||
      ended > now ||
      ended < Date.parse(run.created_at)
    )
      return hold('register-unreadable');
    if (now - ended > maxAge) return hold('register-stale');
    return { source: run.head_sha, reason: null };
  } catch {
    return hold('register-unreadable');
  }
}

export async function securityRegisterHold(
  register,
  candidate,
  locksMatch = matchingLocks
) {
  if (register.reason) return register.reason;
  if (!sha.test(register.source ?? '') || !sha.test(candidate ?? ''))
    return 'lockfiles-unreadable';
  try {
    return register.source === candidate ||
      (await locksMatch(register.source, candidate)) === true
      ? null
      : 'lockfiles-changed';
  } catch {
    return 'lockfiles-unreadable';
  }
}
