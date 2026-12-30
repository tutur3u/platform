// The fresh go right before an upload. GitHub does not say when a running job
// sees a changed variable, so a new small run reads it. The timer starts that
// run; the upload job only looks for its answer.
import { setTimeout as delay } from 'node:timers/promises';
import { BOT, HOLD_FILE, Stop, stopUnless } from './facts.mjs';
import { fileName } from './github.mjs';

/** An upload starts within this time of its go, or needs a new one. */
export const FRESH_MS = 5 * 60_000;
export const MAX_GOES = 3;
const POLL_MS = 10_000;
/** Time that must remain for the step after this one to start. */
const MARGIN_MS = 60_000;

/** The run title binds a go to one delivery run, target and commit. */
export function goTitle({ platform, source, deliveryRun, number }) {
  return `Upload go ${number} for ${platform} ${source} in run ${deliveryRun}`;
}

/**
 * Waits for the answer. Only the runs asked for by this upload count. The timer
 * sees the waiting step, not this script, so `asked` is when the step began.
 */
export async function waitForGo(github, target, options) {
  const { asked, pause = delay, clock = Date.now } = options;
  stopUnless(
    Number.isSafeInteger(asked) &&
      asked <= clock() &&
      clock() - asked < FRESH_MS,
    'It is unknown when this upload asked for its go.'
  );
  // GitHub gives whole seconds.
  const requested = Math.floor(asked / 1000) * 1000;
  const until = requested + MAX_GOES * FRESH_MS;
  const titles = Array.from({ length: MAX_GOES }, (_, index) =>
    goTitle({ ...target, number: index + 1 })
  );
  const since = new Date(requested - 60 * 60_000).toISOString();
  while (clock() < until) {
    const runs = (
      await github.all(
        `actions/workflows/${fileName(HOLD_FILE)}/runs?created=${encodeURIComponent(`>=${since}`)}`,
        'workflow_runs'
      )
    ).filter((run) =>
      String(run.display_title).endsWith(` in run ${target.deliveryRun}`)
    );
    const used = new Set();
    for (const run of runs) {
      stopUnless(
        titles.includes(run.display_title) &&
          !used.has(run.display_title) &&
          run.path === HOLD_FILE &&
          run.event === 'workflow_dispatch' &&
          run.head_branch === 'main' &&
          run.run_attempt === 1 &&
          run.actor?.login === BOT &&
          run.triggering_actor?.login === BOT &&
          Date.parse(run.created_at) >= requested,
        `Run ${run.id} is not the go this upload asked for.`
      );
      used.add(run.display_title);
      if (run.status === 'completed')
        stopUnless(
          run.conclusion === 'success',
          `Go run ${run.id} did not give a go.`
        );
    }
    const fresh = runs.some(
      (run) =>
        run.status === 'completed' &&
        clock() - Date.parse(run.created_at) <= FRESH_MS - MARGIN_MS
    );
    if (fresh) return;
    await pause(POLL_MS);
  }
  throw new Stop('No fresh go came in time.');
}
