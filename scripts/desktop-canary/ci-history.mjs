import { dayOf } from './shown.mjs';

export const workflow = 'desktop-nightly-release.yaml';
export const historyPath = `actions/workflows/${workflow}/runs?branch=main&per_page=100`;
const slotLength = 2 * 60 * 60 * 1000;
const slotAt = (time) => Math.floor(time / slotLength);
const iso = (time) => new Date(time).toISOString().replace('.000Z', 'Z');
const sha = /^[a-f0-9]{40}$/u;

async function* historyPages(read, query, pageLimit, requireAll = true) {
  const ids = new Set();
  let total;
  for (let page = 1; page <= pageLimit; page++) {
    const { workflow_runs: runs, total_count: count } = await read(
      query + (page === 1 ? '' : '&page=' + page)
    );
    total ??= count;
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count !== total ||
      !Array.isArray(runs) ||
      runs.length !== Math.min(100, total - ids.size)
    )
      throw new Error('Incomplete Canary history');
    for (const { id } of runs) {
      if (!Number.isSafeInteger(id) || id < 1 || ids.has(id))
        throw new Error('Incomplete Canary history');
      ids.add(id);
    }
    yield runs;
    if (ids.size === total) return;
  }
  if (requireAll)
    throw new Error('Incomplete Canary history: page limit reached');
}

export async function* publicationHistory(read, id, requireAll) {
  let first = true;
  for await (const runs of historyPages(read, historyPath, 2, requireAll)) {
    if (first && !runs.some((run) => String(run.id) === id))
      throw new Error('Incomplete Canary history');
    first = false;
    yield* runs;
  }
}

const createdAt = (run) => {
  const time = Date.parse(run.created_at);
  if (!Number.isFinite(time) || iso(time) !== run.created_at)
    throw new Error('Invalid Canary creation time');
  return time;
};

function validateRun(run, workflowId) {
  if (
    run.workflow_id !== workflowId ||
    !Number.isSafeInteger(workflowId) ||
    workflowId < 1 ||
    !Number.isSafeInteger(run.id) ||
    run.id < 1 ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    !['schedule', 'workflow_dispatch'].includes(run.event) ||
    ![
      'completed',
      'queued',
      'requested',
      'pending',
      'waiting',
      'in_progress',
    ].includes(run.status) ||
    run.path !== '.github/workflows/' + workflow ||
    run.head_branch !== 'main' ||
    !sha.test(run.head_sha ?? '')
  )
    throw new Error('Invalid Canary history');
}

async function currentRun(env, read) {
  const id = env.GITHUB_RUN_ID;
  if (!/^[1-9]\d*$/u.test(id ?? '')) throw new Error('Invalid run ID');
  const current = await read('actions/runs/' + id);
  validateRun(current, current.workflow_id);
  if (
    String(current.id) !== id ||
    current.event !== env.GITHUB_EVENT_NAME ||
    current.head_sha !== env.GITHUB_SHA ||
    current.run_attempt !== 1
  )
    throw new Error('Invalid current Canary run');
  return current;
}

async function jobsOf(run, read) {
  const { jobs, total_count: count } = await read(
    `actions/runs/${run.id}/attempts/1/jobs?per_page=100`
  );
  if (
    !Array.isArray(jobs) ||
    jobs.length !== count ||
    jobs.some(
      (job) =>
        job.run_id !== run.id ||
        job.run_attempt !== 1 ||
        job.head_sha !== run.head_sha
    )
  )
    throw new Error('Incomplete Canary jobs');
  return jobs;
}

function jobNamed(jobs, name) {
  const matches = jobs.filter((job) => job.name === name);
  if (matches.length > 1) throw new Error('Ambiguous Canary jobs');
  return matches[0];
}

const awaitingStart = (run) =>
  run.run_attempt === 1 &&
  ['queued', 'pending', 'requested'].includes(run.status);

