/**
 * The AI provider broker: metadata-only resolution, and the `fetch` that
 * forwards one provider request with the resolved key. The caller identity
 * comes from the entrypoint its binding targets; each caller may serve only
 * its allowlisted feature groups.
 */
import {
  AI_BROKER_HEADERS,
  allowsWorkspaceAiProviderKeys,
  type AiKeyFeatureGroup,
  type AiProviderResolution,
  type AiProviderResolveInput,
  type AiProviderSendFence,
  type WorkspaceAiKeyRollout,
  isAiKeyFeatureGroup,
  isAiProvider,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { type Db, DbError } from '../db';
import type { CallerId } from '../policy';
import { PlatformCredentialUnavailable } from '../platform-provider/credential-resolver';
import {
  type ProviderVerification,
  verifyProviderCredential,
} from '../platform-provider/verify';
import {
  brokerRefusal,
  passThrough,
  providerRequest,
  providerUrl,
} from './dispatch';
import {
  invalidatePlatform,
  PlatformKeyChanged,
  REGISTRY_PROVIDER,
  type PlatformEnv,
  resolvePlatform,
  withPlatformKey,
} from './platform';
import { sendUnderGrant, WorkspaceKeyGrantEnded } from './rollout-grant';
import {
  admitWorkspaceKeyProbe,
  admitWorkspaceKeyUse,
  markWorkspaceKeyInvalid,
  readWorkspaceKeyMeta,
  WorkspaceKeyChanged,
  withWorkspaceKey,
  workspaceKeyRef,
} from './workspace-keys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Feature groups each caller may resolve and dispatch for. */
export const BROKER_GROUPS: Readonly<
  Record<CallerId, readonly AiKeyFeatureGroup[]>
> = {
  admin: ['tools'],
  'key-status': [],
  meet: ['meet', 'mira'],
  storage: [],
  web: ['mira', 'meet', 'chat', 'tools'],
};

export interface BrokerDeps {
  db: Db;
  env: PlatformEnv & WorkspaceAiKeyRollout;
  upstream?: typeof fetch;
  verify?: typeof verifyProviderCredential;
}

function allowed(caller: CallerId, group: AiKeyFeatureGroup) {
  return BROKER_GROUPS[caller].includes(group);
}

async function workspaceMetadata(
  db: Db,
  caller: CallerId,
  input: AiProviderResolveInput
) {
  try {
    if (
      caller === 'meet' &&
      (await db.rpc('meet_workspace_key_capability', {})) !== 'meet-key-v1'
    )
      return null;
    return await readWorkspaceKeyMeta(db, input.wsId, input.provider);
  } catch (error) {
    if (error instanceof DbError && error.code === 'db_schema_missing')
      return null;
    throw error;
  }
}

export async function resolveAiProvider(
  deps: BrokerDeps,
  caller: CallerId,
  input: AiProviderResolveInput
): Promise<
  | { status: 'ok'; resolution: AiProviderResolution }
  | { status: 'invalid' | 'forbidden' | 'unavailable' }
> {
  if (
    typeof input?.wsId !== 'string' ||
    !UUID.test(input.wsId) ||
    !isAiProvider(input.provider) ||
    !isAiKeyFeatureGroup(input.group)
  ) {
    return { status: 'invalid' };
  }
  if (!allowed(caller, input.group)) return { status: 'forbidden' };
  try {
    const [meta, platform] = await Promise.all([
      input.workspaceKeys === true &&
      allowsWorkspaceAiProviderKeys(deps.env, input.wsId)
        ? workspaceMetadata(deps.db, caller, input)
        : Promise.resolve(null),
      resolvePlatform(deps.env, input.provider),
    ]);
    return {
      resolution: {
        platform,
        ...(input.workspaceKeys === true
          ? {
              workspace: meta?.groups.includes(input.group)
                ? {
                    allowPlatformFallback: meta.allowPlatformFallback,
                    keyRef: workspaceKeyRef(meta),
                    status: meta.status,
                  }
                : null,
            }
          : {}),
      },
      status: 'ok',
    };
  } catch {
    console.error('ai_provider_resolve_unavailable');
    return { status: 'unavailable' };
  }
}

function isAuthFailure(status: number) {
  return status === 401 || status === 403;
}

/**
 * A 401 means the key was refused. A 403 can also mean a region, model or
 * resource the key may not use, so it marks the key invalid only when a
 * fresh read-only check with the same key fails too.
 */
async function keyRefused(
  status: number,
  recheck: () => Promise<ProviderVerification>
) {
  if (status === 401) return true;
  if (status !== 403) return false;
  return (await recheck().catch(() => 'unavailable' as const)) === 'rejected';
}

class MeetSendFenceRefused extends Error {}

/** Forwards one provider request with the key the caller resolved. */
export async function brokerFetch(
  deps: BrokerDeps,
  caller: CallerId,
  request: Request,
  fence?: AiProviderSendFence
): Promise<Response> {
  const header = (name: string) => request.headers.get(name) ?? '';
  const provider = header(AI_BROKER_HEADERS.provider);
  const group = header(AI_BROKER_HEADERS.group);
  const source = header(AI_BROKER_HEADERS.source);
  const keyRef = header(AI_BROKER_HEADERS.keyRef);
  const wsId = header(AI_BROKER_HEADERS.wsId);
  if (!isAiProvider(provider) || !isAiKeyFeatureGroup(group) || !keyRef) {
    return brokerRefusal('invalid_request', 400);
  }
  if (!allowed(caller, group)) return brokerRefusal('forbidden', 403);
  if (
    fence &&
    (caller !== 'meet' ||
      group !== 'meet' ||
      header(AI_BROKER_HEADERS.feature) !== 'meet_private_chat')
  )
    return brokerRefusal('forbidden', 403);
  const url = providerUrl(provider, request.url, request.method);
  if (!url) return brokerRefusal('invalid_request', 400);
  const upstream = deps.upstream ?? fetch;
  let dispatched = false;
  const send = async (apiKey: string) => {
    const outbound = providerRequest(provider, url, request, apiKey);
    outbound.signal.throwIfAborted();
    if (fence) {
      if (!Number.isSafeInteger(fence.deadline) || Date.now() >= fence.deadline)
        throw new MeetSendFenceRefused();
      const current = await fence.check().catch(() => false);
      if (
        current !== true ||
        outbound.signal.aborted ||
        Date.now() >= fence.deadline
      )
        throw new MeetSendFenceRefused();
    }
    const transmit = () => {
      dispatched = true;
      return upstream(outbound);
    };
    // RA-IRI328-SEND-WINDOW (Iris, expires 2027-01-31) accepts network latency
    // after the final check only. Any intervening await or I/O voids it.
    return source === 'workspace'
      ? sendUnderGrant(deps.env, wsId, transmit)
      : transmit();
  };

  try {
    if (source === 'platform') {
      const response = await withPlatformKey(deps.env, provider, keyRef, send);
      if (isAuthFailure(response.status))
        invalidatePlatform(deps.env, provider);
      return passThrough(response);
    }
    if (
      source === 'workspace' &&
      allowsWorkspaceAiProviderKeys(deps.env, wsId)
    ) {
      const feature = header(AI_BROKER_HEADERS.feature);
      const actor = header(AI_BROKER_HEADERS.actor);
      if (
        !/^[a-z][a-z_]{0,63}$/u.test(feature) ||
        (actor && !UUID.test(actor))
      ) {
        return brokerRefusal('invalid_request', 400);
      }
      let refused = false;
      const response = await withWorkspaceKey(
        deps,
        { group, keyRef, provider, wsId },
        async (apiKey) => {
          const admitted = await admitWorkspaceKeyUse(deps.db, {
            group,
            keyRef,
            provider,
            wsId,
            feature,
            actorId: actor || null,
          });
          if (admitted === 'key_changed') throw new WorkspaceKeyChanged();
          if (admitted === 'rate_limited') {
            return brokerRefusal('provider_unavailable', 429);
          }
          if (admitted !== 'admitted')
            throw new Error('workspace_key_use_unavailable');
          const answer = await send(apiKey);
          refused = await keyRefused(answer.status, async () => {
            const admitted = await admitWorkspaceKeyProbe(deps.db, {
              keyRef,
              provider,
              wsId,
            });
            return admitted
              ? sendUnderGrant(deps.env, wsId, () =>
                  (deps.verify ?? verifyProviderCredential)({
                    apiKey,
                    provider: REGISTRY_PROVIDER[provider],
                  })
                )
              : 'unavailable';
          });
          return answer;
        }
      );
      if (refused) {
        await markWorkspaceKeyInvalid(deps.db, {
          errorClass: 'auth',
          keyRef,
          provider,
          wsId,
        }).catch(() => console.error('ai_provider_mark_invalid_failed'));
      }
      if (!dispatched) return response;
      return passThrough(response);
    }
    return brokerRefusal('invalid_request', 400);
  } catch (error) {
    if (dispatched) {
      console.error('ai_provider_dispatch_failed', { dispatch: 'uncertain' });
      return brokerRefusal('provider_unavailable', 502, 'uncertain');
    }
    if (error instanceof MeetSendFenceRefused)
      return brokerRefusal('fence_refused', 409);
    // The same answer as for a request that arrives after the grant ended.
    if (error instanceof WorkspaceKeyGrantEnded)
      return brokerRefusal('invalid_request', 400);
    if (
      error instanceof PlatformKeyChanged ||
      error instanceof WorkspaceKeyChanged
    ) {
      return brokerRefusal('key_changed', 409);
    }
    if (error instanceof PlatformCredentialUnavailable) {
      return brokerRefusal('provider_unavailable', 503, 'not_sent');
    }
    if (error instanceof DbError && error.code === 'db_schema_missing') {
      return brokerRefusal('provider_unavailable', 503);
    }
    if (request.signal.aborted) throw error;
    console.error('ai_provider_dispatch_failed', { dispatch: 'not_sent' });
    return brokerRefusal('provider_unavailable', 502, 'not_sent');
  }
}
