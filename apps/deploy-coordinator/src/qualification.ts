import type { EnvironmentStore } from './store';
import {
  CoordinatorError,
  type CreateInput,
  type Deployment,
  type QualificationProof,
} from './types';

export const QUALIFIED_QUEUE_LIMIT = 20;

export function assertQualifiedCapacity(
  input: CreateInput,
  store: EnvironmentStore
) {
  if (store.readMeta().stopped) throw new CoordinatorError('STOPPED');
  if (!input.artifact?.digest)
    throw new CoordinatorError(
      'INVALID_STATE',
      'Qualified builds require a sealed artifact digest'
    );
  const queue = store
    .queued(input.lane)
    .filter((item) => item.kind === 'deploy');
  if (queue.length >= QUALIFIED_QUEUE_LIMIT)
    throw new CoordinatorError(
      'CAPACITY',
      'Qualified deployment queue is full'
    );
}

// The protected CI workflow derives these relations from full Git history.
// Compare against the current lane state inside the same grant transaction.
export function checkQualification(
  candidate: Deployment,
  queue: Deployment[],
  current: Deployment | null,
  proof: QualificationProof
) {
  if (current && current.sha !== proof.liveSha)
    throw new CoordinatorError(
      'CONFLICT',
      'Recorded live SHA changed; refresh ancestry'
    );

  if (proof.coveredByLive) return { coveredByLive: true } as const;

  const included = new Set([candidate.sha, ...proof.ancestors]);
  if (!included.has(proof.liveSha))
    throw new CoordinatorError(
      'CONFLICT',
      'Candidate does not descend from live production'
    );

  const eligible = queue.filter((item) => item.kind === 'deploy');
  return {
    coveredByLive: false,
    blockedBy: eligible.find((item) => !included.has(item.sha)),
    coveredDeploymentIds: eligible
      .filter((item) => included.has(item.sha))
      .map((item) => item.id),
  } as const;
}
