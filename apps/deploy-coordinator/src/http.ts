import { verifySatelliteReadback } from './satellite-readback';
import {
  type MainReachabilityResult,
  resetReachabilityCacheForTests,
  verifyCommitDescendsFrom,
  verifyProductionMainReachability,
} from './github-reachability';
import { utcDay } from './core';
import type { CallContext, Operation } from './environment-service';
import {
  authorizeForEnvironment,
  type GithubClaims,
  type KeySource,
  verifyGithubToken,
} from './oidc';
import {
  type EnvironmentName,
  findProject,
  isEnvironment,
  isSatelliteProduction,
  objectName,
  PROJECTS,
  type ProjectEntry,
} from './projects';
import { handleCi, resetCiExhaustedForTests } from './ci-http';
import type { CiOperation } from './ci-registry';
import {
  handleMainFollow,
  resetMainFollowExhaustedForTests,
} from './main-follow-http';
import { findMainFollowTarget } from './main-follow-targets';
import type { MainFollowOperation } from './main-follow-types';
import {
  error,
  json,
  NOT_FOUND,
  operator as operatorActor,
  STATUS,
} from './http-shared';
import type { CasProof, Deployment, Result } from './types';
import * as v from './validate';

export type RouterEnv = {
  enabled: boolean;
  // Main-branch CI registration; off unless DEPLOY_COORDINATOR_CI_ENABLED.
  ciEnabled: boolean;
  // Main-follow continuous rollout; off unless DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED.
  mainFollowEnabled?: boolean;
  audience: string;
  repositoryId: string;
  upskiiEnabled?: boolean;
  satelliteReadback?: {
    account?: string;
    token?: string;
    shortenerToken?: string;
  };
  operatorToken: string | undefined;
  keys: KeySource;
  now: () => number;
  call: (
    name: string,
    context: CallContext,
    operation: Operation
  ) => Promise<Result<unknown>>;
  ciCall: (operation: CiOperation) => Promise<Result<unknown>>;
  mainFollowCall?: (operation: MainFollowOperation) => Promise<Result<unknown>>;
  mainFollowSchedule?: (at: number | null) => Promise<void>;
  verifyMainReachability?: (args: {
    claims: GithubClaims;
  }) => Promise<MainReachabilityResult>;
  verifyCasAncestry?: (args: {
    baseSha: string;
    headSha: string;
  }) => Promise<MainReachabilityResult>;
};

// Environments whose daily budget ran out, remembered per isolate until UTC
// midnight so further calls are answered without reaching the object.
const exhausted = new Map<string, string>();

type Target = {
  project: ProjectEntry;
  environment: EnvironmentName;
  name: string;
};

const CI_ACTIONS = new Set([
  'claim',
  'heartbeat',
  'check',
  'complete',
  'skip',
  'attach',
]);
const OPERATOR_ACTIONS = new Set(['cancel', 'resolve', 'promote', 'rollback']);

