import {
  type MainReachabilityResult,
  verifyCommitDescendsFrom,
  verifyProductionMainReachability,
} from './github-reachability';
import { error } from './http-shared';
import {
  findMainFollowTarget,
  MAIN_FOLLOW_TARGETS,
} from './main-follow-targets';
import type {
  MainFollowOperation,
  ReleaseTagClaimVerification,
} from './main-follow-types';
import type { GithubClaims } from './oidc';
import type { EnvironmentName, ProjectEntry } from './projects';
import type { CasProof, Result } from './types';

export type AdmissionTarget = {
  project: ProjectEntry;
  environment: EnvironmentName;
};

export type AdmissionEnv = {
  mainFollowEnabled?: boolean;
  now: () => number;
  mainFollowCall?: (operation: MainFollowOperation) => Promise<Result<unknown>>;
  verifyMainReachability?: (args: {
    claims: GithubClaims;
  }) => Promise<MainReachabilityResult>;
  verifyCasAncestry?: (args: {
    baseSha: string;
    headSha: string;
  }) => Promise<MainReachabilityResult>;
};

export async function enforceMainReachability(
  env: AdmissionEnv,
  target: AdmissionTarget,
  claims: GithubClaims
): Promise<Response | null> {
  if (
    target.environment !== 'production' ||
    target.project.externalRepository ||
    claims.event_name !== 'workflow_dispatch' ||
    !claims.ref.startsWith('refs/tags/release/')
  ) {
    return null;
  }
  const verifier =
    env.verifyMainReachability ?? verifyProductionMainReachability;
  const checked = await verifier({ claims });
  return checked.ok ? null : error(403, 'FORBIDDEN', checked.reason);
}

export async function enforceReleaseTagClaim(
  env: AdmissionEnv,
  target: AdmissionTarget,
  claims: GithubClaims
): Promise<Response | null> {
  if (
    target.environment !== 'production' ||
    target.project.externalRepository ||
    claims.event_name !== 'workflow_dispatch' ||
    !claims.ref.startsWith('refs/tags/release/')
  ) {
    return null;
  }
  if (!env.mainFollowEnabled || !env.mainFollowCall) {
    return error(
      403,
      'UNCLAIMED_RELEASE_TAG',
      'Main-follow release tag verification unavailable'
    );
  }
  const mfTarget =
    findMainFollowTarget(target.project.id) ??
    MAIN_FOLLOW_TARGETS.find(
      (entry) => entry.coordinatorProject === target.project.id
    );
  if (!mfTarget) {
    return error(
      403,
      'UNCLAIMED_RELEASE_TAG',
      'Project is not enrolled in main-follow release tags'
    );
  }
  const runId = Number(claims.run_id);
  try {
    const result = await env.mainFollowCall({
      op: 'verifyReleaseTagClaim',
      app: mfTarget.app,
      sha: claims.sha,
      runId: Number.isSafeInteger(runId) ? runId : null,
    });
    const verified = result.ok
      ? (result.value as ReleaseTagClaimVerification | undefined)
      : undefined;
    if (!verified?.ok) {
      return error(
        403,
        'UNCLAIMED_RELEASE_TAG',
        'Release tag has no active main-follow claim'
      );
    }
    return null;
  } catch {
    return error(
      403,
      'UNCLAIMED_RELEASE_TAG',
      'Main-follow release tag verification failed'
    );
  }
}

export async function enforceCasAncestry(
  env: AdmissionEnv,
  target: AdmissionTarget,
  candidateSha: string,
  cas: CasProof | undefined
): Promise<Response | null> {
  if (!cas || target.environment !== 'production') {
    return null;
  }
  if (target.project.externalRepository) {
    return error(
      400,
      'INVALID_INPUT',
      'CAS is not supported for external repositories'
    );
  }
  if (
    cas.observedCurrentSha === null ||
    cas.observedCurrentSha === candidateSha
  ) {
    return null;
  }
  const proof = cas.ancestryProof;
  if (
    !proof ||
    proof.baseSha !== cas.observedCurrentSha ||
    proof.headSha !== candidateSha ||
    proof.status !== 'ahead'
  ) {
    return error(
      403,
      'NOT_DESCENDANT',
      'Forward CAS deploy requires a verified ahead ancestryProof'
    );
  }
  const verifier =
    env.verifyCasAncestry ??
    (({ baseSha, headSha }) =>
      verifyCommitDescendsFrom({ baseSha, headSha, now: env.now }));
  const checked = await verifier({
    baseSha: cas.observedCurrentSha,
    headSha: candidateSha,
  });
  return checked.ok ? null : error(403, 'NOT_DESCENDANT', checked.reason);
}
