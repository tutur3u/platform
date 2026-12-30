import {
  MAIN_FOLLOW_DRIVER_WORKFLOW,
  REPOSITORY_OWNER_ID,
} from './main-follow-types';
import {
  allowedWorkflows,
  CI_REGISTRATION_WORKFLOW,
  type EnvironmentName,
  type ProjectEntry,
  requiredRef,
} from './projects';

export const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';
export const GITHUB_JWKS_URL = `${GITHUB_ISSUER}/.well-known/jwks`;

// Pull request events never authorize a deployment, whatever the ref.
const ALLOWED_EVENTS = new Set(['push', 'workflow_dispatch', 'schedule']);
const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_LENGTH = 8_192;

export type GithubClaims = {
  repository: string;
  repository_id: string;
  ref: string;
  sha: string;
  run_id: string;
  run_attempt: string;
  event_name: string;
  job_workflow_ref: string;
  // The workflow the run started from; differs from job_workflow_ref when
  // the job runs inside a reusable workflow.
  workflow_ref: string;
  actor: string;
  environment?: string;
  repository_owner_id?: string;
};

export type OidcFailure =
  | 'MALFORMED'
  | 'UNSUPPORTED_ALG'
  | 'UNKNOWN_KEY'
  | 'BAD_SIGNATURE'
  | 'BAD_ISSUER'
  | 'BAD_AUDIENCE'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'BAD_REPOSITORY'
  | 'BAD_EVENT'
  | 'BAD_WORKFLOW'
  | 'BAD_REF';

export type OidcResult =
  | { ok: true; claims: GithubClaims }
  | { ok: false; reason: OidcFailure };

export type KeySource = (kid: string) => Promise<JsonWebKey | null>;

type FetchJson = (url: string) => Promise<unknown>;

// Per-isolate JWKS cache. An unknown key id triggers at most one refetch a
// minute, so forged tokens cannot amplify outbound requests.
export function githubKeySource(
  fetchJson: FetchJson,
  now: () => number = Date.now
): KeySource {
  let keys = new Map<string, JsonWebKey>();
  let fetchedAt = Number.NEGATIVE_INFINITY;
  const refresh = async () => {
    fetchedAt = now();
    let body: { keys?: Array<JsonWebKey & { kid?: string }> };
    try {
      body = (await fetchJson(GITHUB_JWKS_URL)) as typeof body;
    } catch (caught) {
      // Keep the cached keys; the next refetch waits for the minute to pass.
      console.warn('GitHub JWKS refresh failed', caught);
      return;
    }
    keys = new Map(
      (body?.keys ?? [])
        .filter((key) => typeof key.kid === 'string' && key.kty === 'RSA')
        .map((key) => [key.kid as string, key])
    );
  };
  return async (kid) => {
    const stale = now() - fetchedAt > 10 * 60_000;
    if ((stale || !keys.has(kid)) && now() - fetchedAt > 60_000)
      await refresh();
    return keys.get(kid) ?? null;
  };
}

