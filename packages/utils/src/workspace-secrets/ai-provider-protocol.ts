/**
 * The AI provider broker contract of the tuturuuu-workspace-secrets Worker,
 * shared by the Worker and `@tuturuuu/ai/routing`.
 *
 * Provider keys never leave the Worker. A caller resolves which credential
 * serves a request (metadata only), then sends the provider request itself
 * through the binding's `fetch`, which adds the provider's auth header for a
 * fixed provider origin and forwards the request. The routing headers below
 * name the credential the caller resolved; the Worker refuses the request
 * when that credential changed in between, so a request is never served, or
 * billed, by a credential the caller did not account for.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { AI_BYOK_APPROVAL, normalizeAiByokCohort } from './ai-byok-approval';

export type WorkspaceAiKeyRollout = {
  AI_BYOK_ENABLED?: unknown;
  AI_BYOK_WORKSPACE_ALLOWLIST?: unknown;
  AI_BYOK_ALLOWLIST_EXPIRES_AT?: unknown;
};

const workspaceUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

// No grant outlasts the rollout approval.
export const AI_BYOK_ROLLOUT_DEADLINE = AI_BYOK_APPROVAL.expiresAt;
const rolloutDeadline = Date.parse(AI_BYOK_ROLLOUT_DEADLINE);

/**
 * Whether a workspace may use its own provider key now. The configured
 * allowlist must be exactly the approved cohort, so a configuration change
 * alone cannot admit another workspace.
 */
export function allowsWorkspaceAiProviderKeys(
  env: WorkspaceAiKeyRollout,
  workspaceId: unknown,
  now = Date.now()
) {
  if (
    env.AI_BYOK_ENABLED !== 'true' ||
    typeof env.AI_BYOK_WORKSPACE_ALLOWLIST !== 'string' ||
    typeof env.AI_BYOK_ALLOWLIST_EXPIRES_AT !== 'string' ||
    typeof workspaceId !== 'string'
  )
    return false;
  const expiresAt = Date.parse(env.AI_BYOK_ALLOWLIST_EXPIRES_AT);
  if (
    !Number.isFinite(expiresAt) ||
    expiresAt > rolloutDeadline ||
    now >= expiresAt
  )
    return false;
  const cohort = normalizeAiByokCohort(env.AI_BYOK_WORKSPACE_ALLOWLIST);
  return (
    cohort.length === AI_BYOK_APPROVAL.cohortSize &&
    cohort.every((id) => workspaceUuid.test(id)) &&
    cohort.includes(workspaceId.toLowerCase()) &&
    bytesToHex(sha256(utf8ToBytes(cohort.join(',')))) ===
      AI_BYOK_APPROVAL.cohortSha256
  );
}

export const AI_PROVIDERS = ['google', 'openai', 'anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export function isAiProvider(value: unknown): value is AiProvider {
  return AI_PROVIDERS.some((provider) => provider === value);
}

/** Fixed provider origins. Requests to any other origin are refused. */
export const AI_PROVIDER_ORIGINS: Readonly<Record<AiProvider, string>> = {
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com',
  openai: 'https://api.openai.com',
};

/** Reserved workspace secret name holding a workspace's key for a provider. */
export function workspaceAiProviderSecretName(provider: AiProvider) {
  return `AI_PROVIDER_KEY:${provider}`;
}

/**
 * Feature groups a workspace key can serve. Each AI feature key belongs to one
 * group; a workspace enables its key per group.
 */
export const AI_KEY_FEATURE_GROUPS = ['mira', 'meet', 'chat', 'tools'] as const;
export type AiKeyFeatureGroup = (typeof AI_KEY_FEATURE_GROUPS)[number];

export function isAiKeyFeatureGroup(
  value: unknown
): value is AiKeyFeatureGroup {
  return AI_KEY_FEATURE_GROUPS.some((group) => group === value);
}

/**
 * - `workspace`: the payer workspace's own key (BYOK); no AI credits.
 * - `platform`: the platform's managed default for the provider; AI credits.
 * - `environment`: the caller's own environment key, used while the platform
 *   provider is not yet managed in the registry; AI credits.
 */
export type AiCredentialSource = 'workspace' | 'platform' | 'environment';

export const AI_PROVIDER_REFUSAL_CODES = [
  'provider_not_configured',
  'provider_key_invalid',
  'provider_unavailable',
] as const;
export type AiProviderRefusalCode = (typeof AI_PROVIDER_REFUSAL_CODES)[number];

export interface AiProviderResolveInput {
  wsId: string;
  provider: AiProvider;
  group: AiKeyFeatureGroup;
  workspaceKeys?: boolean;
}

/** The platform registry's credential decision, without key material. */
export interface AiProviderResolution {
  /** Returned when the caller opts into workspace keys. */
  workspace?: {
    keyRef: string;
    allowPlatformFallback: boolean;
    status: 'active' | 'invalid';
  } | null;
  platform:
    | { state: 'active'; keyRef: string }
    | { state: 'unmanaged' }
    | { state: 'unavailable' };
}

