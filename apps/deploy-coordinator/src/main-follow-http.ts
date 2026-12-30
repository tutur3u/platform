import { utcDay } from './core';
import type { RouterEnv } from './http';
import {
  error,
  json,
  matchesOperatorToken,
  NOT_FOUND,
  operator,
  STATUS,
} from './http-shared';
import { computeNextAlarmAt } from './main-follow-core';
import {
  autoDispatchTargets,
  findMainFollowTarget,
  MAIN_FOLLOW_TARGETS,
} from './main-follow-targets';
import {
  type AncestryRelation,
  type ClaimedDispatch,
  type EnqueueItem,
  MAIN_FOLLOW_LIMITS,
  MAIN_FOLLOW_OIDC_AUDIENCE,
  type MainFollowOperation,
  type MainFollowStatus,
} from './main-follow-types';
import { authorizeForMainFollow, verifyGithubToken } from './oidc';
import { objectName } from './projects';
import type { EnvironmentSnapshot } from './types';
import * as v from './validate';

// PULL-model routes under /v1/main-follow (Worker holds ZERO GitHub keys):
//   GET  /v1/main-follow/state             OIDC (main-follow-driver.yaml) or Operator [0 budget]
//   GET  /v1/main-follow/live/:app         OIDC (main-follow-driver.yaml) or Operator [0 budget]
//   POST /v1/main-follow/enqueue           OIDC (main-follow-driver.yaml) or Operator [0 on no-op]
//   POST /v1/main-follow/report            OIDC (main-follow-driver.yaml) ONLY
//   POST /v1/main-follow/claim             OIDC (environment: release-tagger) ONLY (N10)
//   POST /v1/main-follow/verify-stop       OIDC (environment: release-tagger) ONLY (N10)
//   POST /v1/main-follow/confirm           OIDC (environment: release-tagger) ONLY (N10)
//   POST /v1/main-follow/fail              OIDC (environment: release-tagger) ONLY (N10)
//   GET  /v1/main-follow/status            Operator [0 budget]
//   POST /v1/main-follow/stop | /resume    Operator (stop supports cascadeApps: true)
//   POST /v1/main-follow/apps/:app/hold | /release  Operator

const ANCESTRY = new Set<AncestryRelation>([
  'ahead',
  'identical',
  'behind',
  'diverged',
  'none',
  'unknown',
]);

function parseBasisSha(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/u.test(value))
    throw new v.InvalidInput(`Invalid or missing ${field}`);
  return value;
}

let exhaustedDay: string | null = null;

export function resetMainFollowExhaustedForTests() {
  exhaustedDay = null;
}

// GH-8471: Security Desk ACK id required on every diverged-latch resolution.
// Same form as the GH-1724 resolution ACK id; it moves to one shared module
// once GH-1724 lands. A format match is never proof of the ACK itself.
export const DESK_ACK_ID =
  /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9_-])?$/u;

// GH-8471: optional epoch echo; absent stays undefined (never clears a latch).
function parseEpoch(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new v.InvalidInput(`Invalid ${field}`);
  return value;
}

function parseRelation(value: unknown, field: string): AncestryRelation {
  if (typeof value !== 'string' || !ANCESTRY.has(value as AncestryRelation))
    throw new v.InvalidInput(`Invalid ${field}`);
  return value as AncestryRelation;
}

function parseRunId(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new v.InvalidInput('Invalid runId');
  return value;
}

function parseDispatchId(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[a-z0-9-]+:[0-9a-f]{40}:[1-9]\d{0,3}:[a-f0-9]{12}$/u.test(value)
  )
    throw new v.InvalidInput('Invalid dispatchId');
  return value;
}

// LOW 1 + LOW 2 + N10: Always authenticate BEFORE checking kill switch or
// charging budget. Tagger routes (claim, verify-stop, confirm, fail) NEVER
// accept operator tokens — GitHub OIDC with environment=release-tagger ONLY.
async function authenticate(
  request: Request,
  env: RouterEnv,
  options: { allowOperator: boolean; requireTaggerEnv: boolean }
): Promise<
  { kind: 'operator' | 'oidc'; actor: string; driverRunId?: string } | Response
