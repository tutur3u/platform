// What the delivery workflow checks when the timer started it: once before any
// code of the new commit runs, and again right before the upload.
import { MAIN, readApproval, refreshMain, requireHarmless } from './check.mjs';
import {
  BOT,
  INTERNAL_GROUP,
  requireGo,
  SHA,
  stopUnless,
  TARGETS,
} from './facts.mjs';
import { waitForGo } from './go.mjs';
import { lastUpload, requireIdle, timerDeliveries } from './history.mjs';
import {
  missingCheck,
  requireApprovalPull,
  requiredChecks,
  requireTimerRun,
} from './proofs.mjs';
import { requireNewer } from './timer.mjs';

export async function guard(context, { upload = false } = {}) {
  const { env, git, github, now, repositoryId } = context;
  const platform = Object.keys(TARGETS).find(
    (name) => TARGETS[name].mode === env.MOBILE_MODE
  );
  const source = env.SOURCE_SHA;
  const runId = Number(env.GITHUB_RUN_ID);
  for (const [holds, fact] of [
    [platform, 'one of the two internal targets'],
    [env.GITHUB_ACTOR === BOT, 'a start by the timer'],
    [env.GITHUB_TRIGGERING_ACTOR === BOT, 'a start by the timer'],
    [env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'a start by the timer'],
    [env.GITHUB_REF === 'refs/heads/main', 'a run on main'],
    [env.GITHUB_RUN_ATTEMPT === '1', 'a first attempt'],
    [env.MOBILE_RN_UPLOAD === 'true', 'an upload'],
    [env.INTERNAL_GROUP === INTERNAL_GROUP, `the group ${INTERNAL_GROUP}`],
    [SHA.test(source ?? ''), 'a full commit'],
    [Number.isSafeInteger(runId) && runId > 0, 'a run number'],
  ])
    stopUnless(holds, `This run is not ${fact}.`);
  requireGo(env.HOLD);

  const { approved, change } = readApproval(git, platform);
  await requireApprovalPull(github, change);
  stopUnless(git.isAncestor(source, MAIN), 'The commit is not on main.');
  const recorded = await requireTimerRun(github, {
    timerRun: env.TIMER_RUN,
    platform,
    source,
    now,
    repositoryId,
  });
  const started = await timerDeliveries(github, platform, recorded);
  stopUnless(
    started.length === 1 && started[0].id === runId,
    'This is not the only run that the timer started.'
  );
  await requireIdle(github, runId);
  const missing = await missingCheck(
    github,
    source,
    await requiredChecks(github)
  );
  stopUnless(!missing, `The required check ${missing} has not passed.`);
  requireHarmless(git, {
    approved,
    candidate: source,
    control: env.GITHUB_SHA,
  });
  requireNewer(
    git,
    await lastUpload(github, platform, { now, ownRun: runId }),
    source
  );
  if (upload) {
    await waitForGo(github, { platform, source, deliveryRun: runId }, context);
    // The approval can change while the go is on its way.
    refreshMain(git);
    const latest = readApproval(git, platform);
    stopUnless(
      latest.approved === approved && latest.change === change,
      'The approval changed during this run.'
    );
  }
  return { platform, source, approved };
}