export async function handle(request: Request, env: RouterEnv) {
  const url = new URL(request.url);
  const rawPath = /^https?:\/\/[^/?#\\]+(\/[^?#]*)?(?=[?#]|$)/iu.exec(
    request.url
  )?.[1];
  if (rawPath !== url.pathname) return NOT_FOUND();
  const method = request.method;
  if (url.pathname === '/health')
    return method === 'GET' ? json({ ok: true }) : NOT_FOUND();
  const parts = url.pathname.slice(1).split('/');
  if (parts.includes('')) return NOT_FOUND();
  if (parts[0] === 'v1' && parts[1] === 'ci')
    return handleCi(request, env, parts.slice(2));
  if (parts[0] === 'v1' && parts[1] === 'main-follow')
    return handleMainFollow(request, env, parts.slice(2));
  if (parts[0] !== 'v1' || parts[1] !== 'projects') return NOT_FOUND();

  try {
    if (parts.length === 2 && method === 'GET') {
      const actor = await operator(request, env);
      if (actor instanceof Response) return actor;
      return json({ projects: PROJECTS });
    }
    const project = findProject(parts[2] ?? '');
    const environment = parts[4] ?? '';
    if (!project || parts[3] !== 'environments' || !isEnvironment(environment))
      return NOT_FOUND();
    const target: Target = {
      project,
      environment,
      name: objectName(project.id, environment),
    };
    const rest = parts.slice(5);

    if (rest.length === 0 && method === 'GET')
      return await operatorCall(request, env, target, () => ({
        op: 'snapshot',
      }));
    if (rest.length === 1 && rest[0] === 'status' && method === 'GET')
      return await operatorCall(request, env, target, () => ({ op: 'status' }));
    if (
      rest.length === 1 &&
      rest[0] === 'ready' &&
      method === 'GET' &&
      (!project.externalRepository || project.id === 'upskii')
    ) {
      if (environment !== 'production') return NOT_FOUND();
      const claims = await ci(request, env, target);
      if (claims instanceof Response) return claims;
      return invoke(env, target, { op: 'ready' }, false);
    }
    if (rest[0] !== 'deployments' && rest.length === 1 && method === 'POST') {
      if (rest[0] === 'stop')
        return await operatorCall(request, env, target, async (actor) => ({
          op: 'stop',
          actor,
          reason: v.reasonText((await v.readJson(request)).reason),
        }));
      if (rest[0] === 'resume')
        return await operatorCall(request, env, target, () => ({
          op: 'resume',
        }));
    }
    if (
      rest.length === 2 &&
      rest[0] === 'hold' &&
      rest[1] === 'release' &&
      method === 'POST'
    )
      return await operatorCall(request, env, target, async () => {
        const body = await v.readJson(request);
        return {
          op: 'releaseHold',
          lane: environment === 'preview' ? v.lane(body.lane) : 'default',
        };
      });
    if (rest[0] !== 'deployments') return NOT_FOUND();
    if (rest.length === 1 && method === 'POST')
      return await createDeployment(request, env, target);
    const id = rest[1];
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) return NOT_FOUND();
    if (rest.length === 2 && method === 'GET')
      return await operatorCall(request, env, target, () => ({
        op: 'get',
        id,
      }));
    const action = rest[2] ?? '';
    if (rest.length !== 3 || method !== 'POST') return NOT_FOUND();
    if (CI_ACTIONS.has(action))
      return await ciAction(request, env, target, id, action);
    if (OPERATOR_ACTIONS.has(action))
      return await operatorAction(request, env, target, id, action);
    return NOT_FOUND();
  } catch (caught) {
    if (caught instanceof v.InvalidInput)
      return error(400, 'INVALID_INPUT', caught.message);
    throw caught;
  }
}

async function invoke(
  env: RouterEnv,
  target: Target,
  operation: Operation,
  exempt: boolean,
  ciIdentity?: CallContext['ciIdentity']
) {
  const today = utcDay(env.now());
  if (!exempt && exhausted.get(target.name) === today)
    return error(429, 'BUDGET_EXHAUSTED');
  const result = await env.call(
    target.name,
    {
      project: target.project.id,
      environment: target.environment,
      ...(ciIdentity && { ciIdentity }),
    },
    operation
  );
  if (result.ok) {
    // H4 + M4: Event-driven notifications to main-follow when a managed
    // production environment completes, stops, or resumes.
    if (
      env.mainFollowEnabled &&
      env.mainFollowCall &&
      target.environment === 'production' &&
      findMainFollowTarget(target.project.id)
    ) {
      if (operation.op === 'complete') {
        const dep = result.value as Deployment;
        if (dep.status === 'succeeded' || dep.status === 'failed') {
          // LOW-3: Use authoritative <app>:production current.sha on success so
          // a late re-complete of an older deployment never regresses liveSha.
          let authoritativeSha = dep.sha;
          if (dep.status === 'succeeded') {
            const snapRes = await env
              .call(
                target.name,
                {
                  project: target.project.id,
                  environment: target.environment,
                },
                { op: 'snapshot' }
              )
              .catch(() => null);
            const defaultLane = snapRes?.ok
              ? (
                  snapRes.value as {
                    lanes?: Array<{
                      lane: string;
                      current?: { sha?: string } | null;
                    }>;
                  }
                )?.lanes?.find((l) => l.lane === 'default')
              : undefined;
            if (
              typeof defaultLane?.current?.sha === 'string' &&
              /^[0-9a-f]{40}$/u.test(defaultLane.current.sha)
            ) {
              authoritativeSha = defaultLane.current.sha;
            }
          }
          await env
            .mainFollowCall({
              op: 'notifyEnvEvent',
              app: target.project.id,
              kind: 'completed',
              sha: authoritativeSha,
              outcome: dep.status,
            })
            .catch(() => undefined);
        }
      } else if (operation.op === 'stop') {
        await env
          .mainFollowCall({
            op: 'notifyEnvEvent',
            app: target.project.id,
            kind: 'env_stopped',
          })
          .catch(() => undefined);
      } else if (operation.op === 'resume' || operation.op === 'releaseHold') {
        await env
          .mainFollowCall({
            op: 'notifyEnvEvent',
            app: target.project.id,
            kind: 'env_resumed',
          })
          .catch(() => undefined);
      }
    }
    return json(result.value);
  }
  if (result.code === 'BUDGET_EXHAUSTED') exhausted.set(target.name, today);
  return error(STATUS[result.code], result.code, result.message);
}

