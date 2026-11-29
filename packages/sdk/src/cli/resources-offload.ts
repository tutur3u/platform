import { evaluateTrustedRunner, fleetSnapshotNow } from '../devbox-fleet-types';
import { parseDurationSeconds } from './devbox-duration';
import {
  defaultResourceConfig,
  readResourceConfig,
  resourceLanes,
} from './resources-config';
import { resourceQueueStatus } from './resources-queue';

export async function resourcesOffloadStatus(
  home: string,
  target: string,
  json: boolean
) {
  const box = await import('./resources-box-offload.js');
  const config = await readResourceConfig(home);
  const state = await resourceQueueStatus(
    home,
    resourceLanes(config || defaultResourceConfig())
  );
  const snapshot = await (
    await box.createSessionClient()
  ).devboxes.fleet.snapshot();
  const result = {
    local: {
      saturated:
        state.occupied >= state.effectiveLanes || state.waiting.length > 0,
      occupied: state.occupied,
      effectiveLanes: state.effectiveLanes,
      waiting: state.waiting.length,
    },
    selection: box.selectOffloadRunner(snapshot, target),
    runners: snapshot.runners
      .filter((runner) => runner.status !== 'revoked')
      .map((runner) => ({
        id: runner.id,
        name: runner.name,
        ...evaluateTrustedRunner(runner, fleetSnapshotNow(snapshot)),
      })),
  };
  process.stdout.write(
    json
      ? `${JSON.stringify(result, null, 2)}\n`
      : `Local: ${result.local.saturated ? 'saturated' : 'lanes available'} (${result.local.occupied}/${result.local.effectiveLanes}, ${result.local.waiting} waiting)\n${result.runners.map((runner) => `${runner.eligible ? 'eligible' : `blockedBy=${runner.blockedBy}`} ${runner.name} (${runner.id}): ${runner.reason}`).join('\n')}\n${'runner' in result.selection ? `Offload target: ${result.selection.runner.name}` : `Offload blockedBy=${result.selection.blockedBy}: ${result.selection.reason}`}\n`
  );
}

// `--offload auto` offloads only when local lanes are saturated and falls back
// to the local queue when no eligible runner exists or the server rejected the
// run; `--offload <runner-id>` always targets that runner and fails instead of
// falling back. Once a remote run exists (or might exist) neither mode falls
// back: runBoxOffload stops it and returns a non-zero code instead.
export async function offloadRun({
  home,
  lanes,
  target,
  argv,
  timeout,
  cwd = process.cwd(),
  saturated = false,
  loadBox = () => import('./resources-box-offload.js'),
  queueStatus = resourceQueueStatus,
}: {
  home: string;
  lanes: number;
  target: string;
  argv: string[];
  timeout?: string;
  cwd?: string;
  /** Treat local capacity as exhausted (critical disk) for `auto`. */
  saturated?: boolean;
  loadBox?: () => Promise<typeof import('./resources-box-offload.js')>;
  queueStatus?: typeof resourceQueueStatus;
}) {
  const log = (text: string) =>
    process.stderr.write(`[ttr resources] ${text}\n`);
  const explicit = target !== 'auto';
  if (!explicit && !saturated) {
    const state = await queueStatus(home, lanes);
    if (state.occupied < state.effectiveLanes && !state.waiting.length)
      return undefined;
  }
  const box = await loadBox();
  let creationStarted = false;
  try {
    const plan = box.offloadCommitPlan(cwd);
    const client = await box.createSessionClient();
    const selection = box.selectOffloadRunner(
      await box.offloadRequest((signal) =>
        client.devboxes.fleet.snapshot({ signal })
      ),
      target
    );
    if (!('runner' in selection)) {
      if (explicit)
        throw new Error(
          `Offload to ${target} is blocked (blockedBy=${selection.blockedBy}): ${selection.reason}`
        );
      log(
        `local lanes saturated; offload blockedBy=${selection.blockedBy}: ${selection.reason}. Queueing locally.`
      );
      return undefined;
    }
    creationStarted = true;
    return await box.runBoxOffload({
      client,
      runnerId: selection.runner.id,
      sha: plan.sha,
      prefix: plan.prefix,
      argv,
      timeoutSeconds:
        (timeout ? parseDurationSeconds(timeout) : undefined) ||
        box.defaultOffloadTimeoutSeconds,
    });
  } catch (error) {
    if (explicit) throw error;
    if (
      creationStarted &&
      !(error instanceof box.OffloadNotCreatedError && error.rejected)
    ) {
      log(
        `${error instanceof Error ? error.message : String(error)}. The run may exist remotely, so it is not repeated locally; check \`ttr box list\` and stop it with \`ttr box stop <run-id>\`.`
      );
      return 1;
    }
    log(
      `offload unavailable: ${error instanceof Error ? error.message : String(error)} Queueing locally.`
    );
    return undefined;
  }
}