function slotDecision(run, jobs) {
  const job = jobNamed(jobs, 'canary-admission');
  if (!job) {
    if (
      !jobs.length &&
      (awaitingStart(run) ||
        (run.status === 'completed' &&
          run.run_attempt === 1 &&
          run.conclusion === 'cancelled'))
    )
      return null;
    throw new Error('Missing Canary admission job');
  }
  if (job.status !== 'completed') {
    if (
      awaitingStart(run) &&
      job.status === 'queued' &&
      job.steps?.length === 0
    )
      return null;
    throw new Error('Canary admission is still in progress');
  }
  if (!Array.isArray(job.steps)) throw new Error('Unreadable Canary admission');
  if (run.event === 'workflow_dispatch') {
    // The clock reserves even on a rejected first attempt. Ordinary manual
    // admission is independent of automatic slots.
    if (job.steps.some(({ name }) => name === 'Reserve Canary clock slot'))
      return 'reserved';
    if (
      job.conclusion === 'skipped' ||
      job.steps.some(({ name }) => name === 'Verify Canary admission')
    )
      return null;
    throw new Error('Unknown clock reservation');
  }
  if (job.conclusion === 'skipped') return null;
  const markers = job.steps.filter(({ name }) =>
    name.startsWith('Canary admission ')
  );
  const decisions = markers.filter(
    ({ conclusion }) => conclusion === 'success'
  );
  if (decisions.length === 1 && markers.length === 1) {
    const decision = decisions[0].name.slice('Canary admission '.length);
    if (['selected', 'unchanged', 'manual-required'].includes(decision))
      return 'slot-used';
    if (
      [
        'pending',
        'reserved',
        'expired',
        'rejected',
        'security-hold',
        'slot-used',
      ].includes(decision)
    )
      return null;
  }
  // A legacy successful admission in this slot may have built or skipped an
  // unchanged source. Conservatively treat it as used during the transition.
  if (
    !markers.length &&
    job.conclusion === 'success' &&
    job.steps.some(
      ({ name, conclusion }) =>
        name === 'Verify Canary admission' && conclusion === 'success'
    ) &&
    job.steps.some(({ name }) => name === 'Canary clock selected')
  )
    return 'slot-used';
  if (
    job.conclusion !== 'success' &&
    !decisions.length &&
    ['failure', 'cancelled', 'timed_out'].includes(job.conclusion)
  )
    return null;
  throw new Error('Unknown scheduled Canary decision');
}

async function completeHistory(
  read,
  query,
  limit,
  current,
  start,
  end = Infinity
) {
  const history = [];
  for await (const runs of historyPages(read, query, limit)) {
    for (const run of runs) {
      validateRun(run, current.workflow_id);
      const time = createdAt(run);
      if (time < start || time >= end)
        throw new Error('Unexpected Canary history range');
      history.push(run);
    }
  }
  const listed = history.find(({ id }) => id === current.id);
  if (
    !listed ||
    listed.event !== current.event ||
    listed.head_sha !== current.head_sha ||
    listed.created_at !== current.created_at ||
    listed.run_attempt !== current.run_attempt
  )
    throw new Error('Current run is missing from Canary history');
  return history.filter(({ id }) => id !== current.id);
}

/** Admission holds the workflow concurrency group until all its jobs finish. */
export async function scheduleDecision(env, read, now = Date.now()) {
  if (env.CANARY_CLOCK_ENABLED === 'true') return 'reserved';
  const current = await currentRun(env, read);
  const created = createdAt(current);
  const slot = slotAt(created);
  // An older queued tick must never claim a later slot or replay a missed one.
  if (slot < slotAt(now)) return 'expired';
  if (created > now) throw new Error('Canary creation time is in the future');
  const start = created - slotLength;
  const others = await completeHistory(
    read,
    historyPath + '&created=' + encodeURIComponent('>=' + iso(start)),
    1,
    current,
    start
  );
  for (const run of others) {
    if (run.event === 'schedule' && slotAt(createdAt(run)) !== slot) continue;
    const decision = slotDecision(run, await jobsOf(run, read));
    if (decision) return decision;
  }
  return null;
}

/** Reserve a number for every admitted build on this run's Vietnam date. */
export async function countOfDay(env, read) {
  const current = await currentRun(env, read);
  const day = dayOf(current.created_at);
  const start = Date.parse(
    day.replace(/(..)(..)(..)/u, '20$1-$2-$3T00:00:00+07:00')
  );
  const end = start + 24 * 60 * 60 * 1000;
  const range = iso(start) + '..' + iso(end - 1000);
  const others = await completeHistory(
    read,
    historyPath + '&created=' + encodeURIComponent(range),
    1,
    current,
    start,
    end
  );
  let count = 0;
  for (let index = 0; index < others.length; index += 8) {
    const built = await Promise.all(
      others.slice(index, index + 8).map(async (run) => {
        const jobs = await jobsOf(run, read);
        const admission = jobNamed(jobs, 'canary-admission');
        const build = jobNamed(jobs, 'canary-build');
        if (
          admission?.steps?.some(
            ({ name, conclusion }) =>
              ['Canary admission selected', 'Canary clock selected'].includes(
                name
              ) && conclusion === 'success'
          )
        )
          return true;
        if (
          build?.status === 'completed' &&
          build.conclusion &&
          build.conclusion !== 'skipped'
        )
          return true;
        if (awaitingStart(run) && (!admission || admission.status === 'queued'))
          return false;
        if (admission?.conclusion === 'skipped') return false;
        if (
          run.status !== 'completed' ||
          (!admission && !(run.conclusion === 'cancelled' && jobs.length === 0))
        )
          throw new Error('Missing Canary numbering evidence');
        if (
          admission?.conclusion === 'success' &&
          (!build ||
            build.status !== 'completed' ||
            build.conclusion !== 'skipped' ||
            !Array.isArray(admission.steps))
        )
          throw new Error('Missing Canary numbering evidence');
        return false;
      })
    );
    count += built.filter(Boolean).length;
  }
  return { day, count };
}
