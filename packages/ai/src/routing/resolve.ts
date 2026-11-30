/**
 * One credential decision for every AI request:
 * 1. the payer workspace's own key (BYOK), when it is active and enabled for
 *    the feature's group;
 * 2. the platform's managed default for the provider;
 * 3. the caller's environment key, while the provider is not yet managed;
 * 4. otherwise a refusal with a fix-it action.
 *
 * Key material never reaches the caller for layers 1 and 2: the returned
 * `fetch` sends each provider request through the secrets Worker, which adds
 * the key. Resolutions are cached per isolate for a few seconds, so routing
 * adds no database work per request on the platform path.
 */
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

export type AiProviderFix =
  | 'add_workspace_key'
  | 'fix_workspace_key'
  | 'contact_admin'
  | 'retry';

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
  /** Set when the workspace's own key is unusable and platform keys serve instead. */
  workspaceKeyIssue?: AiProviderRefusal;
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
  /**
   * False for a feature whose billing does not yet settle BYOK requests: the
   * workspace layer is skipped and the request always pays credits.
   */
  workspaceKeys?: boolean;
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
  { at: number; resolution: AiProviderResolution }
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
    source: 'workspace' | 'platform';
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
  if (cached && now() - cached.at < RESOLUTION_TTL_MS) return cached.resolution;
  let result: Awaited<ReturnType<AiProviderBrokerBinding['resolveAiProvider']>>;
  try {
    result = await broker.resolveAiProvider({ group, provider, wsId });
  } catch {
    return null;
  }
  if (result.status !== 'ok') return null;
  if (cache.size >= MAX_CACHED)
    cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now(), resolution: result.resolution });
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

  if (!broker) {
    return (
      environment() ??
      refusal(provider, 'provider_not_configured', 'contact_admin')
    );
  }
  const group = aiFeatureGroup(feature);
  const resolution = await readResolution(
    broker,
    payerWsId,
    provider,
    group,
    deps.now ?? Date.now
  );
  const useWorkspaceKeys = request.workspaceKeys !== false;
  if (!resolution) {
    // Without a resolution the workspace's policy is unknown: an environment
    // key could serve a workspace that refuses platform keys. A request that
    // never uses workspace keys keeps the environment key.
    return useWorkspaceKeys || deps.requireBrokerResolution
      ? refusal(provider, 'provider_unavailable', 'retry')
      : (environment() ?? refusal(provider, 'provider_unavailable', 'retry'));
  }
  const brokered = (source: 'workspace' | 'platform', keyRef: string) =>
    createBrokeredFetch(
      broker,
      { feature, group, keyRef, provider, source, wsId: payerWsId },
      () => cache.delete(cacheKey(payerWsId, provider, group))
    );

  const workspace = useWorkspaceKeys ? resolution.workspace : null;
  if (workspace?.status === 'active') {
    return {
      billing: 'byok',
      keyRef: workspace.keyRef,
      ok: true,
      provider,
      providerOptions: {
        apiKey: BROKERED_API_KEY,
        fetch: brokered('workspace', workspace.keyRef),
      },
      source: 'workspace',
    };
  }
  const workspaceKeyIssue: AiProviderRefusal | undefined = workspace
    ? { code: 'provider_key_invalid', fix: 'fix_workspace_key', provider }
    : undefined;
  if (workspace && !workspace.allowPlatformFallback) {
    return { ok: false, refusal: workspaceKeyIssue! };
  }

  const platform = resolution.platform;
  let served: AiCredentialResult | null = null;
  if (platform.state === 'active') {
    served = {
      billing: 'credits',
      keyRef: platform.keyRef,
      ok: true,
      provider,
      providerOptions: {
        apiKey: BROKERED_API_KEY,
        fetch: brokered('platform', platform.keyRef),
      },
      source: 'platform',
    };
  } else if (platform.state === 'unmanaged') {
    served = environment();
  }
  if (served?.ok) {
    return workspaceKeyIssue ? { ...served, workspaceKeyIssue } : served;
  }
  if (workspaceKeyIssue) return { ok: false, refusal: workspaceKeyIssue };
  return platform.state === 'unavailable'
    ? refusal(provider, 'provider_unavailable', 'retry')
    : refusal(provider, 'provider_not_configured', 'add_workspace_key');
}
