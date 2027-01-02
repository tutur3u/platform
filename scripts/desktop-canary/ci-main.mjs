import {
  readFreshSecurityRegister,
  securityRegisterHold,
} from '../ci/security-register-gate.mjs';
import { deploymentJobs } from './deployment-history.mjs';
import { appendFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { fixedSource, greenSource, sameReleaseInputs } from './ci-green.mjs';
import { pagePattern, sharedInputs } from './prepare.mjs';
import { pathToFileURL } from 'node:url';
import { checkOwnerSwitches, requireDelivery } from './owner-switches.mjs';
import {
  countOfDay,
  publicationHistory,
  scheduleDecision,
  workflow,
} from './ci-history.mjs';

export { countOfDay } from './ci-history.mjs';

const repository = 'tutur3u/platform';

export async function get(path) {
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

const reopening = 'desktop-canary-reopen.yaml';
/**
 * The last time that a withdrawn feed was opened again, or null. It was shut then,
 * so how an older offer ended no longer matters, and the source that is offered
 * next has to contain the repair.
 */
async function lastReopening(read) {
  const { workflow_runs: runs } = await read(
    `actions/workflows/${reopening}/runs?branch=main&status=success&per_page=1`
  );
  if (!Array.isArray(runs) || runs.length > 1)
    throw new Error('Incomplete Canary reopenings');
  if (!runs.length) return null;
  const [run] = runs;
  const at = Date.parse(run.updated_at);
  const repaired = /^Reopen Canary for a repair in ([a-f0-9]{40})$/u.exec(
    run.display_title ?? ''
  )?.[1];
  if (
    run.path !== '.github/workflows/' + reopening ||
    run.head_branch !== 'main' ||
    run.conclusion !== 'success' ||
    !Number.isFinite(at) ||
    !repaired
  )
    throw new Error('Reconcile an unreadable Canary reopening');
  return {
    isAfter: (jobs) =>
      jobs.some(
        ({ name, conclusion, completed_at: ended }) =>
          name === 'canary-approval' &&
          conclusion !== 'skipped' &&
          Date.parse(ended) < at
      ),
    async isIn(source) {
      if (source === repaired) return true;
      const compared = await read('compare/' + repaired + '...' + source);
      return (
        compared.status === 'ahead' &&
        compared.behind_by === 0 &&
        compared.merge_base_commit?.sha === repaired
      );
    },
  };
}

// Nightly and skipped jobs can leave a green run without a signed Canary.
async function* deployedRuns(read, owner) {
  const environment = owner ? 'desktop-owner-approval' : 'desktop-beta';
  for await (const job of deploymentJobs(read, environment)) {
    if (owner && job.name === 'canary-reopen') continue;
    if (!owner && (job.name !== 'canary-sign' || job.conclusion !== 'success'))
      continue;
    if (owner && (job.name !== 'canary-approval' || job.run_attempt !== 1))
      throw new Error('Reconcile unexpected Desktop approval');
    const run = await read('actions/runs/' + job.run_id);
    if (
      run.path === '.github/workflows/' + workflow &&
      run.id === job.run_id &&
      run.head_sha === job.head_sha
    )
      yield run;
    else if (owner) throw new Error('Reconcile Desktop approval run identity');
  }
}

export async function shouldBuild(env, read = get, { indexed = false } = {}) {
  await checkMain(env, read);
  if (
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.CANARY_CLOCK !== 'true'
  )
    return true;
  if (!['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME))
    throw new Error('Unexpected Canary trigger');
  const sha = env.GITHUB_SHA;
  const owner = env.CANARY_OWNER_ENABLED === 'true';
  const reopened = owner ? await lastReopening(read) : null;
  const history = indexed
    ? deployedRuns(read, owner)
    : publicationHistory(read, env.GITHUB_RUN_ID, owner);
  for await (const run of history) {
    if (String(run.id) === env.GITHUB_RUN_ID) continue;
    if (run.status !== 'completed') {
      if (indexed && owner)
        throw new Error('Reconcile pending Desktop approval');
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
    // Nothing was offered since. Only a source with the repair is worth a build.
    if (reopened?.isAfter(jobs)) return reopened.isIn(sha);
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
  if (reopened) return reopened.isIn(sha);
  return indexed && owner ? null : true;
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

function securityHold(reason) {
  console.error('security-hold: ' + reason);
  return { build: false, decision: 'security-hold' };
}

export async function admit(
  env,
  read = get,
  now = Date.now(),
  { indexed = false } = {}
) {
  const clock = env.CANARY_CLOCK === 'true';
  const scheduled = env.GITHUB_EVENT_NAME === 'schedule';
  const fixed = env.CANARY_FIXED_SOURCE;
  // The clock chooses by itself. Without the receiver nothing looks at the source again.
  if (
    fixed &&
    (clock ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.CANARY_OWNER_RECEIVER !== 'true' ||
      !/^[a-f0-9]{40}$/.test(fixed))
  )
    throw new Error('Expected a full source commit for a manual Canary');
  if (scheduled && env.CANARY_SCHEDULE_ENABLED !== 'true')
    return { build: false, decision: 'schedule-disabled' };
  if (
    clock &&
    (env.CANARY_CLOCK_ENABLED !== 'true' ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_RUN_ATTEMPT !== '1' ||
      env.CANARY_EXPECTED_SHA !== env.GITHUB_SHA ||
      env.CANARY_PUBLIC_VERSION !== '')
  )
    throw new Error('Expected an enabled private clock on pinned main');
  await checkMain(env, read);
  if (scheduled) {
    const decision = await scheduleDecision(env, read, now);
    if (decision) return { build: false, decision };
  }
  // A source that isn't the newest commit may lack a repair that main has.
  const register =
    scheduled || clock || fixed
      ? await readFreshSecurityRegister(read, now)
      : null;
  if (register?.reason) return securityHold(register.reason);
  const source = fixed
    ? await fixedSource(read, fixed, env.GITHUB_SHA)
    : scheduled || env.CANARY_OWNER_RECEIVER === 'true'
      ? await greenSource(
          read,
          env.GITHUB_SHA,
          !scheduled && !clock,
          scheduled || clock
        )
      : env.GITHUB_SHA;
  if (!source) return { build: false, decision: 'pending' };
  if (register) {
    const reason = await securityRegisterHold(register, source);
    if (reason) return securityHold(reason);
  }
  await sameReleaseInputs(read, source, env.GITHUB_SHA);
  const build = await shouldBuild({ ...env, GITHUB_SHA: source }, read, {
    indexed: scheduled && indexed,
  });
  if (build === null) {
    console.log(
      'Owner delivery requires a verified baseline. Run a manual private Canary.'
    );
    return { source, build: false, decision: 'manual-required' };
  }
  return { source, build, decision: build ? 'selected' : 'unchanged' };
}

export async function recheckSource(env, read = get, now = Date.now()) {
  await checkMain(env, read);
  const fixed = env.CANARY_FIXED_SOURCE;
  if (fixed && fixed !== env.CANARY_SOURCE)
    throw new Error('Expected the chosen source');
  if (
    env.GITHUB_EVENT_NAME === 'schedule' ||
    env.CANARY_CLOCK === 'true' ||
    fixed
  ) {
    const reason = await securityRegisterHold(
      await readFreshSecurityRegister(read, now),
      env.CANARY_SOURCE
    );
    if (reason) throw new Error('security-hold: ' + reason);
  }
  if (env.CANARY_OWNER_RECEIVER === 'true') {
    const source = env.CANARY_SOURCE;
    if (env.GITHUB_RUN_ATTEMPT !== '1' || !/^[a-f0-9]{40}$/.test(source ?? ''))
      throw new Error('Missing verified source');
    await checkMain({ ...env, GITHUB_SHA: source }, read);
    await sameReleaseInputs(read, source, env.GITHUB_SHA);
    await greenSource(read, source, true);
    await verifyProgression(env, read);
  }
  // Last, so that the next step signs or publishes on a fresh answer. A stop
  // here skips the publishing step, which leaves no uncertain delivery behind.
  if (env.GITHUB_JOB === 'canary-approval') await requireDelivery(read);
}

class RequestBudgetExceeded extends Error {}

function requestBudget(read, stage, limit) {
  let requests = 0;
  return (path) => {
    if (++requests > limit)
      throw new RequestBudgetExceeded(
        `Canary ${stage} exhausted its GitHub request budget (${limit})`
      );
    return read(path);
  };
}

export async function admitRun(env, read = get, now = Date.now()) {
  const scheduled = env.GITHUB_EVENT_NAME === 'schedule';
  const bounded = (stage, limit) =>
    scheduled ? requestBudget(read, stage, limit) : read;
  try {
    const result = await admit(env, bounded('admission', 120), now, {
      indexed: true,
    });
    if (result.build)
      Object.assign(result, await countOfDay(env, bounded('numbering', 102)));
    return result;
  } catch (error) {
    if (!(error instanceof RequestBudgetExceeded)) throw error;
    console.error(error.message);
    return { build: false, decision: 'rejected' };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === 'admit') {
    const result = await admitRun(process.env);
    for (const [key, value] of Object.entries(result))
      appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + value + '\n');
  } else {
    await recheckSource(process.env);
  }
}
