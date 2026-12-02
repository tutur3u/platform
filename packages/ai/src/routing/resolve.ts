/** Resolve a credential for the payer and the caller’s supported billing mode. */
import {
  AI_BROKER_HEADERS,
  AI_BROKER_REFUSAL_HEADER,
  type AiCredentialSource,
  type AiProvider,
  type AiProviderBrokerBinding,
  type AiProviderFetchInit,
  type AiProviderRefusalCode,
  type AiProviderResolution,
  type AiProviderResolveInput,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { type AiFeatureKey, aiFeatureGroup } from './features';
import { getAiProviderBroker } from './runtime';

export type AiProviderFix = 'contact_admin' | 'fix_workspace_key' | 'retry';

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
  billing: 'credits' | 'byok';
  workspaceKeyIssue?: AiProviderRefusal;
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
  /** Opt in only when the caller can meter workspace-key requests. */
  workspaceKeys?: boolean;
}

export type AiProviderBrokerPolicy = 'required' | 'legacy-env';

export function aiProviderBrokerPolicy(
  byokFlag?: unknown
): AiProviderBrokerPolicy {
  return byokFlag === 'true' || processByokFlag() === 'true'
    ? 'required'
    : 'legacy-env';
}

/**
 * Worker binding types narrow `process.env` vars to the literal value of the
 * emitted build, so the runtime flag is read as a plain string.
 */
function processByokFlag(): string | undefined {
  return process.env.AI_BYOK_ENABLED;
}

