// What was sent to internal testers before: which run is busy, what each
// platform received last, and how the last start of the timer ended. Both
// workflows that can upload count, and so do uploads started by a person.
import {
  attemptName,
  BOT,
  HISTORY_FILES,
  periodOf,
  RECORD_STEP,
  SHA,
  STUCK_RUN,
  Stop,
  stopUnless,
  TARGETS,
  TIMER_FILE,
  timerJob,
} from './facts.mjs';
import { fileName } from './github.mjs';

const ACTIVE = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];
const runsOf = (file) => `actions/workflows/${fileName(file)}/runs`;

/** GitHub writes the mode in the title of each run. */
function deliversTo(run, platform) {
  return (
    run?.event === 'workflow_dispatch' &&
    run.head_branch === 'main' &&
    HISTORY_FILES.includes(run.path) &&
    String(run.display_title).endsWith(`(${TARGETS[platform].mode})`)
  );
}

/**
 * Stops while any run of the two workflows is queued or running. Runs behind
 * `ownRun` in the same queue may wait, so then only running ones count.
 */
export async function requireIdle(github, ownRun) {
  for (const file of HISTORY_FILES)
    for (const status of ownRun ? ['in_progress'] : ACTIVE)
      for (const run of await github.all(
        `${runsOf(file)}?status=${status}`,
        'workflow_runs'
      )) {
        if (run.id === ownRun) continue;
        if (run.id === STUCK_RUN && run.status === 'queued') {
          const jobs = await github.all(
            `actions/runs/${run.id}/jobs?filter=all`,
            'jobs'
          );
          if (jobs.length === 0) continue;
        }
        throw new Stop(`Run ${run.id} is not finished.`, {
          quiet: run.id !== STUCK_RUN,
        });
      }
}

/**
 * What a finished run did with the upload step of a platform: `none`,
 * `uploaded` or `unclear`. All attempts count.
 */
export async function uploadOf(github, run, platform) {
  const { job: jobName, upload } = TARGETS[platform];
  const jobs = await github.all(
    `actions/runs/${run.id}/jobs?filter=all`,
    'jobs'
  );
  let found = { state: 'none' };
  for (const job of jobs) {
    if (job.name !== jobName || job.conclusion === 'skipped') continue;
    const steps = (job.steps ?? []).filter((step) => step.name === upload);
    const [step] = steps;
    if (steps.length === 1 && step.conclusion === 'skipped') continue;
    // Without a listed step nobody knows, so that is unclear as well.
    const startedAt = Date.parse(step?.started_at ?? run.created_at);
    stopUnless(Number.isFinite(startedAt), `Run ${run.id} has no start time.`);
    const uploaded = steps.length === 1 && step.conclusion === 'success';
    if (found.state === 'uploaded' && !uploaded) continue;
    found = {
      state: uploaded ? 'uploaded' : 'unclear',
      attempt: job.run_attempt ?? 1,
      startedAt,
    };
  }
  return found;
}

/**
 * What a person read in the store about a run: a tag
 * `rn-store-read-<platform>-<run>-uploaded` on the uploaded commit, or the same
 * name with `-absent` on any commit. Only an administrator can create it.
 */
async function personRead(github, runId, platform) {
  const prefix = `rn-store-read-${platform}-${runId}-`;
  const refs = await github.get(`git/matching-refs/tags/${prefix}`);
  stopUnless(Array.isArray(refs), 'The tags cannot be read.');
  if (!refs.length) return null;
  const [{ ref, object }] = refs;
  const answer = ref?.slice(`refs/tags/${prefix}`.length);
  stopUnless(
    refs.length === 1 &&
      ['uploaded', 'absent'].includes(answer) &&
      object?.type === 'commit' &&
      SHA.test(object.sha),
    `The tag about run ${runId} is unreadable.`
  );
  return { answer, source: object.sha };
}

