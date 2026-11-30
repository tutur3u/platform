/**
 * The AI provider broker: metadata-only resolution, and the `fetch` that
 * forwards one provider request with the resolved key. The caller identity
 * comes from the entrypoint its binding targets; each caller may serve only
 * its allowlisted feature groups.
 */
import {
  AI_BROKER_HEADERS,
  type AiKeyFeatureGroup,
  type AiProvider,
  type AiProviderResolution,
  type AiProviderResolveInput,
  isAiKeyFeatureGroup,
  isAiProvider,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { CallerId } from '../policy';
import { PlatformCredentialUnavailable } from '../platform-provider/credential-resolver';
import {
  brokerRefusal,
  passThrough,
  providerRequest,
  providerUrl,
} from './dispatch';
import {
  invalidatePlatform,
  PlatformKeyChanged,
  type PlatformEnv,
  resolvePlatform,
  withPlatformKey,
} from './platform';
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
  env: PlatformEnv;
  upstream?: typeof fetch;
}

function allowed(caller: CallerId, group: AiKeyFeatureGroup) {
  return BROKER_GROUPS[caller].includes(group);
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
    return {
      resolution: {
        platform: await resolvePlatform(deps.env, input.provider),
        workspace: null,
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

/** Forwards one provider request with the key the caller resolved. */
export async function brokerFetch(
  deps: BrokerDeps,
  caller: CallerId,
  request: Request
): Promise<Response> {
  const header = (name: string) => request.headers.get(name) ?? '';
  const provider = header(AI_BROKER_HEADERS.provider);
  const group = header(AI_BROKER_HEADERS.group);
  const source = header(AI_BROKER_HEADERS.source);
  const keyRef = header(AI_BROKER_HEADERS.keyRef);
  if (!isAiProvider(provider) || !isAiKeyFeatureGroup(group) || !keyRef) {
    return brokerRefusal('invalid_request', 400);
  }
  if (!allowed(caller, group)) return brokerRefusal('forbidden', 403);
  const url = providerUrl(provider, request.url, request.method);
  if (!url) return brokerRefusal('invalid_request', 400);
  const upstream = deps.upstream ?? fetch;
  let dispatched = false;
  const send = (apiKey: string) => {
    const outbound = providerRequest(provider, url, request, apiKey);
    outbound.signal.throwIfAborted();
    dispatched = true;
    return upstream(outbound);
  };

  try {
    if (source === 'platform') {
      const response = await withPlatformKey(deps.env, provider, keyRef, send);
      if (isAuthFailure(response.status))
        invalidatePlatform(deps.env, provider);
      return passThrough(response);
    }
    return brokerRefusal('invalid_request', 400);
  } catch (error) {
    if (dispatched) {
      console.error('ai_provider_dispatch_failed', { dispatch: 'uncertain' });
      return brokerRefusal('provider_unavailable', 502, 'uncertain');
    }
    if (error instanceof PlatformKeyChanged) {
      return brokerRefusal('key_changed', 409);
    }
    if (error instanceof PlatformCredentialUnavailable) {
      return brokerRefusal('provider_unavailable', 503, 'not_sent');
    }
    if (request.signal.aborted) throw error;
    console.error('ai_provider_dispatch_failed', { dispatch: 'not_sent' });
    return brokerRefusal('provider_unavailable', 502, 'not_sent');
  }
}
