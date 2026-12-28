// Overlapping steps, when CHECK_CHANGED_CONCURRENCY asks for them. Every step
// still runs, and a failure neither cancels nor hides another step.

const os = require('node:os');
const { inResourceLane } = require('../trusted-ttr.js');
const { collectedSpawner } = require('./collected-spawn.js');
const { conflicts, footprintOf } = require('./step-footprints.js');

const CONCURRENCY_ENV = 'CHECK_CHANGED_CONCURRENCY';
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

function defaultScanConcurrency() {
  return Math.max(1, Math.min(4, os.availableParallelism()));
}

/** How many source scans may overlap; 1 runs every step on its own. */
function checkConcurrency(options, env, log) {
  const value = (env[CONCURRENCY_ENV] ?? '').trim();
  if (!value || options.hook || options.commitHook) return 1;
  if (!/^(?:[1-9]|1[0-6])$/.test(value))
    throw new Error(
      `${CONCURRENCY_ENV} must be a whole number from 1 to 16, not ${JSON.stringify(value)}.`
    );
  const limit = Number(value);
  if (limit === 1) return 1;
  let reason;
  if (options.failFast) reason = '--fail-fast stops at the first failure';
  else if (options.checker === 'tsrs')
    reason = 'the tsrs comparison follows the type-check';
  else if (options.ttr && !inResourceLane(env))
    reason = 'the broker has not admitted this run';
  if (!reason) {
    log(
      `  up to ${limit} scans run beside one node --test batch and one workspace check`
    );
    return limit;
  }
  log(`  ${CONCURRENCY_ENV} is not used: ${reason}.`);
  return 1;
}

/**
 * Runs `items` with at most `limits[lane]` in each lane (1 unless given). A
 * step waits for every earlier step it conflicts with, so conflicting steps
 * keep their order. An internal error starts nothing more, and is thrown after
 * the running steps have finished.
 */
async function runOverlapping(items, { limits, footprint, execute }) {
  const waiting = items.map((item) => ({ item, print: footprint(item) }));
  const active = new Map();
  let failure;
  const startReady = () => {
    const ahead = [...active.keys()];
    for (const entry of [...waiting]) {
      const busy = [...active.keys()].filter(
        ({ print }) => print.lane === entry.print.lane
      ).length;
      const ready =
        busy < (limits[entry.print.lane] ?? 1) &&
        !ahead.some(({ print }) => conflicts(print, entry.print));
      ahead.push(entry);
      if (!ready) continue;
      waiting.splice(waiting.indexOf(entry), 1);
      active.set(
        entry,
        (async () => execute(entry.item))()
          .catch((error) => {
            failure ??= { error };
          })
          .finally(() => active.delete(entry))
      );
    }
  };
  for (;;) {
    if (!failure) startReady();
    if (!active.size) break;
    await Promise.race(active.values());
  }
  if (failure) throw failure.error;
}

/**
 * Runs `steps` with `execute(step, spawn)` and passes each result to `report`
 * in planned order, as soon as everything before it has finished. A stop signal
 * goes to every running command, and ends this process once they have ended.
 */
async function runStepsTogether(steps, { root, limit, execute, report }) {
  const spawner = collectedSpawner();
  const finished = new Map();
  let next = 0;
  const handlers = STOP_SIGNALS.map((signal) => [
    signal,
    () => spawner.stop(signal),
  ]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    await runOverlapping(steps, {
      limits: { scan: limit },
      footprint: (step) => footprintOf(step, root),
      execute: async (step) => {
        const started = Date.now();
        const result = await execute(step, spawner.run);
        // A command that a stop signal ended has no result of its own.
        if (spawner.stoppedBy()) return;
        finished.set(step, { result, milliseconds: Date.now() - started });
        while (finished.has(steps[next])) {
          const done = finished.get(steps[next]);
          report(steps[next++], done.result, done.milliseconds);
        }
      },
    });
  } finally {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    if (spawner.stoppedBy()) process.kill(process.pid, spawner.stoppedBy());
  }
  if (spawner.stoppedBy())
    throw new Error(`check:changed was stopped by ${spawner.stoppedBy()}`);
}

module.exports = {
  CONCURRENCY_ENV,
  checkConcurrency,
  defaultScanConcurrency,
  runOverlapping,
  runStepsTogether,
};
