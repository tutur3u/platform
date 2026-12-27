import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'tutur3u/platform';
const workflow = 'desktop-nightly-release.yaml';

async function get(path) {
  const url = `https://api.github.com/repos/${repository}/${path}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Canary admission HTTP ${response.status}`);
  return response.json();
}

// Re-run only the signing job of the same run, once, when no Mac was
// assigned. A partial signing attempt requires a new build number.
async function checkUnusedSigner(env, read) {
  const id = env.GITHUB_RUN_ID;
  if (!/^[1-9]\d*$/u.test(id ?? '')) throw new Error('Invalid run ID');
  const { jobs, total_count: total } = await read(
    `actions/runs/${id}/attempts/1/jobs?per_page=100`
  );
  const one = (name) => {
    const matches = jobs.filter((job) => job.name === name);
    const job = matches[0];
    if (
      jobs.length !== total ||
      matches.length !== 1 ||
      String(job.run_id) !== id ||
      job.head_sha !== env.GITHUB_SHA ||
      job.run_attempt !== 1 ||
      job.status !== 'completed'
    )
      throw new Error('Incomplete original Canary job history');
    return job;
  };
  const sign = one('canary-sign');
  if (
    one('canary-admission').conclusion !== 'success' ||
    one('canary-build').conclusion !== 'success' ||
    sign.conclusion !== 'cancelled' ||
    sign.runner_id !== 0 ||
    sign.runner_name !== '' ||
    !Array.isArray(sign.steps) ||
    sign.steps.length !== 0
  )
    throw new Error('Expected an unused Canary signer');
}

export async function checkMain(env, read = get) {
  const sha = env.GITHUB_SHA;
  if (
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_REF_PROTECTED !== 'true' ||
    (env.GITHUB_RUN_ATTEMPT !== '1' &&
      !(env.GITHUB_RUN_ATTEMPT === '2' && env.GITHUB_JOB === 'canary-sign')) ||
    !/^[a-f0-9]{40}$/u.test(sha ?? '')
  )
    throw new Error('Expected a protected main run');
  if (env.GITHUB_RUN_ATTEMPT === '2') await checkUnusedSigner(env, read);
  const branch = await read('branches/main');
  if (
    branch.name !== 'main' ||
    branch.protected !== true ||
    !/^[a-f0-9]{40}$/u.test(branch.commit?.sha ?? '')
  )
    throw new Error('Protected main moved or is unavailable');
  const tip = branch.commit.sha;
  if (tip === sha) return;
  const comparison = await read(`compare/${sha}...${tip}`);
  if (
    !['identical', 'ahead'].includes(comparison.status) ||
    comparison.merge_base_commit?.sha !== sha ||
    comparison.behind_by !== 0
  )
    throw new Error('Build commit is outside protected main history');
}

// The same workflow also runs Nightly. A green workflow with a skipped
// Canary build is not an attempt. Inspect attempt one even after a rerun.
export async function shouldBuild(env, read = get) {
  await checkMain(env, read);
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') return true;
  if (!['push', 'schedule'].includes(env.GITHUB_EVENT_NAME))
    throw new Error('Unexpected Canary trigger');
  const sha = env.GITHUB_SHA;
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${workflow}/runs?branch=main&head_sha=${sha}&per_page=100`
  );
  if (
    runs.length !== count ||
    !runs.some((run) => String(run.id) === env.GITHUB_RUN_ID)
  )
    throw new Error('Incomplete Canary history');
  for (const run of runs) {
    if (String(run.id) === env.GITHUB_RUN_ID || run.status !== 'completed')
      continue;
    if (
      run.head_sha !== sha ||
      run.head_branch !== 'main' ||
      !Number.isSafeInteger(run.id)
    )
      throw new Error('Unexpected Canary history');
    const { jobs, total_count: total } = await read(
      `actions/runs/${run.id}/attempts/1/jobs?per_page=100`
    );
    if (jobs.length !== total) throw new Error('Incomplete Canary jobs');
    if (
      jobs.some(
        (job) => job.name === 'canary-build' && job.conclusion !== 'skipped'
      )
    )
      return false;
  }
  return true;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === 'admit') {
    const build = await shouldBuild(process.env);
    appendFileSync(process.env.GITHUB_OUTPUT, `build=${build}\n`);
    if (!build) console.log('Canary already attempted for this main commit');
  } else {
    await checkMain(process.env);
  }
}