> {
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return error(401, 'UNAUTHORIZED');
  const rawToken = header.slice(7);

  if (
    options.allowOperator &&
    (await matchesOperatorToken(
      rawToken,
      env.operatorToken,
      env.operatorTokenNext
    ))
  ) {
    try {
      return {
        kind: 'operator',
        actor: v.actor(request.headers.get('x-deploy-actor')),
      };
    } catch {
      return error(400, 'INVALID_INPUT', 'Missing X-Deploy-Actor');
    }
  }

  const verified = await verifyGithubToken(rawToken, {
    audience: MAIN_FOLLOW_OIDC_AUDIENCE,
    repositoryId: env.repositoryId,
    allowWorkflowRun: true,
    keys: env.keys,
    nowSeconds: Math.floor(env.now() / 1000),
  });
  if (!verified.ok) return error(401, 'UNAUTHORIZED', verified.reason);
  const denied = authorizeForMainFollow(
    verified.claims,
    options.requireTaggerEnv
  );
  if (denied) return error(403, 'FORBIDDEN', denied);
  return {
    kind: 'oidc',
    actor: `github:${verified.claims.actor}`,
    driverRunId: verified.claims.run_id,
  };
}

// N2 + H2 + HIGH-2: Reads authoritative currentSha AND meta.stopped from
// <app>:production DO snapshot (exempt read, 0 budget).
async function readProductionEnvState(
  env: RouterEnv,
  app: string
): Promise<{ currentSha: string | null; envStopped: boolean } | null> {
  const target = findMainFollowTarget(app);
  if (!target) return null;
  try {
    const res = await env.call(
      objectName(target.coordinatorProject, 'production'),
      { project: target.coordinatorProject, environment: 'production' },
      { op: 'snapshot' }
    );
    if (!res.ok) return null;
    const snap = res.value as EnvironmentSnapshot;
    const defaultLane = snap?.lanes?.find((l) => l.lane === 'default');
    const sha = defaultLane?.current?.sha;
    const currentSha =
      typeof sha === 'string' && /^[0-9a-f]{40}$/u.test(sha) ? sha : null;
    const envStopped = Boolean(snap?.meta?.stopped);
    return { currentSha, envStopped };
  } catch {
    return null;
  }
}

async function hydrateAllEnvStates(env: RouterEnv): Promise<string[]> {
  if (!env.mainFollowCall) return [];
  const unavailableApps: string[] = [];
  await Promise.all(
    autoDispatchTargets().map(async (target) => {
      const envState = await readProductionEnvState(env, target.app);
      if (envState) {
        await env.mainFollowCall!({
          op: 'syncLive',
          app: target.app,
          liveSha: envState.currentSha,
          envStopped: envState.envStopped,
        });
      } else {
        unavailableApps.push(target.app);
      }
    })
  );
  return unavailableApps;
}

async function syncAlarm(env: RouterEnv) {
  if (!env.mainFollowCall || !env.mainFollowSchedule) return;
  const st = await env.mainFollowCall({ op: 'status' });
  if (!st.ok) return;
  const val = st.value as MainFollowStatus;
  await env.mainFollowSchedule(
    computeNextAlarmAt(val.meta, val.apps, env.now())
  );
}

async function invokeOp(
  env: RouterEnv,
  op: MainFollowOperation,
  reschedule = false
) {
  if (!env.mainFollowCall) return error(503, 'MAIN_FOLLOW_UNCONFIGURED');
  const result = await env.mainFollowCall(op);
  if (result.ok) {
    if (reschedule) await syncAlarm(env);
    return json(result.value);
  }
  if (result.code === 'BUDGET_EXHAUSTED') exhaustedDay = utcDay(env.now());
  return error(STATUS[result.code], result.code, result.message);
}