export function operator(request: Request, env: RouterEnv) {
  return operatorActor(request, env.operatorToken);
}

async function operatorCall(
  request: Request,
  env: RouterEnv,
  target: Target,
  build: (actor: string) => Operation | Promise<Operation>
) {
  const actor = await operator(request, env);
  if (actor instanceof Response) return actor;
  const operation = await build(actor);
  const exempt = ['snapshot', 'status', 'get', 'stop', 'resume'].includes(
    operation.op
  );
  return invoke(env, target, operation, exempt);
}

async function operatorAction(
  request: Request,
  env: RouterEnv,
  target: Target,
  id: string,
  action: string
) {
  const actor = await operator(request, env);
  if (actor instanceof Response) return actor;
  const body = await v.readJson(request);
  if (action === 'cancel')
    return invoke(env, target, { op: 'cancel', id, actor }, false);
  if (action === 'rollback')
    return invoke(env, target, { op: 'rollback', id, actor }, false);
  if (action === 'resolve') {
    const outcome = v.outcome(body.outcome);
    let proof;
    if (isSatelliteProduction(target.project.id, target.environment)) {
      const providerDeploymentId = v.providerDeploymentId(
        body.providerDeploymentId
      );
      const stored = await env.call(
        target.name,
        {
          project: target.project.id,
          environment: target.environment,
        },
        { op: 'get', id }
      );
      if (!stored.ok)
        return error(409, 'INVALID_STATE', 'Unknown deployment required');
      proof = await verifySatelliteReadback({
        ...env.satelliteReadback,
        app: target.project.id,
        deployment: stored.value as Deployment,
        providerDeploymentId,
        outcome,
      });
      if (!proof)
        return error(
          409,
          'INVALID_STATE',
          'Provider readback did not confirm the deployment'
        );
    }
    return invoke(
      env,
      target,
      {
        op: 'resolve',
        id,
        actor,
        outcome,
        proof,
        url: body.url == null ? null : v.httpsUrl(body.url),
      },
      false
    );
  }
  // promote: a succeeded staging deployment becomes a production promotion.
  if (target.environment !== 'staging')
    return error(409, 'INVALID_STATE', 'Only staging promotes to production');
  const source = await env.call(
    target.name,
    { project: target.project.id, environment: target.environment },
    { op: 'get', id }
  );
  if (!source.ok)
    return error(STATUS[source.code], source.code, source.message);
  return invoke(
    env,
    {
      project: target.project,
      environment: 'production',
      name: objectName(target.project.id, 'production'),
    },
    { op: 'promotion', source: source.value as Deployment, actor },
    false
  );
}

async function ci(request: Request, env: RouterEnv, target: Target) {
  const repository = target.project.externalRepository;
  if (!env.enabled || (repository && !env.upskiiEnabled))
    return error(503, 'COORDINATOR_OFF');
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return error(401, 'UNAUTHORIZED');
  const verified = await verifyGithubToken(header.slice(7), {
    audience: env.audience,
    repositoryId: repository?.id ?? env.repositoryId,
    allowWorkflowRun:
      target.project.mainWorkflowRun === true &&
      target.environment === 'production',
    keys: env.keys,
    nowSeconds: Math.floor(env.now() / 1000),
  });
  if (!verified.ok) return error(401, 'UNAUTHORIZED', verified.reason);
  const denied = authorizeForEnvironment(
    verified.claims,
    target.project,
    target.environment
  );
  if (denied) return error(403, 'FORBIDDEN', denied);
  return verified.claims;
}