function decodeSegment(segment: string): unknown {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function signatureBytes(segment: string) {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

const isString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 512;

export async function verifyGithubToken(
  token: string,
  options: {
    audience: string;
    allowWorkflowRun?: boolean;
    repositoryId: string;
    keys: KeySource;
    nowSeconds: number;
  }
): Promise<OidcResult> {
  const parts = token.length <= MAX_TOKEN_LENGTH ? token.split('.') : [];
  if (parts.length !== 3) return { ok: false, reason: 'MALFORMED' };
  const [headerPart, payloadPart, signaturePart] = parts as [
    string,
    string,
    string,
  ];
  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = decodeSegment(headerPart) as typeof header;
    payload = decodeSegment(payloadPart) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (!payload || typeof payload !== 'object')
    return { ok: false, reason: 'MALFORMED' };
  if (header?.alg !== 'RS256') return { ok: false, reason: 'UNSUPPORTED_ALG' };
  if (!isString(header.kid)) return { ok: false, reason: 'UNKNOWN_KEY' };
  const jwk = await options.keys(header.kid);
  if (!jwk) return { ok: false, reason: 'UNKNOWN_KEY' };
  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      signatureBytes(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`)
    );
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'BAD_SIGNATURE' };

  if (payload.iss !== GITHUB_ISSUER) return { ok: false, reason: 'BAD_ISSUER' };
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(options.audience))
    return { ok: false, reason: 'BAD_AUDIENCE' };
  const now = options.nowSeconds;
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_SECONDS < now)
    return { ok: false, reason: 'EXPIRED' };
  if (typeof payload.nbf === 'number' && payload.nbf - CLOCK_SKEW_SECONDS > now)
    return { ok: false, reason: 'NOT_YET_VALID' };
  if (String(payload.repository_id) !== options.repositoryId)
    return { ok: false, reason: 'BAD_REPOSITORY' };
  const claims = {
    repository: payload.repository,
    repository_id: String(payload.repository_id),
    ref: payload.ref,
    sha: payload.sha,
    run_id: String(payload.run_id ?? ''),
    run_attempt: String(payload.run_attempt ?? ''),
    event_name: payload.event_name,
    job_workflow_ref: payload.job_workflow_ref,
    workflow_ref: payload.workflow_ref,
    actor: payload.actor,
    environment: payload.environment,
    repository_owner_id:
      payload.repository_owner_id !== undefined
        ? String(payload.repository_owner_id)
        : undefined,
  };
  if (
    !isString(claims.repository) ||
    !isString(claims.ref) ||
    !isString(claims.sha) ||
    !/^[1-9]\d{0,18}$/.test(claims.run_id) ||
    !/^[1-9]\d{0,4}$/.test(claims.run_attempt) ||
    !isString(claims.job_workflow_ref) ||
    !isString(claims.workflow_ref) ||
    !isString(claims.actor) ||
    !isString(claims.event_name) ||
    (claims.environment !== undefined && !isString(claims.environment))
  )
    return { ok: false, reason: 'MALFORMED' };
  if (
    !ALLOWED_EVENTS.has(claims.event_name) &&
    !(options.allowWorkflowRun && claims.event_name === 'workflow_run')
  )
    return { ok: false, reason: 'BAD_EVENT' };
  return { ok: true, claims: claims as GithubClaims };
}

export const RELEASE_TAG_REF =
  /^refs\/tags\/release\/([a-z0-9][a-z0-9-]{0,63})\/([a-f0-9]{12})$/u;

export function parseReleaseTagRef(
  ref: string
): { scope: string; sha12: string; tagName: string } | null {
  const match = RELEASE_TAG_REF.exec(ref);
  if (!match) return null;
  const [, scope, sha12] = match;
  if (!scope || !sha12) return null;
  return { scope, sha12, tagName: `release/${scope}/${sha12}` };
}

// Binds a verified token to one catalog project environment: the reporting
// job must run the project's allowlisted workflow file at the environment's
// protected ref.
export function authorizeForEnvironment(
  claims: GithubClaims,
  project: ProjectEntry,
  environment: EnvironmentName
): OidcFailure | null {
  const repository = project.externalRepository;
  if (
    repository &&
    (claims.repository !== repository.name ||
      claims.repository_id !== repository.id)
  )
    return 'BAD_REPOSITORY';
  if (
    repository &&
    claims.event_name !== 'push' &&
    claims.event_name !== 'workflow_dispatch'
  )
    return 'BAD_EVENT';
  const ref = repository ? 'refs/heads/main' : requiredRef(environment);
  const rules = allowedWorkflows(project, environment);
  const releaseTag = parseReleaseTagRef(claims.ref);
  const matchingReleaseTag =
    releaseTag !== null &&
    releaseTag.scope === project.id &&
    claims.sha.toLowerCase().startsWith(releaseTag.sha12);
  // Database writes cannot use a release tag or replay an earlier approval.
  if (project.id === 'database') {
    if (claims.ref !== 'refs/heads/main') return 'BAD_REF';
    if (claims.run_attempt !== '1') return 'BAD_EVENT';
    if (!/^[0-9a-f]{40}$/.test(claims.sha)) return 'MALFORMED';
  }
  const mainDispatch =
    !repository &&
    environment === 'production' &&
    (claims.ref === 'refs/heads/main' || matchingReleaseTag) &&
    claims.event_name === 'workflow_dispatch';
  if (project.mainDispatchOnly && !mainDispatch) return 'BAD_REF';
  if (project.mainDispatchOnly && claims.repository !== 'tutur3u/platform')
    return 'BAD_REPOSITORY';
  const mainRun =
    project.mainWorkflowRun &&
    !repository &&
    environment === 'production' &&
    claims.ref === 'refs/heads/main' &&
    claims.event_name === 'workflow_run';
  if (claims.event_name === 'workflow_run' && !mainRun) return 'BAD_EVENT';
  if (project.mainWorkflowRun) {
    if (claims.repository !== 'tutur3u/platform') return 'BAD_REPOSITORY';
    if (!mainRun && !mainDispatch) return 'BAD_REF';
  }
  const mainRules =
    mainDispatch || mainRun
      ? rules.filter(
          (rule) =>
            typeof rule !== 'string' &&
            (mainRun || rule.allowMainDispatch) &&
            rule.deploymentEnvironment
        )
      : [];
  if (claims.ref !== ref && mainRules.length === 0) return 'BAD_REF';
  const matchedRules = claims.ref === ref ? rules : mainRules;
  const at = (file: string) =>
    `${claims.repository}/.github/workflows/${file}@${claims.ref}`;
  const allowed = matchedRules.some((rule) =>
    typeof rule === 'string'
      ? claims.job_workflow_ref === at(rule) &&
        (!repository || claims.workflow_ref === at(rule))
      : claims.job_workflow_ref === at(rule.reusable) &&
        claims.workflow_ref === at(rule.caller) &&
        (!rule.deploymentEnvironment ||
          ((mainRun || claims.event_name === 'workflow_dispatch') &&
            claims.environment === rule.deploymentEnvironment))
  );
  if (!allowed) return 'BAD_WORKFLOW';
  return null;
}

// Binds a verified token to main-branch CI registration: only a push to main
// running the allowlisted registration workflow at that ref may register.
export function authorizeForCiRegistration(
  claims: GithubClaims
): OidcFailure | null {
  const ref = 'refs/heads/main';
  if (claims.ref !== ref) return 'BAD_REF';
  if (claims.event_name !== 'push') return 'BAD_EVENT';
  const expected = `${claims.repository}/.github/workflows/${CI_REGISTRATION_WORKFLOW}@${ref}`;
  if (claims.job_workflow_ref !== expected || claims.workflow_ref !== expected)
    return 'BAD_WORKFLOW';
  return null;
}

// LOW 1 + H3: Strict OIDC binding for main-follow PULL driver & release-tagger.
export function authorizeForMainFollow(
  claims: GithubClaims,
  requireTaggerEnv: boolean
): OidcFailure | null {
  if (
    claims.repository !== 'tutur3u/platform' ||
    claims.repository_owner_id !== REPOSITORY_OWNER_ID
  )
    return 'BAD_REPOSITORY';
  const ref = 'refs/heads/main';
  if (claims.ref !== ref) return 'BAD_REF';
  if (
    claims.event_name !== 'workflow_run' &&
    claims.event_name !== 'workflow_dispatch' &&
    claims.event_name !== 'schedule'
  )
    return 'BAD_EVENT';
  const expected = `tutur3u/platform/.github/workflows/${MAIN_FOLLOW_DRIVER_WORKFLOW}@${ref}`;
  if (claims.job_workflow_ref !== expected || claims.workflow_ref !== expected)
    return 'BAD_WORKFLOW';
  if (requireTaggerEnv && claims.environment !== 'release-tagger')
    return 'BAD_WORKFLOW';
  return null;
}
