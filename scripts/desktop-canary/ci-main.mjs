import { appendFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { greenSource, sameReleaseInputs } from './ci-green.mjs';
import { pagePattern, sharedInputs } from './prepare.mjs';
import { pathToFileURL } from 'node:url';
import { checkOwnerSwitches } from './owner-switches.mjs';
import { dayOf } from './shown.mjs';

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
  checkOwnerSwitches(env);
  if (
    (env.GITHUB_JOB === 'canary-approval' || env.CANARY_PREVIOUS_SOURCE) &&
    env.CANARY_OWNER_RECEIVER !== 'true'
  )
    throw new Error('Owner source verification requires the receiver');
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
    comparison.status !== 'ahead' ||
    comparison.merge_base_commit?.sha !== sha ||
    comparison.behind_by !== 0
  )
    throw new Error('Build commit is outside protected main history');
}

// Compare directory identities, not the truncated list of files on a large diff.
async function inputsAt(commit, read, { historical = false } = {}) {
  async function entries(sha, recursive = false) {
    const { tree, truncated } = await read(
      'git/trees/' + sha + (recursive ? '?recursive=1' : '')
    );
    if (truncated !== false || !Array.isArray(tree))
      throw new Error('Incomplete Desktop inputs');
    const lookup = (path, type = 'tree') => {
      const entry = tree.find((item) => item.path === path);
      if (entry?.type !== type || !/^[a-f0-9]{40}$/u.test(entry.sha))
        throw new Error('Missing Desktop input');
      return entry.sha;
    };
    return { lookup, tree };
  }
  const { lookup: root } = await entries(commit);
  const [apps, packages, { lookup: scripts }, { lookup: github }] =
    await Promise.all([
      entries(root('apps'), true),
      entries(root('packages'), true),
      entries(root('scripts')),
      entries(root('.github')),
    ]);
  const { lookup: workflows } = await entries(github('workflows'));
  // Desktop checks route existence. Edits to web page bodies do not change routes.
  const routes = apps.tree
    .filter(
      (item) =>
        item.type === 'blob' && matchesGlob('apps/' + item.path, pagePattern)
    )
    .map((item) => item.path)
    .sort();
  if (!routes.length) throw new Error('Missing Desktop routes');
  return [
    apps.lookup('desktop'),
    JSON.stringify(routes),
    ...sharedInputs.map((path) => {
      const source = path.startsWith('apps/') ? apps : packages;
      const relative = path.slice(path.indexOf('/') + 1);
      // The last Canary may predate a newly staged file.
      if (historical && !source.tree.some((item) => item.path === relative))
        return 'absent';
      return source.lookup(relative, 'blob');
    }),
    scripts('desktop-canary'),
    scripts('desktop-deployment'),
    scripts('desktop-nightly'),
    scripts('safe-fs.js', 'blob'),
    workflows(workflow, 'blob'),
  ].join(':');
}