/** The commit a finished upload sent, from the receipt of that attempt. */
function receiptSource(github, run, platform, attempt) {
  const receipt = github.readArtifact(
    run.id,
    `rn-receipt-${platform}-${attempt}`
  );
  stopUnless(
    receipt?.platform === platform &&
      receipt.run === `${run.id}/${attempt}` &&
      SHA.test(receipt.source) &&
      ['uploaded', 'already-present'].includes(receipt.result),
    `The receipt of run ${run.id} does not confirm its upload.`
  );
  return receipt.source;
}

/**
 * Reads the runs of a workflow, newest first. Each of these workflows has run
 * before the timer does, so an empty list is a wrong answer.
 */
async function* runsBefore(github, file, event) {
  let empty = true;
  for await (const run of github.each(
    `${runsOf(file)}?event=${event}`,
    'workflow_runs'
  )) {
    empty = false;
    yield run;
  }
  stopUnless(!empty, `GitHub lists no run of ${fileName(file)}.`);
}

/** The newest upload of one workflow, or null when it never uploaded. */
async function lastUploadBy(github, file, platform, { period, ownRun }) {
  for await (const run of runsBefore(github, file, 'workflow_dispatch')) {
    if (run.id === ownRun || run.id === STUCK_RUN) continue;
    if (!deliversTo(run, platform)) continue;
    const upload = await uploadOf(github, run, platform);
    if (upload.state === 'none') continue;
    const read = await personRead(github, run.id, platform);
    if (upload.startedAt >= period.start)
      throw new Stop(
        `Run ${run.id} already started an upload for ${platform} in this period.`,
        { quiet: upload.state === 'uploaded' || read !== null }
      );
    if (read?.answer === 'absent') continue;
    stopUnless(
      read || upload.state === 'uploaded',
      `The upload of run ${run.id} for ${platform} has an unclear result. A person must read the store first.`
    );
    return {
      run: run.id,
      startedAt: upload.startedAt,
      source:
        read?.source ?? receiptSource(github, run, platform, upload.attempt),
    };
  }
  return null;
}

/**
 * The commit the testers of a platform have. Stops when no upload is known,
 * when one already started in this period, and when a result is unclear and
 * nobody has read the store.
 */
export async function lastUpload(github, platform, { now, ownRun }) {
  const found = [];
  for (const file of HISTORY_FILES)
    found.push(
      await lastUploadBy(github, file, platform, {
        period: periodOf(now),
        ownRun,
      })
    );
  const [last] = found
    .filter(Boolean)
    .sort((a, b) => b.startedAt - a.startedAt);
  stopUnless(last, `No earlier upload for ${platform} is known.`);
  return last;
}

/**
 * The starts of the timer for a platform, newest first. Any pull request can
 * store a file with any name, so only runs of this repository's main count.
 */
export async function attemptsFor(github, platform, repositoryId) {
  const name = attemptName(platform);
  const found = await github.all(`actions/artifacts?name=${name}`, 'artifacts');
  return found
    .filter(
      (artifact) =>
        artifact.name === name &&
        artifact.workflow_run?.head_branch === 'main' &&
        artifact.workflow_run.repository_id === repositoryId &&
        artifact.workflow_run.head_repository_id === repositoryId
    )
    .map((artifact) => {
      const time = Date.parse(artifact.created_at);
      stopUnless(Number.isFinite(time), 'A start has no readable time.');
      return { run: artifact.workflow_run.id, time };
    })
    .sort((a, b) => b.time - a.time);
}

/** Runs that GitHub's own account started for a platform since a moment. */
export async function timerDeliveries(github, platform, since) {
  const time = new Date(since).toISOString().replace(/\.\d+Z$/u, 'Z');
  const runs = await github.all(
    `${runsOf(HISTORY_FILES[0])}?event=workflow_dispatch&created=${encodeURIComponent(`>=${time}`)}`,
    'workflow_runs'
  );
  return runs.filter((run) => startedByTimer(run, platform));
}

