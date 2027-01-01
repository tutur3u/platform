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
}

async function latestRun(read, event) {
  const data = await read(
    `actions/workflows/${workflow}/runs?branch=main&status=completed&event=${event}&per_page=1`
  );
  const runs = data.workflow_runs;
  if (
    !Number.isSafeInteger(data.total_count) ||
    data.total_count < 0 ||
    !Array.isArray(runs) ||
    runs.length !== Math.min(data.total_count, 1)
  )
    throw new Error('Incomplete security register history');
  const [run] = runs;
  if (
    run &&
    (run.event !== event ||
      run.path !== '.github/workflows/' + workflow ||
      run.status !== 'completed' ||
      run.head_branch !== 'main' ||
      run.repository?.full_name !== repository ||
      run.head_repository?.full_name !== repository ||
      !sha.test(run.head_sha ?? '') ||
      !Number.isFinite(Date.parse(run.created_at)) ||
      !Number.isSafeInteger(run.id) ||
      run.id < 1 ||
      !Number.isSafeInteger(run.run_attempt) ||
      run.run_attempt < 1)
  )
    throw new Error('Invalid security register run');
  return run;
}

/** A candidate is covered by the newest completed register, or stays on hold. */
export async function readFreshSecurityRegister(read, now = Date.now()) {
  if (!Number.isFinite(now)) return null;
  try {
    const runs = await Promise.all(
      ['schedule', 'workflow_dispatch'].map((event) => latestRun(read, event))
    );
    const [run] = runs
      .filter(Boolean)
      .sort(
        (a, b) =>
          Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id
      );
    if (!run || Date.parse(run.created_at) > now) return null;
    const { jobs, total_count: total } = await read(
      `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
    );
    if (!Array.isArray(jobs) || jobs.length !== total) return null;
    const matches = jobs.filter(({ name }) => name === jobName);
    const [job] = matches;
    if (
      matches.length !== 1 ||
      job.status !== 'completed' ||
      job.conclusion !== 'success' ||
      job.run_id !== run.id ||
      job.run_attempt !== run.run_attempt ||
      job.head_sha !== run.head_sha
    )
      return null;
    const age = now - Date.parse(job.completed_at);
    if (
      !(age >= 0 && age <= maxAge) ||
      Date.parse(job.completed_at) < Date.parse(run.created_at)
    )
      return null;
    return run.head_sha;
  } catch {
    return null;
  }
}

export async function securityRegisterCovers(
  register,
  candidate,
  locksMatch = matchingLocks
) {
  if (!sha.test(register ?? '') || !sha.test(candidate ?? '')) return false;
  try {
    return (
      register === candidate || (await locksMatch(register, candidate)) === true
    );
  } catch {
    return false;
  }
}