export async function handleMainFollow(
  request: Request,
  env: RouterEnv,
  rest: string[]
): Promise<Response> {
  const method = request.method;
  try {
    const route = rest.length === 1 ? rest[0] : '';

    // H2 + N2: Live currentSha lookup for Job 2 pre-dispatch check (0 budget).
    if (rest.length === 2 && rest[0] === 'live' && method === 'GET') {
      const auth = await authenticate(request, env, {
        allowOperator: true,
        requireTaggerEnv: false,
      });
      if (auth instanceof Response) return auth;
      if (!env.enabled) return error(503, 'COORDINATOR_OFF');
      if (!env.mainFollowEnabled) return error(503, 'MAIN_FOLLOW_OFF');
      const app = rest[1] ?? '';
      if (!findMainFollowTarget(app)) return NOT_FOUND();
      const envState = await readProductionEnvState(env, app);
      if (!envState) return error(503, 'ENV_SNAPSHOT_UNAVAILABLE');
      return json({
        app,
        currentSha: envState.currentSha,
        envStopped: envState.envStopped,
      });
    }

    // Driver + Tagger routes — auth ALWAYS checked BEFORE kill switch!
    if (
      (route === 'state' && method === 'GET') ||
      (route === 'enqueue' && method === 'POST') ||
      (route === 'report' && method === 'POST') ||
      (route === 'claim' && method === 'POST') ||
      (route === 'verify-stop' && method === 'POST') ||
      (route === 'confirm' && method === 'POST') ||
      (route === 'fail' && method === 'POST')
    ) {
      const requireTaggerEnv =
        route === 'claim' ||
        route === 'verify-stop' ||
        route === 'confirm' ||
        route === 'fail';
      // N10: OIDC ONLY on claim, verify-stop, confirm, fail (and report).
      const allowOperator = route === 'state' || route === 'enqueue';
      const auth = await authenticate(request, env, {
        allowOperator,
        requireTaggerEnv,
      });
      if (auth instanceof Response) return auth;

      if (!env.enabled) return error(503, 'COORDINATOR_OFF');
      if (!env.mainFollowEnabled) return error(503, 'MAIN_FOLLOW_OFF');

      if (route === 'state') {
        const url = new URL(request.url);
        if (url.searchParams.get('hydrate') === 'true') {
          await hydrateAllEnvStates(env);
        }
        return invokeOp(env, { op: 'state' });
      }

      const body = await v.readJson(request, MAIN_FOLLOW_LIMITS.maxBodyBytes);

      if (route === 'enqueue') {
        if (body.deferRecovery === true) {
          if (
            auth.kind !== 'oidc' ||
            !auth.driverRunId ||
            typeof body.driver !== 'string' ||
            !/^[1-9][0-9]*$/u.test(body.driver) ||
            typeof body.app !== 'string' ||
            !findMainFollowTarget(body.app)
          )
            throw new v.InvalidInput('Invalid recovery');
          const publisher = parseRunId(body.publisher);
          if (
            !publisher ||
            typeof body.finishedAt !== 'number' ||
            typeof body.nextAttemptAt !== 'number'
          )
            throw new v.InvalidInput('Invalid recovery identity');
          return invokeOp(env, {
            op: 'deferRecovery',
            app: body.app,
            sha: v.sha(body.sha),
            publisher,
            driver: body.driver,
            recovery: auth.driverRunId,
            finishedAt: body.finishedAt,
            nextAttemptAt: body.nextAttemptAt,
          });
        }
        if (body.noGreenSha === true) {
          return invokeOp(env, { op: 'observeNoGreenSha' });
        }
        const sha = v.sha(body.sha);
        if (!Array.isArray(body.items) || body.items.length > 100)
          throw new v.InvalidInput('Invalid items');
        const items: EnqueueItem[] = body.items.map((raw) => {
          const item = v.object(raw, 'item');
          const app =
            typeof item.app === 'string' &&
            /^[a-z0-9][a-z0-9-]{0,63}$/u.test(item.app)
              ? item.app
              : (() => {
                  throw new v.InvalidInput('Invalid item.app');
                })();
          const anc = v.object(item.ancestry, 'item.ancestry');
          return {
            app,
            affectedSinceLastFailure:
              typeof item.affectedSinceLastFailure === 'boolean'
                ? item.affectedSinceLastFailure
                : undefined,
            ancestry: {
              vsLive: parseRelation(anc.vsLive, 'ancestry.vsLive'),
              vsInFlight: parseRelation(anc.vsInFlight, 'ancestry.vsInFlight'),
              vsQueued: parseRelation(anc.vsQueued, 'ancestry.vsQueued'),
              expectedLiveSha: parseBasisSha(
                anc.expectedLiveSha,
                'ancestry.expectedLiveSha'
              ),
              expectedInFlightSha: parseBasisSha(
                anc.expectedInFlightSha,
                'ancestry.expectedInFlightSha'
              ),
              expectedQueuedSha: parseBasisSha(
                anc.expectedQueuedSha,
                'ancestry.expectedQueuedSha'
              ),
              expectedLiveDivergedEpoch: parseEpoch(
                anc.expectedLiveDivergedEpoch,
                'ancestry.expectedLiveDivergedEpoch'
              ),
            },
          };
        });
        // GH-8471: one item per app per request, so items can never race
        // each other's diverged latch or epoch inside one enqueue.
        if (new Set(items.map((item) => item.app)).size !== items.length)
          throw new v.InvalidInput('Duplicate item.app');
        // H1: Enqueue records even when over budget (never rejected by exhaustedDay).
        return invokeOp(env, { op: 'enqueue', sha, items }, true);
      }

      if (route === 'claim') {
        if (exhaustedDay === utcDay(env.now()))
          return error(429, 'BUDGET_EXHAUSTED');
        const maxCount =
          body.maxCount === undefined
            ? MAIN_FOLLOW_LIMITS.maxDispatchesPerClaim
            : typeof body.maxCount === 'number' &&
                Number.isInteger(body.maxCount) &&
                body.maxCount >= 1 &&
                body.maxCount <= MAIN_FOLLOW_LIMITS.maxDispatchesPerClaim
              ? body.maxCount
              : (() => {
                  throw new v.InvalidInput('Invalid maxCount');
                })();
        const only =
          body.app === undefined
            ? null
            : typeof body.app === 'string' && findMainFollowTarget(body.app)
              ? body.app
              : (() => {
                  throw new v.InvalidInput('Unknown app');
                })();
        if (!env.mainFollowCall) return error(503, 'MAIN_FOLLOW_UNCONFIGURED');
        // HIGH-2: Refresh blockedByEnv & liveSha before claiming and exclude any
        // app whose <app>:production snapshot failed to load (fail closed).
        const unavailableApps = await hydrateAllEnvStates(env);
        const result = await env.mainFollowCall({
          op: 'claim',
          maxCount,
          // A caller that names its app never receives another ready one.
          excludeApps: only
            ? [
                ...unavailableApps,
                ...MAIN_FOLLOW_TARGETS.map((target) => target.app).filter(
                  (app) => app !== only
                ),
              ]
            : unavailableApps,
        });
        if (!result.ok) {
          if (result.code === 'BUDGET_EXHAUSTED')
            exhaustedDay = utcDay(env.now());
          return error(STATUS[result.code], result.code, result.message);
        }
        const val = result.value as {
          decision: string;
          stopRevision: number;
          claimed: ClaimedDispatch[];
        };
        if (val.claimed.length > 0) {
          await syncAlarm(env);
        }
        return json(val);
      }

      if (route === 'verify-stop') {
        const app = String(body.app ?? '');
        if (!findMainFollowTarget(app)) throw new v.InvalidInput('Unknown app');
        const dispatchId = parseDispatchId(body.dispatchId);
        const stopRevision = body.stopRevision;
        if (
          typeof stopRevision !== 'number' ||
          !Number.isInteger(stopRevision) ||
          stopRevision < 0
        )
          throw new v.InvalidInput('Invalid stopRevision');
        if (!env.mainFollowCall) return error(503, 'MAIN_FOLLOW_UNCONFIGURED');
        // H2: Re-read authoritative <app>:production snapshot before approving
        // external write; fail closed if unavailable.
        const envState = await readProductionEnvState(env, app);
        if (!envState) {
          return json({
            allowed: false,
            reason: 'ENV_SNAPSHOT_UNAVAILABLE',
            stopRevision,
          });
        }
        await env.mainFollowCall({
          op: 'syncLive',
          app,
          liveSha: envState.currentSha,
          envStopped: envState.envStopped,
        });
        return invokeOp(env, {
          op: 'verifyStop',
          app,
          dispatchId,
          stopRevision,
        });
      }

      if (route === 'confirm') {
        const app = String(body.app ?? '');
        if (!findMainFollowTarget(app)) throw new v.InvalidInput('Unknown app');
        return invokeOp(
          env,
          {
            op: 'confirm',
            driverRunId: auth.driverRunId,
            app,
            dispatchId: parseDispatchId(body.dispatchId),
            runId: parseRunId(body.runId),
          },
          true
        );
      }

      if (route === 'fail') {
        const app = String(body.app ?? '');
        if (!findMainFollowTarget(app)) throw new v.InvalidInput('Unknown app');
        return invokeOp(
          env,
          {
            op: 'fail',
            app,
            dispatchId: parseDispatchId(body.dispatchId),
            reason: v.reasonText(body.reason),
            ambiguous: body.ambiguous === true,
            rateLimited: body.rateLimited === true,
            retryAfterMs:
              typeof body.retryAfterMs === 'number' &&
              Number.isFinite(body.retryAfterMs) &&
              body.retryAfterMs >= 0
                ? body.retryAfterMs
                : undefined,
            authFailure: body.authFailure === true,
            staleLive: body.staleLive === true,
            workflowPermissionRefused: body.workflowPermissionRefused === true,
          },
          true
        );
      }

      if (route === 'report') {
        const app = String(body.app ?? '');
        if (!findMainFollowTarget(app)) throw new v.InvalidInput('Unknown app');
        const outcome = body.outcome;
        if (
          outcome !== 'succeeded' &&
          outcome !== 'failed' &&
          outcome !== 'cancelled' &&
          outcome !== 'infra_failed' &&
          outcome !== 'running'
        )
          throw new v.InvalidInput('Invalid outcome');
        return invokeOp(
          env,
          {
            op: 'report',
            app,
            dispatchId: parseDispatchId(body.dispatchId),
            outcome,
            runId: parseRunId(body.runId),
            reason: body.reason == null ? null : v.reasonText(body.reason),
          },
          true
        );
      }
    }

    // Operator-only management routes
    const actor = await operator(
      request,
      env.operatorToken,
      env.operatorTokenNext
    );
    if (actor instanceof Response) return actor;

    if (
      (rest.length === 0 || (rest.length === 1 && rest[0] === 'status')) &&
      method === 'GET'
    ) {
      if (!env.mainFollowCall) return error(503, 'MAIN_FOLLOW_UNCONFIGURED');
      const res = await env.mainFollowCall({ op: 'status' });
      if (!res.ok) return error(STATUS[res.code], res.code, res.message);
      return json({
        enabled: Boolean(env.enabled && env.mainFollowEnabled),
        ...(res.value as MainFollowStatus),
      });
    }

    if (route === 'stop' && method === 'POST') {
      const body = await v.readJson(request);
      const reason = v.reasonText(body.reason);
      const res = await invokeOp(env, { op: 'stop', actor, reason });
      if (res.ok) {
        await env.mainFollowSchedule?.(null);
        if (body.cascadeApps === true) {
          await Promise.all(
            autoDispatchTargets().map((target) =>
              env
                .call(
                  objectName(target.coordinatorProject, 'production'),
                  {
                    project: target.coordinatorProject,
                    environment: 'production',
                  },
                  { op: 'stop', actor, reason: `main-follow:${reason}` }
                )
                .catch(() => undefined)
            )
          );
        }
      }
      return res;
    }

    if (route === 'resume' && method === 'POST') {
      return invokeOp(env, { op: 'resume' }, true);
    }

    if (rest.length === 3 && rest[0] === 'apps' && method === 'POST') {
      const app = rest[1] ?? '';
      if (!findMainFollowTarget(app)) return NOT_FOUND();
      if (rest[2] === 'hold') {
        const body = await v.readJson(request);
        return invokeOp(env, {
          op: 'holdApp',
          app,
          reason: v.reasonText(body.reason),
        });
      }
      if (rest[2] === 'release') {
        return invokeOp(env, { op: 'releaseApp', app }, true);
      }
      // GH-8471: operator-token-only resolution of ONE app's diverged latch
      // at ONE exact epoch (mismatch = 409, no write). Never reschedules.
      if (rest[2] === 'resolve-diverged') {
        const body = await v.readJson(request);
        const expectedEpoch = parseEpoch(body.expectedEpoch, 'expectedEpoch');
        if (expectedEpoch === undefined)
          throw new v.InvalidInput('Invalid expectedEpoch');
        if (typeof body.ackId !== 'string' || !DESK_ACK_ID.test(body.ackId))
          throw new v.InvalidInput('Invalid ackId');
        return invokeOp(env, {
          op: 'resolveLiveDiverged',
          app,
          actor: v.actor(body.actor),
          operator: actor,
          reason: v.reasonText(body.reason),
          ackId: body.ackId,
          expectedEpoch,
        });
      }
    }

    return NOT_FOUND();
  } catch (caught) {
    if (caught instanceof v.InvalidInput)
      return error(400, 'INVALID_INPUT', caught.message);
    throw caught;
  }
}
