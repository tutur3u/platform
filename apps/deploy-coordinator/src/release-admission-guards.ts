import {
  type MainReachabilityResult,
  verifyCommitDescendsFrom,
  verifyProductionMainReachability,
} from './github-reachability';
import { error, json } from './http-shared';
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
import { InvalidInput } from './validate';

// The release job's own short-lived token, sent only so GitHub answers the
// release's ancestry and reachability questions at an authenticated rate
// limit. The header name carries "token" so Cloudflare's request logs redact
// its value.
export const ANCESTRY_TOKEN_HEADER = 'x-github-read-token';
const ANCESTRY_TOKEN = /^[A-Za-z0-9._-]{20,4096}$/u;
// Their release jobs hold a token with deployments: write, which must not
// leave the job for a read.
const ANONYMOUS_ANCESTRY_PROJECTS = new Set(['tasks', 'mastermind']);

export function withAncestryToken<E extends AdmissionEnv>(
  request: Request,
  env: E,
  target: AdmissionTarget
): E {
  const token = request.headers.get(ANCESTRY_TOKEN_HEADER);
  if (
    token === null ||
    target.environment !== 'production' ||
    target.project.externalRepository ||
    ANONYMOUS_ANCESTRY_PROJECTS.has(target.project.id)
  )
    return env;
  if (!ANCESTRY_TOKEN.test(token))
    throw new InvalidInput(`Invalid ${ANCESTRY_TOKEN_HEADER}`);
  return { ...env, ancestryToken: token };
}

export type AdmissionTarget = {
  project: ProjectEntry;
  environment: EnvironmentName;
};

export type AdmissionEnv = {
  mainFollowEnabled?: boolean;
  now: () => number;
  // Request-scoped. Used only for this request's GitHub reads: the release
  // tag's reachability from main and the compare-and-set ancestry.
  ancestryToken?: string;
  mainFollowCall?: (operation: MainFollowOperation) => Promise<Result<unknown>>;
  verifyMainReachability?: (args: {
    claims: GithubClaims;
    token?: string;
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
  const checked = await verifier({ claims, token: env.ancestryToken });
  if (checked.ok) return null;
  if (!checked.github) return error(403, 'FORBIDDEN', checked.reason);
  return json(
    {
      error: 'FORBIDDEN',
      message: checked.reason,
      reachability: 'unconfirmed',
      retryAfterSeconds: checked.retryAfterSeconds,
    },
    403
  );
}

// GitHub reserves brackets in logins for apps, such as `github-actions[bot]`,
// and keeps the original actor when somebody repeats a run.
const startedByPerson = (claims: GithubClaims) =>
  /^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(claims.actor);

// A person may start a release on an older commit of main through its release
// tag. The start must name the live commit it replaces; `enforceCasAncestry`
// then proves the candidate descends from it, and the environment's store
// refuses the release if anything else has gone live since.
const startsForwardRelease = (
  claims: GithubClaims,
  cas: CasProof | undefined
) =>
  startedByPerson(claims) &&
  typeof cas?.observedCurrentSha === 'string' &&
  cas.observedCurrentSha !== claims.sha &&
  cas.ancestryProof?.status === 'ahead';

export async function enforceReleaseTagClaim(
  env: AdmissionEnv,
  target: AdmissionTarget,
  claims: GithubClaims,
  cas?: CasProof
): Promise<Response | null> {
  if (
    target.environment !== 'production' ||
    target.project.externalRepository ||
    claims.event_name !== 'workflow_dispatch' ||
    !claims.ref.startsWith('refs/tags/release/')
  ) {
    return null;
  }
  const mfTarget =
    findMainFollowTarget(target.project.id) ??
    MAIN_FOLLOW_TARGETS.find(
      (entry) => entry.coordinatorProject === target.project.id
    );
  if (mfTarget?.autoDispatch && startsForwardRelease(claims, cas)) return null;
  if (!env.mainFollowEnabled) {
    return error(
      403,
      'UNCLAIMED_RELEASE_TAG',
      'Main-follow is off, so release tags are refused'
    );
  }
  if (!env.mainFollowCall) {
    return error(
      403,
      'UNCLAIMED_RELEASE_TAG',
      'Main-follow release tag verification unavailable'
    );
  }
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
      verifyCommitDescendsFrom({
        baseSha,
        headSha,
        now: env.now,
        token: env.ancestryToken,
      }));
  const checked = await verifier({
    baseSha: cas.observedCurrentSha,
    headSha: candidateSha,
  });
  if (checked.ok) return null;
  if (!checked.github) return error(403, 'NOT_DESCENDANT', checked.reason);
  // GitHub gave no usable answer, so ancestry is unknown. The release is still
  // refused. The code and status match a non-descendant so a client that does
  // not know `ancestry` closes its queued record exactly as it does for one.
  const { github, reason, retryAfterSeconds } = checked;
  console.warn('Release ancestry unconfirmed', {
    project: target.project.id,
    reason,
    retryAfterSeconds,
    ...github,
  });
  return json(
    {
      error: 'NOT_DESCENDANT',
      message: reason,
      ancestry: 'unconfirmed',
      github,
      ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
    },
    403
  );
}
