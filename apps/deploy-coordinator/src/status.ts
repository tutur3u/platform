import { LIMITS } from './core';
import type { EnvironmentStore } from './store';
import type { Deployment } from './types';

export function deploymentStatus(store: EnvironmentStore) {
  const summary = (deployment: Deployment) => ({
    sha: deployment.sha,
    status: deployment.status,
    reason: deployment.failureReason,
    logsUrl: deployment.logsUrl,
  });
  return {
    stopped: store.readMeta().stopped,
    lanes: store.listLanes().map((lane) => {
      const active = lane.lockDeploymentId
        ? store.readDeployment(lane.lockDeploymentId)
        : null;
      const queued = store.queued(lane.lane);
      const failure = store.lastFailure(lane.lane);
      return {
        lane: lane.lane,
        held: lane.held,
        currentSha: store.current(lane.lane)?.sha ?? null,
        inFlight: active ? summary(active) : null,
        queuedCount: queued.length,
        queued: queued.slice(0, LIMITS.snapshotPerLane).map(summary),
        lastFailure: failure ? summary(failure) : null,
      };
    }),
  };
}