/** Headers carried on a broker `fetch`. The Worker strips them before forwarding. */
export const AI_BROKER_HEADERS = {
  actor: 'x-tuturuuu-ai-actor',
  feature: 'x-tuturuuu-ai-feature',
  group: 'x-tuturuuu-ai-group',
  keyRef: 'x-tuturuuu-ai-key-ref',
  provider: 'x-tuturuuu-ai-provider',
  source: 'x-tuturuuu-ai-source',
  wsId: 'x-tuturuuu-ai-ws',
} as const;

/** Response header the Worker sets on its own refusals (never on provider responses). */
export const AI_BROKER_REFUSAL_HEADER = 'x-tuturuuu-ai-refusal';

/** Broker-owned disposition of a failed request when status alone is ambiguous. */
export const AI_BROKER_DISPATCH_HEADER = 'x-tuturuuu-ai-dispatch';
export type AiBrokerDispatch = 'not_sent' | 'rejected_no_charge' | 'uncertain';

/**
 * Provider docs identify 400 validation/precondition and 401/403
 * authentication/permission failures as request admission rejections.
 * The status alone cannot prove a rate-limited request was free of charge.
 * https://aistudio.google.com/docs/api-errors#api-error-codes
 * https://developers.openai.com/api/docs/guides/error-codes
 * https://platform.claude.com/docs/en/api/errors#http-errors
 */
export function isAiProviderRequestRejection(status: number): boolean {
  return status === 400 || status === 401 || status === 403;
}

/**
 * Codes the Worker answers instead of forwarding: the resolved credential
 * changed (`key_changed`), the request names a disallowed origin or path
 * (`invalid_request`), or the credential is unusable now.
 */
export type AiBrokerRefusal =
  | 'key_changed'
  | 'fence_refused'
  | 'invalid_request'
  | 'forbidden'
  | AiProviderRefusalCode;

export interface AiProviderKeySaveInput {
  wsId: string;
  provider: AiProvider;
  apiKey: string;
  actorUserId: string;
  requestId: string;
}

export type AiProviderKeyErrorClass =
  | 'auth'
  | 'quota'
  | 'rate_limited'
  | 'unavailable'
  | 'unknown';

export type AiProviderKeySaveResult =
  | { status: 'ok'; last4: string; keyRef: string }
  | { status: 'key_rejected'; errorClass: AiProviderKeyErrorClass }
  | { status: 'rate_limited' }
  | { status: 'provider_unavailable' }
  | { status: 'invalid' }
  | { status: 'forbidden' }
  | { status: 'unavailable' };

export interface AiProviderKeyTestInput {
  wsId: string;
  provider: AiProvider;
  actorUserId: string;
}

export type AiProviderKeyTestResult =
  | { status: 'ok'; latencyMs: number }
  | { status: 'failed'; errorClass: AiProviderKeyErrorClass; latencyMs: number }
  | { status: 'not_found' }
  | { status: 'rate_limited' }
  | { status: 'invalid' }
  | { status: 'forbidden' }
  | { status: 'unavailable' };

export interface AiProviderKeyRevokeInput {
  wsId: string;
  provider: AiProvider;
  actorUserId: string;
  actorKind: 'user' | 'operator';
}

export type AiProviderKeyRevokeResult =
  | { status: 'ok' }
  | { status: 'not_found' }
  | { status: 'invalid' }
  | { status: 'forbidden' }
  | { status: 'unavailable' };

/** A Meet room lease rechecked by the broker immediately before provider transport. */
export type AiProviderSendFence = {
  deadline: number;
  check: () => Promise<boolean>;
};

/** Internal fetch option consumed by the credential adapter, never an HTTP header. */
export type AiProviderFetchInit = RequestInit & {
  providerSendFence?: AiProviderSendFence;
};

/** The broker methods on a caller's service binding. */
export interface AiProviderBrokerBinding {
  resolveAiProvider(
    input: AiProviderResolveInput
  ): Promise<
    | { status: 'ok'; resolution: AiProviderResolution }
    | { status: 'invalid' | 'forbidden' | 'unavailable' }
  >;
  fetch(request: Request): Promise<Response>;
  fetchWithMeetFence?(
    request: Request,
    fence: AiProviderSendFence
  ): Promise<Response>;
}

export type MeetLiveKeyInput = {
  wsId: string;
  actorId: string;
  keyRef: string;
  /** Older callers omit source for workspace-key sessions. */
  source?: 'workspace' | 'platform';
  feature: 'meet_live_private' | 'meet_room_voice';
};

export type MeetLiveKeyMintResult =
  | { status: 'ok'; token: string }
  | { status: 'key_changed' | 'rate_limited' | 'unavailable' };

export interface MeetAiProviderBrokerBinding extends AiProviderBrokerBinding {
  mintMeetLiveKeyToken(input: MeetLiveKeyInput): Promise<MeetLiveKeyMintResult>;
}

export const MEET_GEMINI_LIVE_MODEL = 'gemini-3.1-flash-live-preview';

/** The BYOK management methods, bound only for the web BYOK handlers. */
export interface AiProviderKeyAdminBinding {
  saveAiProviderKey(
    input: AiProviderKeySaveInput
  ): Promise<AiProviderKeySaveResult>;
  testAiProviderKey(
    input: AiProviderKeyTestInput
  ): Promise<AiProviderKeyTestResult>;
  revokeAiProviderKey(
    input: AiProviderKeyRevokeInput
  ): Promise<AiProviderKeyRevokeResult>;
}