const startedByTimer = (run, platform) =>
  deliversTo(run, platform) &&
  run.actor?.login === BOT &&
  run.triggering_actor?.login === BOT;

/** The newest run that the timer started for a platform, however old it is. */
async function newestTimerDelivery(github, platform) {
  for await (const run of runsBefore(
    github,
    HISTORY_FILES[0],
    'workflow_dispatch'
  ))
    if (startedByTimer(run, platform)) return run;
  return null;
}

/** Records are kept for 90 days. Younger timer runs without one had no start. */
const RECORD_MS = 89 * 24 * 60 * 60_000;
const MAX_OLD_RUNS = 100;

/** The run numbers of a platform that a person has tagged. */
async function personReads(github, platform) {
  const prefix = `rn-store-read-${platform}-`;
  const refs = await github.get(`git/matching-refs/tags/${prefix}`);
  stopUnless(Array.isArray(refs), 'The tags cannot be read.');
  return new Set(
    refs.map(({ ref }) =>
      Number(/-(\d+)-(?:uploaded|absent)$/u.exec(ref)?.[1] ?? 0)
    )
  );
}

/**
 * The newest start whose record has expired, read from the steps of the timer
 * runs. Those stay in the history. Run numbers only grow, so runs up to the
 * newest delivery need no look. Neither do runs behind one that a person tagged;
 * a tag with a number that is not in this list settles nothing.
 */
async function expiredAttempt(github, platform, now, delivery) {
  const reads = await personReads(github, platform);
  let read = 0;
  for await (const run of runsBefore(github, TIMER_FILE, 'schedule')) {
    const time = Date.parse(run.created_at);
    stopUnless(Number.isFinite(time), `Run ${run.id} has no readable time.`);
    if (run.id <= delivery) return null;
    if (run.head_branch !== 'main' || now - time < RECORD_MS) continue;
    // The timer was off.
    if (run.conclusion === 'skipped') continue;
    if (reads.has(run.id)) return null;
    stopUnless(
      ++read <= MAX_OLD_RUNS,
      `The last start for ${platform} is too old to be found. A person must look at run ${run.id} first.`
    );
    const jobs = await github.all(
      `actions/runs/${run.id}/jobs?filter=all`,
      'jobs'
    );
    const started = jobs.some(
      (job) =>
        job.name === timerJob(platform) &&
        job.steps?.some(
          (step) => step.name === RECORD_STEP && step.conclusion !== 'skipped'
        )
    );
    if (started) return { run: run.id, time };
  }
  return null;
}

/**
 * Stops when this period already has a start, and when the last start did not
 * end in an upload and nobody has looked at it. A start that never became a run
 * is named by its timer run.
 */
export async function requireSettledAttempts(
  github,
  platform,
  { now, repositoryId }
) {
  const delivery = await newestTimerDelivery(github, platform);
  if (delivery) {
    if (Date.parse(delivery.created_at) >= periodOf(now).start)
      throw new Stop(`This period already has a start for ${platform}.`, {
        quiet: true,
      });
    await requireSettled(github, platform, delivery, delivery.id);
  }
  const [recorded] = await attemptsFor(github, platform, repositoryId);
  const last =
    recorded ??
    (await expiredAttempt(github, platform, now, delivery?.id ?? 0));
  if (!last) return;
  if (last.time >= periodOf(now).start)
    throw new Stop(`This period already has a start for ${platform}.`, {
      quiet: true,
    });
  const runs = await timerDeliveries(github, platform, last.time);
  stopUnless(runs.length < 2, `Timer run ${last.run} led to several runs.`);
  const [run] = runs;
  await requireSettled(github, platform, run, run?.id ?? last.run);
}

/** A start is settled by its upload or by a person who has read the store. */
async function requireSettled(github, platform, run, id) {
  if (run && (await uploadOf(github, run, platform)).state === 'uploaded')
    return;
  stopUnless(
    await personRead(github, id, platform),
    `The last start for ${platform}, run ${id}, did not end in an upload. A person must look at it first.`
  );
}
