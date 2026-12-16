import type { EnvironmentStore } from './store';
import {
  CoordinatorError,
  type Deployment,
  type SatelliteWriteIntent,
} from './types';

export function markerKey(store: EnvironmentStore, base: string) {
  let key = base;
  for (;;) {
    const existing = store.findByIdempotencyKey(key);
    if (
      !existing ||
      ['queued', 'publishing', 'succeeded'].includes(existing.status)
    )
      return key;
    key = `${base}:after:${existing.id}`;
  }
}

export function makeRoomForLane(
  store: EnvironmentStore,
  max: number,
  preserveUnknownSince: number
) {
  const lanes = store.listLanes();
  if (lanes.length < max) return;
  for (const lane of lanes.reverse()) {
    if (lane.lockDeploymentId || lane.held) continue;
    if (store.queued(lane.lane).length > 0) continue;
    if (store.hasUnknownSince(lane.lane, preserveUnknownSince)) continue;
    store.deleteLane(lane.lane);
    return;
  }
  throw new CoordinatorError('CAPACITY', 'No idle lane can be released');
}

export function reserveSatelliteWrite(
  deployment: Deployment,
  intent: SatelliteWriteIntent
) {
  const writes = deployment.satelliteWrites ?? [];
  if (
    writes.length >= 37 ||
    writes.some(
      (write) =>
        (intent.operation !== 'assets' &&
          write.operation === intent.operation) ||
        write.requestId === intent.requestId ||
        write.baselineVersion !== intent.baselineVersion
    )
  )
    throw new CoordinatorError(
      'CONFLICT',
      'Satellite write already reserved or baseline changed'
    );
  deployment.satelliteWrites = [...writes, intent];
}

export function assertLatestDeployRun(
  store: EnvironmentStore,
  deployment: Deployment,
  qualifiedQueue: boolean
) {
  if (
    deployment.kind !== 'deploy' ||
    qualifiedQueue ||
    deployment.runId === null
  )
    return;
  const newest = store.maxDeployRunId(deployment.lane);
  if (newest !== null && newest > deployment.runId)
    throw new CoordinatorError('STALE_GRANT', 'NEWER_RUN_EXISTS');
}

export function verifyCheckGuards(
  store: EnvironmentStore,
  deployment: Deployment,
  {
    qualifiedQueue,
    satelliteProduction,
    intent,
    requireLatest,
  }: {
    qualifiedQueue: boolean;
    satelliteProduction: boolean;
    intent?: SatelliteWriteIntent;
    requireLatest?: boolean;
  }
): string | null {
  if (requireLatest) assertLatestDeployRun(store, deployment, qualifiedQueue);
  if (!intent) return null;
  if (!satelliteProduction)
    throw new CoordinatorError(
      'INVALID_STATE',
      'Unexpected satellite write intent'
    );
  reserveSatelliteWrite(deployment, intent);
  store.writeDeployment(deployment);
  return intent.requestId;
}
