// The timer's own three steps for one platform:
//   decide  choose the commit and write the record of this period
//   (the workflow stores the record)
//   start   check that the record is stored, then ask GitHub once
//   follow  give the fresh go when the upload asks for it, and note the result
import { setTimeout as delay } from 'node:timers/promises';
import { appChanged, MAIN, readApproval, requireHarmless } from './check.mjs';
import {
  DELIVERY_FILE,
  HOLD_FILE,
  HOURS_LEFT_FOR_START,
  hoursLeftInDay,
  periodOf,
  requireGo,
  SHA,
  Stop,
  stopUnless,
  TARGETS,
  WAIT_STEP,
} from './facts.mjs';
import { fileName } from './github.mjs';
import { FRESH_MS, goTitle, MAX_GOES } from './go.mjs';
import {
  attemptsFor,
  lastUpload,
  requireIdle,
  requireSettledAttempts,
  timerDeliveries,
  uploadOf,
} from './history.mjs';
import {
  missingCheck,
  requireApprovalPull,
  requiredChecks,
} from './proofs.mjs';

/** So many commits of main are asked for passing checks, newest first. */
const CANDIDATES = 30;
const POLL_MS = 15_000;
const START_POLLS = 12;
/** The delivery jobs end by their own limits long before this. */
const FOLLOW_MS = 5.5 * 60 * 60_000;
const MAX_FAILED_READS = 20;
/** The clocks of two machines may differ by a little less than this. */
const ASKED_MS = 30_000;

export async function newestPassingCommit({ git, github, main = MAIN }) {
  const checks = await requiredChecks(github);
  const commits = git
    .line('log', `-${CANDIDATES}`, '--first-parent', '--format=%H', main)
    .split('\n');
  for (const commit of commits)
    if (!(await missingCheck(github, commit, checks))) return commit;
  throw new Stop(
    `None of the last ${commits.length} commits of main passed every required check.`,
    { quiet: true }
  );
}

/** Everything that must hold before a start. Returns the record to store. */
export async function decide(context) {
  const { git, github, platform, hold, control, now, repositoryId, runId } =
    context;
  requireGo(hold);
  if (hoursLeftInDay(now) < HOURS_LEFT_FOR_START)
    throw new Stop('It is too late in the day for a new upload.', {
      quiet: true,
    });
  const { approved, change } = readApproval(git, platform);
  await requireApprovalPull(github, change);
  const workflow = await github.get(
    `actions/workflows/${fileName(DELIVERY_FILE)}`
  );
  stopUnless(
    workflow?.state === 'active' && workflow.path === DELIVERY_FILE,
    'The delivery workflow is switched off.'
  );
  await requireIdle(github);
  await requireSettledAttempts(github, platform, { now, repositoryId });
  const last = await lastUpload(github, platform, { now });
  const candidate = await newestPassingCommit(context);
  requireHarmless(git, { approved, candidate, control });
  requireNewer(git, last, candidate);
  return {
    platform,
    source: candidate,
    approved,
    period: periodOf(now).name,
    run: runId,
  };
}

/** The candidate must follow the last upload and bring testers something new. */
export function requireNewer(git, last, candidate) {
  if (!last) return;
  let follows = false;
  try {
    follows = git.isAncestor(last.source, candidate);
  } catch {
    // An unknown commit is not proven to be older.
  }
  stopUnless(
    follows,
    `The commit of upload run ${last.run} is not part of the new commit.`
  );
  if (!appChanged(git, last.source, candidate))
    throw new Stop('The app has not changed since the last upload.', {
      quiet: true,
    });
}

/** Asks GitHub once and returns the delivery run it created. */
export async function start(context) {
  const { github, platform, source, hold, runId, repositoryId } = context;
  const { pause = delay } = context;
  requireGo(hold);
  stopUnless(SHA.test(source ?? ''), 'The recorded commit is invalid.');
  const [newest, older] = await attemptsFor(github, platform, repositoryId);
  stopUnless(
    newest?.run === runId &&
      !(older && older.time >= periodOf(newest.time).start),
    'This run does not hold the only record of the period.'
  );
  await requireIdle(github);
  const accepted = await github.dispatch(DELIVERY_FILE, {
    mode: TARGETS[platform].mode,
    upload: 'true',
    expected_sha: source,
    timer_run: String(runId),
  });
  stopUnless(accepted, 'GitHub did not accept the start. It is not repeated.');
  for (let poll = 0; poll < START_POLLS; poll++) {
    await pause(POLL_MS);
    const runs = await timerDeliveries(github, platform, newest.time);
    stopUnless(runs.length < 2, 'More than one delivery run started.');
    if (runs.length === 1) return runs[0].id;
  }
  throw new Stop('The delivery run did not appear. It is not started again.');
}

/** Watches the delivery run to its end and answers its request for a go. */
export async function follow(context) {
  const { github, platform, source, deliveryRun } = context;
  const { pause = delay, clock = Date.now, log = console.log } = context;
  const { job: jobName } = TARGETS[platform];
  const until = clock() + FOLLOW_MS;
  let goes = 0;
  let asked = 0;
  let failures = 0;
  while (clock() < until) {
    let run;
    let waiting;
    try {
      run = await github.get(`actions/runs/${deliveryRun}`);
      const jobs = await github.all(
        `actions/runs/${deliveryRun}/jobs?filter=latest`,
        'jobs'
      );
      waiting = jobs
        .find((job) => job.name === jobName)
        ?.steps?.some(
          (step) =>
            step.name === WAIT_STEP &&
            step.status === 'in_progress' &&
            clock() - Date.parse(step.started_at) >= ASKED_MS
        );
      failures = 0;
    } catch (error) {
      if (++failures > MAX_FAILED_READS) throw error;
      await pause(POLL_MS);
      continue;
    }
    if (run.status === 'completed') {
      const { state } = await uploadOf(github, run, platform);
      if (state === 'uploaded') return;
      throw new Stop(
        state === 'none'
          ? `Delivery run ${deliveryRun} stopped before the upload. A person must look at it first.`
          : `Delivery run ${deliveryRun} has an unclear result. A person must read the store first.`
      );
    }
    if (waiting && goes < MAX_GOES && clock() - asked >= FRESH_MS) {
      goes++;
      asked = clock();
      const title = goTitle({ platform, source, deliveryRun, number: goes });
      log(`Asking for a fresh go: ${title}`);
      // A refused start leaves the upload waiting, and it stops by itself.
      await github.dispatch(HOLD_FILE, {
        delivery_run: String(deliveryRun),
        platform,
        source,
        number: String(goes),
      });
    }
    await pause(POLL_MS);
  }
  throw new Stop(`Delivery run ${deliveryRun} did not end in time.`);
}
