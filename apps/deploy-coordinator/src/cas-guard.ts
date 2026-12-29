import type { EnvironmentStore } from './store';
import {
  type CasProof,
  type CreateInput,
  CoordinatorError,
  type DeploymentKind,
} from './types';

export function resolveClaimCas(
  stored: CasProof | undefined,
  incoming: CasProof | undefined
): CasProof | undefined {
  if (!stored) return incoming;
  if (!incoming) return stored;
  if (
    stored.observedCurrentSha !== incoming.observedCurrentSha ||
    stored.ancestryProof?.baseSha !== incoming.ancestryProof?.baseSha ||
    stored.ancestryProof?.headSha !== incoming.ancestryProof?.headSha ||
    stored.ancestryProof?.status !== incoming.ancestryProof?.status
  ) {
    throw new CoordinatorError(
      'INVALID_STATE',
      'CAS_PROOF_MISMATCH: claim CAS does not match create CAS'
    );
  }
  return stored;
}

// Enforces atomic compare-and-set on the environment's current production SHA
// inside the Durable Object transaction: refuses stale observations (when
// another deploy completed after dispatch) and non-descendant commits even when
// a newer GitHub runId attempts to deploy an older SHA.
export function assertForwardCas(
  store: EnvironmentStore,
  {
    lane,
    kind,
    sha,
    cas,
  }: {
    lane: string;
    kind: DeploymentKind;
    sha: string;
    cas?: CasProof;
  }
): void {
  if (!cas || kind !== 'deploy') return;
  const storedCurrentSha = store.current(lane)?.sha ?? null;
  if (cas.observedCurrentSha !== storedCurrentSha) {
    throw new CoordinatorError(
      'STALE_GRANT',
      `STALE_LIVE_SHA: expected ${cas.observedCurrentSha ?? 'none'}, live is ${storedCurrentSha ?? 'none'}`
    );
  }
  if (storedCurrentSha === null) {
    if (cas.ancestryProof !== undefined) {
      throw new CoordinatorError(
        'INVALID_STATE',
        'NOT_DESCENDANT: unexpected ancestryProof for initial deploy'
      );
    }
    return;
  }
  if (sha === storedCurrentSha) {
    if (
      cas.ancestryProof !== undefined &&
      (cas.ancestryProof.baseSha !== storedCurrentSha ||
        cas.ancestryProof.headSha !== sha ||
        cas.ancestryProof.status !== 'identical')
    ) {
      throw new CoordinatorError(
        'INVALID_STATE',
        'NOT_DESCENDANT: invalid identical ancestryProof'
      );
    }
    return;
  }
  const proof = cas.ancestryProof;
  if (
    !proof ||
    proof.baseSha !== storedCurrentSha ||
    proof.headSha !== sha ||
    proof.status !== 'ahead'
  ) {
    throw new CoordinatorError(
      'INVALID_STATE',
      'NOT_DESCENDANT: forward deploy requires verified ahead ancestry from current SHA'
    );
  }
}

export function requireTaggedBaseline(
  project: string,
  environment: CreateInput['environment'],
  input: CreateInput
) {
  if (
    environment === 'production' &&
    input.kind === 'deploy' &&
    input.ref.startsWith('refs/tags/release/') &&
    ['admin', 'contacts', 'track', 'learn', 'teach', 'inventory'].includes(
      project
    ) &&
    (!input.cas?.observedCurrentSha ||
      input.cas.observedCurrentSha === input.sha)
  ) {
    throw new CoordinatorError(
      'STALE_GRANT',
      'A release tag requires a distinct live source'
    );
  }
}
