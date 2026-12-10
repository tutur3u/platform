import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/**
 * Workspace AI provider keys (BYOK). Responses carry metadata only; a key is
 * sent once on save and never returned. Readers copy the documented fields so
 * nothing else from a response reaches a query cache.
 */
export const WORKSPACE_AI_PROVIDERS = [
  'google',
  'openai',
  'anthropic',
] as const;
export type WorkspaceAiProvider = (typeof WORKSPACE_AI_PROVIDERS)[number];

export const WORKSPACE_AI_KEY_GROUPS = [
  'mira',
  'meet',
  'chat',
  'tools',
] as const;
export type WorkspaceAiKeyGroup = (typeof WORKSPACE_AI_KEY_GROUPS)[number];

export interface WorkspaceAiProviderKey {
  provider: WorkspaceAiProvider;
  last4: string | null;
  status: 'active' | 'invalid';
  enabledGroups: WorkspaceAiKeyGroup[];
  allowPlatformFallback: boolean;
  lastValidatedAt: string | null;
  lastErrorClass: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAiProviderKeyEvent {
  id: string;
  provider: WorkspaceAiProvider;
  action: string;
  actorKind: 'user' | 'system' | 'operator';
  actorUserId: string | null;
  errorClass: string | null;
  at: string;
}

export interface WorkspaceAiProviderKeysResponse {
  /** False while BYOK is not offered on this deployment. */
  available: boolean;
  /** Whether a key can be removed here. Says nothing about what is stored. */
  removalAvailable: boolean;
  keys: WorkspaceAiProviderKey[];
  events: WorkspaceAiProviderKeyEvent[];
}

export type WorkspaceAiProviderKeyTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; errorClass: string };

/**
 * The `code` of the DELETE 404 that means no key is stored, sent only to an
 * authorized caller. Any other 404, such as a denial, proves nothing about
 * stored keys.
 */
export const WORKSPACE_AI_PROVIDER_KEY_NOT_STORED =
  'ai_provider_key_not_stored';

function oneOf<T extends string>(values: readonly T[], value: unknown) {
  return values.find((candidate) => candidate === value);
}

function text(value: unknown) {
  return typeof value === 'string' ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function normalizeWorkspaceAiProviderKey(
  value: unknown
): WorkspaceAiProviderKey | null {
  const row = record(value);
  const provider = oneOf(WORKSPACE_AI_PROVIDERS, row?.provider);
  const status = oneOf(['active', 'invalid'] as const, row?.status);
  if (!row || !provider || !status) return null;
  return {
    allowPlatformFallback: row.allowPlatformFallback !== false,
    createdAt: text(row.createdAt) ?? '',
    enabledGroups: Array.isArray(row.enabledGroups)
      ? row.enabledGroups.flatMap((group) => {
          const known = oneOf(WORKSPACE_AI_KEY_GROUPS, group);
          return known ? [known] : [];
        })
      : [],
    last4: text(row.last4)?.slice(-4) ?? null,
    lastErrorClass: text(row.lastErrorClass),
    lastValidatedAt: text(row.lastValidatedAt),
    provider,
    status,
    updatedAt: text(row.updatedAt) ?? '',
  };
}

function normalizeEvent(value: unknown): WorkspaceAiProviderKeyEvent | null {
  const row = record(value);
  const provider = oneOf(WORKSPACE_AI_PROVIDERS, row?.provider);
  const actorKind = oneOf(
    ['user', 'system', 'operator'] as const,
    row?.actorKind
  );
  if (!row || !provider || !actorKind || typeof row.id !== 'string')
    return null;
  return {
    action: text(row.action) ?? 'unknown',
    actorKind,
    actorUserId: text(row.actorUserId),
    at: text(row.at) ?? '',
    errorClass: text(row.errorClass),
    id: row.id,
    provider,
  };
}

function basePath(wsId: string) {
  return `/api/v1/workspaces/${encodePathSegment(wsId)}/ai-provider-keys`;
}

export async function listWorkspaceAiProviderKeys(
  wsId: string,
  options?: InternalApiClientOptions
): Promise<WorkspaceAiProviderKeysResponse> {
  const client = getInternalApiClient(options);
  const response = await client.json<Record<string, unknown>>(basePath(wsId), {
    cache: 'no-store',
  });
  const rows = (value: unknown) => (Array.isArray(value) ? value : []);
  return {
    available: response.available === true,
    events: rows(response.events)
      .map(normalizeEvent)
      .filter((event): event is WorkspaceAiProviderKeyEvent => event !== null),
    keys: rows(response.keys)
      .map(normalizeWorkspaceAiProviderKey)
      .filter((key): key is WorkspaceAiProviderKey => key !== null),
    removalAvailable: response.removalAvailable === true,
  };
}

export async function saveWorkspaceAiProviderKey(
  wsId: string,
  payload: { provider: WorkspaceAiProvider; apiKey: string },
  options?: InternalApiClientOptions
): Promise<{ last4: string }> {
  const client = getInternalApiClient(options);
  const response = await client.json<{ last4?: unknown }>(basePath(wsId), {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'PUT',
  });
  return { last4: text(response.last4) ?? '' };
}

export async function updateWorkspaceAiProviderKeySettings(
  wsId: string,
  provider: WorkspaceAiProvider,
  payload: {
    enabledGroups: WorkspaceAiKeyGroup[];
    allowPlatformFallback: boolean;
  },
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  await client.json(`${basePath(wsId)}/${encodePathSegment(provider)}`, {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'PATCH',
  });
}

export async function testWorkspaceAiProviderKey(
  wsId: string,
  provider: WorkspaceAiProvider,
  options?: InternalApiClientOptions
): Promise<WorkspaceAiProviderKeyTestResult> {
  const client = getInternalApiClient(options);
  const response = await client.json<Record<string, unknown>>(
    `${basePath(wsId)}/${encodePathSegment(provider)}/test`,
    { cache: 'no-store', method: 'POST' }
  );
  const latencyMs =
    typeof response.latencyMs === 'number' ? response.latencyMs : 0;
  return response.ok === true
    ? { latencyMs, ok: true }
    : {
        errorClass: text(response.errorClass) ?? 'unknown',
        latencyMs,
        ok: false,
      };
}

export async function revokeWorkspaceAiProviderKey(
  wsId: string,
  provider: WorkspaceAiProvider,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  await client.json(`${basePath(wsId)}/${encodePathSegment(provider)}`, {
    cache: 'no-store',
    method: 'DELETE',
  });
}
