/** Resolve a metered platform credential or an explicitly unmanaged environment key. */
import {
  AI_BROKER_HEADERS,
  AI_BROKER_REFUSAL_HEADER,
  type AiCredentialSource,
  type AiProvider,
  type AiProviderBrokerBinding,
  type AiProviderRefusalCode,
  type AiProviderResolution,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { type AiFeatureKey, aiFeatureGroup } from './features';
import { getAiProviderBroker } from './runtime';

export type AiProviderFix = 'contact_admin' | 'retry';

export interface AiProviderRefusal {
  code: AiProviderRefusalCode;
  provider: AiProvider;
  fix: AiProviderFix;
}

export interface AiCredential {
  ok: true;
  provider: AiProvider;
  source: AiCredentialSource;
  /** Non-secret reference to the key that serves the request, for audit. */
  keyRef: string;
  /** `byok`: no AI credits, the BYOK request fee applies. */
  billing: 'byok' | 'credits';
  /** Pass to the provider SDK: `createOpenAI(providerOptions)`, etc. */
  providerOptions: { apiKey: string; fetch?: typeof fetch };
}

export type AiCredentialResult =
  | AiCredential
  | { ok: false; refusal: AiProviderRefusal };

export interface AiCredentialRequest {
  feature: AiFeatureKey;
  /** The workspace that pays: its own keys apply, never a tool workspace's. */
  payerWsId: string;
  userId?: string;
  provider: AiProvider;
}

export interface ResolverDeps {
  broker?: AiProviderBrokerBinding | null;
  environmentKey?: (provider: AiProvider) => string | undefined;
  now?: () => number;
  requireBrokerResolution?: boolean;
}

/** Placeholder SDK key for brokered requests; the broker replaces auth headers. */
export const BROKERED_API_KEY = 'tuturuuu-brokered';

const ENVIRONMENT_KEYS: Readonly<Record<AiProvider, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  openai: 'OPENAI_API_KEY',
};

function defaultEnvironmentKey(provider: AiProvider) {
  const value = process.env[ENVIRONMENT_KEYS[provider]];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const RESOLUTION_TTL_MS = 5_000;
const MAX_CACHED = 500;
const cache = new Map<
  string,
  {
    at: number;
    broker: AiProviderBrokerBinding;
    resolution: AiProviderResolution;
  }
>();

function cacheKey(wsId: string, provider: AiProvider, group: string) {
  return `${wsId}:${provider}:${group}`;
}

/** Drops cached resolutions for a workspace, after a key change it made. */
export function invalidateAiCredentialCache(wsId?: string) {
  if (!wsId) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(`${wsId}:`)) cache.delete(key);
  }
}

function refusal(
  provider: AiProvider,
  code: AiProviderRefusalCode,
  fix: AiProviderFix
): { ok: false; refusal: AiProviderRefusal } {
  return { ok: false, refusal: { code, fix, provider } };
}

/**
 * A `fetch` for provider SDKs that sends each request through the broker
 * with the routing headers of one resolved credential.
 */
export function createBrokeredFetch(
  broker: AiProviderBrokerBinding,
  route: {
    provider: AiProvider;
    source: 'platform';
    keyRef: string;
    wsId: string;
    group: string;
    feature: AiFeatureKey;
  },
  onKeyChanged?: () => void
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, {
      ...init,
      ...(init?.body instanceof ReadableStream ? { duplex: 'half' } : {}),
    } as RequestInit);
    const headers = new Headers(request.headers);
    headers.set(AI_BROKER_HEADERS.provider, route.provider);
    headers.set(AI_BROKER_HEADERS.source, route.source);
    headers.set(AI_BROKER_HEADERS.keyRef, route.keyRef);
    headers.set(AI_BROKER_HEADERS.wsId, route.wsId);
    headers.set(AI_BROKER_HEADERS.group, route.group);
    headers.set(AI_BROKER_HEADERS.feature, route.feature);
    const response = await broker.fetch(
      new Request(request, {
        headers,
        ...(request.body ? { duplex: 'half' } : {}),
      } as RequestInit)
    );
    if (response.headers.get(AI_BROKER_REFUSAL_HEADER) === 'key_changed') {
      onKeyChanged?.();
    }
    return response;
  }) as typeof fetch;
}

async function readResolution(
  broker: AiProviderBrokerBinding,
  wsId: string,
  provider: AiProvider,
  group: ReturnType<typeof aiFeatureGroup>,
  now: () => number
): Promise<AiProviderResolution | null> {
  const key = cacheKey(wsId, provider, group);
  const cached = cache.get(key);
  if (cached?.broker === broker && now() - cached.at < RESOLUTION_TTL_MS)
    return cached.resolution;
  let result: Awaited<ReturnType<AiProviderBrokerBinding['resolveAiProvider']>>;
  try {
    result = await broker.resolveAiProvider({ group, provider, wsId });
  } catch {
    return null;
  }
  if (result.status !== 'ok') return null;
  if (cache.size >= MAX_CACHED)
    cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now(), broker, resolution: result.resolution });
  return result.resolution;
}

export async function resolveAiCredential(
  request: AiCredentialRequest,
  deps: ResolverDeps = {}
): Promise<AiCredentialResult> {
  const { provider, payerWsId, feature } = request;
  const broker =
    deps.broker === undefined ? getAiProviderBroker() : deps.broker;
  const environmentKey = (deps.environmentKey ?? defaultEnvironmentKey)(
    provider
  );
  const environment = (): AiCredentialResult | null =>
    environmentKey
      ? {
          billing: 'credits',
          keyRef: 'environment',
          ok: true,
          provider,
          providerOptions: { apiKey: environmentKey },
          source: 'environment',
        }
      : null;

  const unconfigured = () =>
    refusal(provider, 'provider_not_configured', 'contact_admin');
  if (!broker)
    return deps.requireBrokerResolution
      ? unconfigured()
      : (environment() ?? unconfigured());

  const group = aiFeatureGroup(feature);
  const resolution = await readResolution(
    broker,
    payerWsId,
    provider,
    group,
    deps.now ?? Date.now
  );
  if (!resolution) {
    if (deps.requireBrokerResolution) return unconfigured();
    return environment() ?? refusal(provider, 'provider_unavailable', 'retry');
  }
  const platform = resolution.platform;
  if (
    platform?.state === 'active' &&
    typeof platform.keyRef === 'string' &&
    platform.keyRef
  ) {
    return {
      billing: 'credits',
      keyRef: platform.keyRef,
      ok: true,
      provider,
      providerOptions: {
        apiKey: BROKERED_API_KEY,
        fetch: createBrokeredFetch(
          broker,
          {
            feature,
            group,
            keyRef: platform.keyRef,
            provider,
            source: 'platform',
            wsId: payerWsId,
          },
          () => cache.delete(cacheKey(payerWsId, provider, group))
        ),
      },
      source: 'platform',
    };
  }
  if (platform?.state === 'unmanaged') return environment() ?? unconfigured();
  return deps.requireBrokerResolution
    ? unconfigured()
    : refusal(provider, 'provider_unavailable', 'retry');
}