export interface ResolverDeps {
  broker?: unknown;
  environmentKey?: (provider: AiProvider) => string | undefined;
  now?: () => number;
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
const RESOLUTION_TIMEOUT_MS = 5_000;
const BROKER_RESPONSE_TIMEOUT_MS = 45_000;

async function withBrokerDeadline<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, controller.signal])
    : controller.signal;
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const timer = setTimeout(
    () =>
      controller.abort(new DOMException('AI broker timed out', 'TimeoutError')),
    timeoutMs
  );
  try {
    return await Promise.race([run(signal), aborted]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export function resolveBrokerAiProvider(
  broker: AiProviderBrokerBinding,
  input: AiProviderResolveInput
) {
  return withBrokerDeadline(RESOLUTION_TIMEOUT_MS, () =>
    broker.resolveAiProvider(input)
  );
}

function isKeyRef(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidWorkspaceResolution(
  workspace: AiProviderResolution['workspace']
): boolean {
  return (
    workspace == null ||
    (isKeyRef(workspace.keyRef) &&
      typeof workspace.allowPlatformFallback === 'boolean' &&
      (workspace.status === 'active' || workspace.status === 'invalid'))
  );
}
const MAX_CACHED = 500;
const cache = new Map<
  string,
  {
    at: number;
    broker: AiProviderBrokerBinding;
    resolution: AiProviderResolution;
  }
>();

function cacheKey(
  wsId: string,
  provider: AiProvider,
  group: string,
  workspaceKeys: boolean
) {
  return `${wsId}:${provider}:${group}:${workspaceKeys}`;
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
    source: 'platform' | 'workspace';
    keyRef: string;
    wsId: string;
    group: string;
    feature: AiFeatureKey;
    userId?: string;
  },
  onKeyChanged?: () => void
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { providerSendFence, ...options } = (init ??
      {}) as AiProviderFetchInit;
    const request = new Request(input, {
      ...options,
      ...(init?.body instanceof ReadableStream ? { duplex: 'half' } : {}),
    } as RequestInit);
    const headers = new Headers(request.headers);
    headers.delete(AI_BROKER_HEADERS.actor);
    if (route.userId) headers.set(AI_BROKER_HEADERS.actor, route.userId);
    headers.set(AI_BROKER_HEADERS.provider, route.provider);
    headers.set(AI_BROKER_HEADERS.source, route.source);
    headers.set(AI_BROKER_HEADERS.keyRef, route.keyRef);
    headers.set(AI_BROKER_HEADERS.wsId, route.wsId);
    headers.set(AI_BROKER_HEADERS.group, route.group);
    headers.set(AI_BROKER_HEADERS.feature, route.feature);
    const response = await withBrokerDeadline(
      BROKER_RESPONSE_TIMEOUT_MS,
      (signal) => {
        const routed = new Request(request, {
          headers,
          signal,
          ...(request.body ? { duplex: 'half' } : {}),
        } as RequestInit);
        if (!providerSendFence) return broker.fetch(routed);
        if (!broker.fetchWithMeetFence)
          throw new Error('Meet provider send fence unavailable');
        return broker.fetchWithMeetFence(routed, {
          deadline: Math.min(
            providerSendFence.deadline,
            Date.now() + BROKER_RESPONSE_TIMEOUT_MS
          ),
          check: async () =>
            !signal.aborted &&
            (await providerSendFence.check()) &&
            !signal.aborted,
        });
      },
      request.signal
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
  workspaceKeys: boolean,
  now: () => number
): Promise<AiProviderResolution | null> {
  const key = cacheKey(wsId, provider, group, workspaceKeys);
  const cached = cache.get(key);
  if (cached?.broker === broker && now() - cached.at < RESOLUTION_TTL_MS)
    return cached.resolution;
  let result: Awaited<ReturnType<AiProviderBrokerBinding['resolveAiProvider']>>;
  try {
    result = await resolveBrokerAiProvider(broker, {
      group,
      provider,
      wsId,
      ...(workspaceKeys ? { workspaceKeys: true } : {}),
    });
  } catch {
    return null;
  }
  if (result?.status !== 'ok' || !result.resolution?.platform) return null;
  // Environment dispatch bypasses the broker, so it needs fresh confirmation.
  // Managed credentials still go through the broker's dispatch-time check.
  const { platform, workspace } = result.resolution;
  if (platform.state !== 'active') return result.resolution;
  if (!isKeyRef(platform.keyRef) || !isValidWorkspaceResolution(workspace))
    return null;
  if (cache.size >= MAX_CACHED)
    cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now(), broker, resolution: result.resolution });
  return result.resolution;
}

function isBrokerBinding(binding: unknown): binding is AiProviderBrokerBinding {
  const candidate = binding as Partial<AiProviderBrokerBinding> | null;
  try {
    return (
      typeof candidate?.resolveAiProvider === 'function' &&
      typeof candidate.fetch === 'function'
    );
  } catch {
    return false;
  }
}

function isBrokerPolicy(policy: unknown): policy is AiProviderBrokerPolicy {
  return policy === 'required' || policy === 'legacy-env';
}

export async function resolveAiCredential(
  request: AiCredentialRequest,
  brokerPolicy: AiProviderBrokerPolicy,
  deps: ResolverDeps = {}
): Promise<AiCredentialResult> {
  const { provider, payerWsId, feature } = request;
  const unconfigured = () =>
    refusal(provider, 'provider_not_configured', 'contact_admin');
  if (!isBrokerPolicy(brokerPolicy)) return unconfigured();
  const workspaceKeys = request.workspaceKeys === true;
  const allowEnvironment = brokerPolicy === 'legacy-env' && !workspaceKeys;
  const broker =
    deps.broker === undefined ? getAiProviderBroker() : deps.broker;
  const environment = (): AiCredential | null => {
    const environmentKey = (deps.environmentKey ?? defaultEnvironmentKey)(
      provider
    );
    return environmentKey
      ? {
          billing: 'credits',
          keyRef: 'environment',
          ok: true,
          provider,
          providerOptions: { apiKey: environmentKey },
          source: 'environment',
        }
      : null;
  };

  if (!isBrokerBinding(broker)) {
    return allowEnvironment && broker === null
      ? (environment() ?? unconfigured())
      : unconfigured();
  }

  const group = aiFeatureGroup(feature);
  const resolution = await readResolution(
    broker,
    payerWsId,
    provider,
    group,
    workspaceKeys,
    deps.now ?? Date.now
  );
  if (!resolution) {
    return brokerPolicy !== 'legacy-env'
      ? unconfigured()
      : refusal(provider, 'provider_unavailable', 'retry');
  }

  const platform = resolution.platform;
  if (platform.state === 'unmanaged') {
    return allowEnvironment
      ? (environment() ?? unconfigured())
      : unconfigured();
  }
  const platformKeyRef =
    platform.state === 'active' && isKeyRef(platform.keyRef)
      ? platform.keyRef
      : undefined;
  if (!platformKeyRef) {
    return brokerPolicy !== 'legacy-env'
      ? unconfigured()
      : refusal(provider, 'provider_unavailable', 'retry');
  }

  const brokered = (
    source: 'workspace' | 'platform',
    keyRef: string
  ): AiCredential => ({
    billing: source === 'workspace' ? 'byok' : 'credits',
    keyRef,
    ok: true,
    provider,
    providerOptions: {
      apiKey: BROKERED_API_KEY,
      fetch: createBrokeredFetch(
        broker,
        {
          feature,
          group,
          keyRef,
          provider,
          source,
          wsId: payerWsId,
          userId: request.userId,
        },
        () => cache.delete(cacheKey(payerWsId, provider, group, workspaceKeys))
      ),
    },
    source,
  });
  const workspace = workspaceKeys ? resolution.workspace : null;
  if (workspace?.status === 'active' && isKeyRef(workspace.keyRef)) {
    return brokered('workspace', workspace.keyRef);
  }
  const workspaceFailure = workspace
    ? refusal(provider, 'provider_key_invalid', 'fix_workspace_key')
    : undefined;
  if (workspaceFailure && workspace?.allowPlatformFallback !== true)
    return workspaceFailure;

  const credential = brokered('platform', platformKeyRef);
  return workspaceFailure
    ? { ...credential, workspaceKeyIssue: workspaceFailure.refusal }
    : credential;
}