// Nightly and skipped jobs can leave a green run without a signed Canary.
export async function shouldBuild(env, read = get) {
  await checkMain(env, read);
  if (
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.CANARY_CLOCK !== 'true'
  )
    return true;
  if (!['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME))
    throw new Error('Unexpected Canary trigger');
  const sha = env.GITHUB_SHA;
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${workflow}/runs?branch=main&per_page=100`
  );
  if (
    runs.length !== Math.min(count, 100) ||
    !runs.some((run) => String(run.id) === env.GITHUB_RUN_ID)
  )
    throw new Error('Incomplete Canary history');
  const owner = env.CANARY_OWNER_ENABLED === 'true';
  for (const run of runs) {
    if (String(run.id) === env.GITHUB_RUN_ID) continue;
    if (run.status !== 'completed') {
      if (!owner || run.run_attempt === 1) continue;
      if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1)
        throw new Error('Reconcile unknown Canary attempt');
    }
    if (
      !/^[a-f0-9]{40}$/u.test(run.head_sha ?? '') ||
      run.head_branch !== 'main' ||
      !Number.isSafeInteger(run.id)
    )
      throw new Error('Unexpected Canary history');
    // Only the original attempt can publish. A rerun can hide an uncertain write.
    const query = owner ? 'attempts/1/jobs?' : 'jobs?filter=latest&';
    const { jobs, total_count: total } = await read(
      `actions/runs/${run.id}/${query}per_page=100`
    );
    if (jobs.length !== total) throw new Error('Incomplete Canary jobs');
    // Cancellation before a runner starts cannot publish an offer.
    if (
      owner &&
      run.status === 'completed' &&
      run.conclusion === 'cancelled' &&
      run.run_attempt === 1 &&
      Array.isArray(jobs) &&
      jobs.length === 0
    )
      continue;
    const signers = jobs.filter((job) => job.name === 'canary-sign');
    const [signer] = signers;
    if (
      owner &&
      (!jobs.length ||
        signers.length > 1 ||
        jobs.some(
          (job) =>
            job.run_id !== run.id ||
            job.run_attempt !== 1 ||
            job.head_sha !== run.head_sha ||
            job.status !== 'completed'
        ))
    ) {
      throw new Error('Reconcile original delivery history');
    }
    if (signer?.conclusion !== 'success') {
      if (
        owner &&
        jobs.some(
          (job) =>
            job.name === 'canary-approval' && job.conclusion !== 'skipped'
        )
      )
        throw new Error('Reconcile missing signer');
      continue;
    }
    if (owner) {
      const approvals = jobs.filter((job) => job.name === 'canary-approval');
      const seal = signer.steps?.find(
        (step) =>
          step.name === 'Verify the signed ZIP and encrypt for one device'
      );
      // Assisted builds never establish a delivery baseline. Continue through
      // them so they cannot hide a write whose outcome is still unknown.
      if (!seal && !approvals.length) continue;
      if (approvals.length !== 1 || !seal)
        throw new Error('Reconcile unknown delivery status');
      const [approval] = approvals;
      if (seal.conclusion === 'skipped' && approval.conclusion === 'skipped')
        continue;
      const writes =
        approval.steps?.filter(
          (step) =>
            step.name ===
            'Revalidate the offer and replace only the private feed snapshot'
        ) ?? [];
      if (seal.conclusion !== 'success' || writes.length > 1)
        throw new Error('Reconcile inconsistent delivery status');
      if (approval.conclusion === 'skipped' && !writes.length) continue;
      if (writes.length !== 1)
        throw new Error('Reconcile missing publication evidence');
      if (
        writes[0].conclusion === 'skipped' &&
        approval.conclusion !== 'success'
      )
        continue;
      if (
        writes[0].conclusion !== 'success' ||
        approval.conclusion !== 'success'
      )
        throw new Error(
          'Reconcile uncertain owner delivery before another scheduled write'
        );
    }
    const markers = signer.steps?.filter((step) =>
      step.name.startsWith('Record Canary source ')
    );
    if (env.CANARY_CLOCK === 'true' && markers?.length !== 1)
      throw new Error('Reconcile clock publication source');
    const marker = markers?.[0];
    if (
      marker &&
      (marker.conclusion !== 'success' ||
        !/^Record Canary source [0-9a-f]{40}$/.test(marker.name))
    )
      throw new Error('Invalid signed source');
    const previous = marker ? marker.name.slice(-40) : run.head_sha;
    if (previous === sha) return false;
    if (env.CANARY_OWNER_RECEIVER === 'true') {
      const comparison = await read('compare/' + previous + '...' + sha);
      if (
        comparison.status !== 'ahead' ||
        comparison.merge_base_commit?.sha !== previous ||
        comparison.behind_by !== 0
      ) {
        if (env.CANARY_CLOCK === 'true')
          throw new Error('Reconcile clock source progression');
        return false;
      }
    }
    const [before, current] = await Promise.all([
      inputsAt(previous, read, { historical: true }),
      inputsAt(sha, read),
    ]);
    return before !== current;
  }
  if (runs.length < count) throw new Error('Incomplete Canary history');
  return true;
}

export async function verifyProgression(env, read) {
  const source = env.CANARY_SOURCE;
  const prior = env.CANARY_PREVIOUS_SOURCE;
  if (prior && prior !== 'empty') {
    if (!/^[0-9a-f]{40}$/.test(prior)) throw new Error('Invalid prior source');
    const compared = await read('compare/' + prior + '...' + source);
    if (
      compared.status !== 'ahead' ||
      compared.merge_base_commit?.sha !== prior ||
      compared.behind_by !== 0
    )
      throw new Error('Offer must advance main');
  }
}

/**
 * The day of this run in Vietnam, and how many builds that day already has.
 * Canary runs follow one another, so each of them has its result here. One that
 * failed or was thrown away keeps its place, and no number is used twice. A
 * run of another kind can still be open, and its job without a result isn't one.
 */
export async function countOfDay(env, read = get) {
  const id = env.GITHUB_RUN_ID;
  if (!/^[1-9]\d*$/u.test(id ?? '')) throw new Error('Invalid run ID');
  const day = dayOf((await read('actions/runs/' + id)).created_at);
  // A day in Vietnam begins at 17:00 UTC of the day before.
  const start = Date.parse(
    day.replace(/(..)(..)(..)/u, '20$1-$2-$3T00:00:00+07:00')
  );
  const since = new Date(start).toISOString().replace('.000Z', 'Z');
  const { workflow_runs: runs, total_count: total } = await read(
    `actions/workflows/${workflow}/runs?branch=main&created=` +
      encodeURIComponent('>=' + since) +
      '&per_page=100'
  );
  if (runs.length !== total || !runs.some((run) => String(run.id) === id))
    throw new Error('Incomplete runs of the day');
  const others = runs.filter(
    (run) => String(run.id) !== id && dayOf(run.created_at) === day
  );
  const built = await Promise.all(
    others.map(async (run) => {
      const { jobs, total_count: all } = await read(
        `actions/runs/${run.id}/attempts/1/jobs?per_page=100`
      );
      if (jobs.length !== all) throw new Error('Incomplete Canary jobs');
      return jobs.some(
        ({ name, conclusion }) =>
          name === 'canary-build' && conclusion && conclusion !== 'skipped'
      );
    })
  );
  return { day, count: built.filter(Boolean).length };
}

// A delayed GitHub schedule can arrive after the override is cleared. Use
// the schedule's creation time, not runner start time, to cover queue delays.
async function clockReserved(env, read) {
  if (env.CANARY_CLOCK_ENABLED === 'true') return true;
  const id = env.GITHUB_RUN_ID;
  if (!/^[1-9]\d*$/u.test(id ?? '')) throw new Error('Invalid run ID');
  const current = await read('actions/runs/' + id);
  const created = Date.parse(current.created_at);
  if (
    String(current.id) !== id ||
    current.event !== 'schedule' ||
    current.head_sha !== env.GITHUB_SHA ||
    current.head_branch !== 'main' ||
    current.path !== '.github/workflows/' + workflow ||
    !Number.isSafeInteger(current.workflow_id) ||
    !Number.isFinite(created)
  )
    throw new Error('Invalid scheduled Canary run');
  const since = new Date(created - 4 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/u, 'Z');
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${workflow}/runs?branch=main&event=workflow_dispatch&created=` +
      encodeURIComponent('>=' + since) +
      '&per_page=100'
  );
  if (runs.length !== count) throw new Error('Incomplete clock history');
  for (const run of runs) {
    if (
      run.workflow_id !== current.workflow_id ||
      run.event !== 'workflow_dispatch' ||
      run.head_branch !== 'main' ||
      !/^[a-f0-9]{40}$/u.test(run.head_sha ?? '') ||
      !Number.isSafeInteger(run.id) ||
      run.id < 1
    )
      throw new Error('Invalid clock history');
    const { jobs, total_count: total } = await read(
      `actions/runs/${run.id}/attempts/1/jobs?per_page=100`
    );
    const admissions = jobs.filter((job) => job.name === 'canary-admission');
    const [job] = admissions;
    if (
      jobs.length !== total ||
      admissions.length !== 1 ||
      job.run_id !== run.id ||
      job.run_attempt !== 1 ||
      job.head_sha !== run.head_sha
    )
      throw new Error('Reconcile clock admission');
    if (job.steps?.some((step) => step.name === 'Reserve Canary clock slot'))
      return true;
    if (job.conclusion === 'skipped') continue;
    if (!job.steps?.some((step) => step.name === 'Verify Canary admission'))
      throw new Error('Unknown clock reservation');
  }
  return false;
}

export async function admit(env, read = get) {
  const clock = env.CANARY_CLOCK === 'true';
  if (
    clock &&
    (env.CANARY_CLOCK_ENABLED !== 'true' ||
      env.CANARY_OWNER_ENABLED !== 'true' ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_RUN_ATTEMPT !== '1' ||
      env.CANARY_EXPECTED_SHA !== env.GITHUB_SHA ||
      env.CANARY_PUBLIC_VERSION !== '')
  )
    throw new Error('Expected an enabled private clock on pinned main');
  await checkMain(env, read);
  if (env.GITHUB_EVENT_NAME === 'schedule' && (await clockReserved(env, read)))
    return { build: false, decision: 'reserved' };
  const source =
    env.CANARY_OWNER_RECEIVER === 'true'
      ? await greenSource(
          read,
          env.GITHUB_SHA,
          env.GITHUB_EVENT_NAME !== 'schedule' && !clock,
          clock
        )
      : env.GITHUB_SHA;
  if (!source) return { build: false, decision: 'pending' };
  await sameReleaseInputs(read, source, env.GITHUB_SHA);
  const build = await shouldBuild({ ...env, GITHUB_SHA: source }, read);
  return { source, build, decision: build ? 'selected' : 'unchanged' };
}

export async function recheckSource(env, read = get) {
  await checkMain(env, read);
  if (env.CANARY_OWNER_RECEIVER === 'true') {
    const source = env.CANARY_SOURCE;
    if (env.GITHUB_RUN_ATTEMPT !== '1' || !/^[a-f0-9]{40}$/.test(source ?? ''))
      throw new Error('Missing verified source');
    await checkMain({ ...env, GITHUB_SHA: source }, read);
    await sameReleaseInputs(read, source, env.GITHUB_SHA);
    await greenSource(read, source, true);
    await verifyProgression(env, read);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === 'admit') {
    const result = await admit(process.env);
    if (result.build) Object.assign(result, await countOfDay(process.env));
    for (const [key, value] of Object.entries(result))
      appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + value + '\n');
  } else {
    await recheckSource(process.env);
  }
}