async function enforceMainReachability(
  env: RouterEnv,
  target: Target,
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

async function enforceCasAncestry(
  env: RouterEnv,
  target: Target,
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

async function createDeployment(
  request: Request,
  env: RouterEnv,
  target: Target
) {
  const claims = await ci(request, env, target);
  if (claims instanceof Response) return claims;
  const reachabilityDenied = await enforceMainReachability(env, target, claims);
  if (reachabilityDenied) return reachabilityDenied;
  const body = await v.readJson(request);
  const preview = target.environment === 'preview';
  // Staging and production deploy the token's own commit.
  const sha = preview ? v.sha(body.sha) : v.sha(claims.sha);
  if (!preview && body.sha !== undefined && body.sha !== claims.sha)
    return error(400, 'INVALID_INPUT', 'sha must match the token');
  const lane = preview ? v.lane(body.lane) : 'default';
  const plan = v.plan(body.plan);
  const artifact = v.artifact(body.artifact);
  const cas =
    target.environment === 'production' ? v.casProof(body) : undefined;
  const casDenied = await enforceCasAncestry(env, target, sha, cas);
  if (casDenied) return casDenied;
  const runId = Number(claims.run_id);
  const idempotencyKey = `ci:${claims.run_id}:${claims.run_attempt}:${lane}`;
  return invoke(
    env,
    target,
    {
      op: 'create',
      input: {
        project: target.project.id,
        environment: target.environment,
        lane,
        kind: 'deploy',
        sha,
        ref: preview ? lane : claims.ref,
        plan,
        sourceDeploymentId: null,
        artifact,
        logsUrl: logsUrl(claims),
        actor: `github:${claims.actor}`,
        runId,
        idempotencyKey,
        bodyDigest: await v.digestOf({
          sha,
          lane,
          plan,
          artifact,
          ...(cas && { cas }),
        }),
        ...(cas && { cas }),
      },
    },
    false
  );
}

function logsUrl(claims: GithubClaims) {
  return `https://github.com/${claims.repository}/actions/runs/${claims.run_id}/attempts/${claims.run_attempt}`;
}

async function ciAction(
  request: Request,
  env: RouterEnv,
  target: Target,
  id: string,
  action: string
) {
  const claims = await ci(request, env, target);
  if (claims instanceof Response) return claims;
  const body = await v.readJson(request);
  const runId = Number(claims.run_id);
  let operation: Operation;
  if (action === 'attach') {
    if (target.project.id !== 'upskii' || target.environment !== 'production')
      return NOT_FOUND();
    operation = { op: 'attach', id, runId };
  } else if (action === 'claim') {
    const cas =
      target.environment === 'production' ? v.casProof(body) : undefined;
    const casDenied = await enforceCasAncestry(env, target, claims.sha, cas);
    if (casDenied) return casDenied;
    operation = {
      op: 'claim',
      id,
      workerId: v.workerId(body.workerId),
      runId,
      ...(target.project.id === 'upskii' && {
        proof: v.qualificationProof(body.proof),
      }),
      ...(cas && { cas }),
    };
  } else if (action === 'heartbeat' || action === 'check') {
    if (
      action === 'check' &&
      body.requireLatest !== undefined &&
      typeof body.requireLatest !== 'boolean'
    )
      throw new v.InvalidInput('Invalid requireLatest');
    if (action === 'check' && body.requireLatest === true) {
      const reachabilityDenied = await enforceMainReachability(
        env,
        target,
        claims
      );
      if (reachabilityDenied) return reachabilityDenied;
    }
    operation = {
      op: action,
      id,
      grant: v.grant(body.grant),
      runId,
      ...(action === 'check' &&
        body.satelliteWrite != null && {
          intent: v.satelliteWriteIntent(body.satelliteWrite),
        }),
      ...(action === 'check' &&
        body.requireLatest === true && { requireLatest: true }),
    };
  } else if (action === 'skip')
    operation = { op: 'skip', id, runId, reason: v.code(body.reason) };
  else {
    const outcome = v.outcome(body.outcome);
    operation = {
      op: 'complete',
      id,
      runId,
      input: {
        grant: v.grant(body.grant),
        outcome,
        url: body.url == null ? null : v.httpsUrl(body.url),
        artifact: v.artifact(body.artifact),
        ...((target.project.id === 'upskii' ||
          isSatelliteProduction(target.project.id, target.environment)) && {
          failureSafe: body.failureSafe === true,
        }),
        failureReason:
          body.failureReason == null ? null : v.code(body.failureReason),
      },
    };
  }
  return invoke(
    env,
    target,
    operation,
    false,
    target.project.externalRepository
      ? {
          id,
          sha: v.sha(claims.sha),
          idempotencyKey: `ci:${claims.run_id}:${claims.run_attempt}:default`,
        }
      : undefined
  );
}

export function resetExhaustedForTests() {
  exhausted.clear();
  resetCiExhaustedForTests();
  resetMainFollowExhaustedForTests();
  resetReachabilityCacheForTests();
}
