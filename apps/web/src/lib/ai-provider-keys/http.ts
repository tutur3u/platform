import 'server-only';
import { invalidateAiCredentialCache } from '@tuturuuu/ai/routing/resolve';
import { WORKSPACE_AI_PROVIDER_KEY_NOT_STORED } from '@tuturuuu/internal-api/ai-provider-keys';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  AI_KEY_FEATURE_GROUPS,
  AI_PROVIDERS,
  allowsWorkspaceAiProviderKeys,
  type AiProviderKeyAdminBinding,
  isAiProvider,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { getWorkspaceSecretsBinding } from '@tuturuuu/utils/workspace-secrets/runtime';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  resolveWebAiKeyRevoker,
  resolveWebAiProviderBroker,
} from '@/lib/web-identity-abuse-guard';
import { canManageWorkspaceAiProviderKeys } from './authorization';

/**
 * Workspace AI provider keys (BYOK) at /api/v1/workspaces/:wsId/ai-provider-keys.
 * Every action needs workspace admin authority and the workspace's own
 * manage_workspace_secrets permission. The root override does not apply. Keys are
 * accepted once on save and handed straight to the secrets Worker; no
 * response, log or database row here carries one.
 */

type Action = 'list' | 'save' | 'settings' | 'test' | 'revoke';
type Params = { wsId: string; provider?: string };

const NO_STORE = { 'Cache-Control': 'no-store' };

const saveSchema = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^[!-~]{8,4096}$/u),
  provider: z.enum(AI_PROVIDERS),
});

const settingsSchema = z.object({
  allowPlatformFallback: z.boolean(),
  enabledGroups: z.array(z.enum(AI_KEY_FEATURE_GROUPS)).max(4),
});

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

function notFound() {
  return json({ error: 'not_found' }, 404);
}

function byokUnavailable() {
  return NextResponse.json(
    { error: 'byok_unavailable' },
    { status: 503, headers: { ...NO_STORE, 'Retry-After': '30' } }
  );
}

const MISSING_SCHEMA_CODES = new Set([
  'PGRST202',
  'PGRST205',
  '42P01',
  '42883',
]);

function isMissingSchema(error: unknown) {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    MISSING_SCHEMA_CODES.has(error.code)
  );
}

function adminBinding(): AiProviderKeyAdminBinding | null {
  const webBinding = resolveWebAiProviderBroker();
  const binding = (
    webBinding === undefined ? getWorkspaceSecretsBinding() : webBinding
  ) as Partial<AiProviderKeyAdminBinding> | null;
  return binding &&
    typeof binding.saveAiProviderKey === 'function' &&
    typeof binding.testAiProviderKey === 'function' &&
    typeof binding.revokeAiProviderKey === 'function'
    ? (binding as AiProviderKeyAdminBinding)
    : null;
}

interface KeyRow {
  provider: string;
  last4: string | null;
  status: string;
  enabled_groups: string[] | null;
  allow_platform_fallback: boolean;
  last_validated_at: string | null;
  last_error_class: string | null;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  id: number;
  provider: string;
  action: string;
  actor_user_id: string | null;
  actor_kind: string;
  error_class: string | null;
  at: string;
}

type KeyRpcResult<T> = PromiseLike<{ data: T | null; error: unknown }>;

interface KeyAdminRpcClient {
  rpc(
    name: 'list_workspace_ai_provider_keys',
    args: { p_ws_id: string }
  ): KeyRpcResult<KeyRow[]>;
  rpc(
    name: 'list_workspace_ai_provider_key_events',
    args: { p_limit: number; p_ws_id: string }
  ): KeyRpcResult<EventRow[]>;
  rpc(
    name: 'update_workspace_ai_provider_key_settings',
    args: {
      p_actor_user_id: string;
      p_allow_platform_fallback: boolean;
      p_enabled_groups: Array<(typeof AI_KEY_FEATURE_GROUPS)[number]>;
      p_provider: (typeof AI_PROVIDERS)[number];
      p_ws_id: string;
    }
  ): KeyRpcResult<boolean>;
}

async function createKeyAdminRpcClient(): Promise<KeyAdminRpcClient> {
  // Declare the migration's RPC signatures at the client boundary.
  return (await createAdminClient()) as unknown as KeyAdminRpcClient;
}

async function listKeys(admin: KeyAdminRpcClient, wsId: string) {
  const [keys, events] = await Promise.all([
    admin.rpc('list_workspace_ai_provider_keys', { p_ws_id: wsId }),
    admin.rpc('list_workspace_ai_provider_key_events', {
      p_limit: 30,
      p_ws_id: wsId,
    }),
  ]);
  const errors = [keys.error, events.error].filter((error) => error != null);
  if (errors.some((error) => !isMissingSchema(error)))
    throw new Error('ai_provider_keys_list_failed');
  if (errors.length) return null;
  return {
    events: (events.data ?? []).map((row) => ({
      action: row.action,
      actorKind: row.actor_kind,
      actorUserId: row.actor_user_id,
      at: row.at,
      errorClass: row.error_class,
      id: String(row.id),
      provider: row.provider,
    })),
    keys: (keys.data ?? [])
      .filter((row) => isAiProvider(row.provider))
      .map((row) => ({
        allowPlatformFallback: row.allow_platform_fallback,
        createdAt: row.created_at,
        enabledGroups: row.enabled_groups ?? [],
        lastErrorClass: row.last_error_class,
        last4: row.last4,
        lastValidatedAt: row.last_validated_at,
        provider: row.provider,
        status: row.status,
        updatedAt: row.updated_at,
      })),
  };
}

async function handle(
  request: NextRequest,
  userId: string,
  user: Parameters<typeof getPermissions>[0]['user'],
  params: Params,
  action: Action
) {
  await connection();
  const permissions = await getPermissions({
    request,
    user,
    wsId: params.wsId,
  });
  if (!permissions || !canManageWorkspaceAiProviderKeys(permissions))
    return notFound();
  const wsId = permissions.wsId;
  const binding = adminBinding();
  const workspaceAllowed = allowsWorkspaceAiProviderKeys(
    {
      AI_BYOK_ENABLED: process.env.AI_BYOK_ENABLED,
      AI_BYOK_WORKSPACE_ALLOWLIST: process.env.AI_BYOK_WORKSPACE_ALLOWLIST,
      AI_BYOK_ALLOWLIST_EXPIRES_AT: process.env.AI_BYOK_ALLOWLIST_EXPIRES_AT,
    },
    wsId
  );
  const available = binding !== null && workspaceAllowed;
  const revoker = resolveWebAiKeyRevoker();
  // From the binding alone, so it says nothing about whether a key is stored.
  const removalAvailable = revoker !== null;
  const noKeys = {
    available: false,
    events: [],
    keys: [],
    removalAvailable,
  };
  if (!workspaceAllowed && action !== 'revoke') {
    return action === 'list' ? json(noKeys) : byokUnavailable();
  }

  try {
    if (action === 'list') {
      const results = binding
        ? await listKeys(await createKeyAdminRpcClient(), wsId)
        : null;
      return json(
        results ? { available, removalAvailable, ...results } : noKeys
      );
    }

    if (action === 'save') {
      if (!available || !binding) return byokUnavailable();
      const body = saveSchema.safeParse(await request.json().catch(() => null));
      if (!body.success) return json({ error: 'invalid_request' }, 400);
      const result = await binding.saveAiProviderKey({
        actorUserId: userId,
        apiKey: body.data.apiKey,
        provider: body.data.provider,
        requestId: crypto.randomUUID(),
        wsId,
      });
      invalidateAiCredentialCache(wsId);
      if (result.status === 'ok') return json({ last4: result.last4 }, 201);
      if (result.status === 'rate_limited')
        return json({ error: 'rate_limited' }, 429);
      if (result.status === 'key_rejected') {
        return json({ error: 'key_rejected' }, 422);
      }
      if (result.status === 'provider_unavailable') {
        return json({ error: 'provider_unavailable' }, 502);
      }
      if (result.status === 'invalid')
        return json({ error: 'invalid_request' }, 400);
      return byokUnavailable();
    }

    const provider = z.enum(AI_PROVIDERS).safeParse(params.provider);
    if (!provider.success) return json({ error: 'invalid_request' }, 400);

    if (action === 'settings') {
      if (!binding) return byokUnavailable();
      const body = settingsSchema.safeParse(
        await request.json().catch(() => null)
      );
      if (!body.success) return json({ error: 'invalid_request' }, 400);
      const admin = await createKeyAdminRpcClient();
      const { data, error } = await admin.rpc(
        'update_workspace_ai_provider_key_settings',
        {
          p_actor_user_id: userId,
          p_allow_platform_fallback: body.data.allowPlatformFallback,
          p_enabled_groups: body.data.enabledGroups,
          p_provider: provider.data,
          p_ws_id: wsId,
        }
      );
      if (isMissingSchema(error)) return byokUnavailable();
      if (error) throw new Error('ai_provider_key_settings_failed');
      invalidateAiCredentialCache(wsId);
      return data === true
        ? json({ ok: true })
        : json({ error: 'not_found' }, 404);
    }

    if (action === 'test') {
      if (!available || !binding) return byokUnavailable();
      const result = await binding.testAiProviderKey({
        actorUserId: userId,
        provider: provider.data,
        wsId,
      });
      invalidateAiCredentialCache(wsId);
      if (result.status === 'ok')
        return json({ latencyMs: result.latencyMs, ok: true });
      if (result.status === 'failed') {
        return json({
          errorClass: result.errorClass,
          latencyMs: result.latencyMs,
          ok: false,
        });
      }
      if (result.status === 'not_found')
        return json({ error: 'not_found' }, 404);
      if (result.status === 'rate_limited')
        return json({ error: 'rate_limited' }, 429);
      return byokUnavailable();
    }

    // Revoke is not gated on the rollout, so a key can be removed while BYOK is
    // off. It uses only its own binding, never the general one.
    if (!revoker) return byokUnavailable();
    const result = await revoker.revokeAiProviderKey({
      actorKind: 'user',
      actorUserId: userId,
      provider: provider.data,
      wsId,
    });
    invalidateAiCredentialCache(wsId);
    if (result.status === 'ok') return json({ ok: true });
    if (result.status === 'not_found') {
      return json(
        { code: WORKSPACE_AI_PROVIDER_KEY_NOT_STORED, error: 'not_found' },
        404
      );
    }
    return byokUnavailable();
  } catch {
    // Names the action only: request bodies may hold a key.
    console.error('ai-provider-keys: request failed', { action });
    return json({ error: 'ai_provider_keys_unavailable' }, 503);
  }
}

export function aiProviderKeysRoute(action: Action) {
  const route = withSessionAuth<Params>(
    async (request, { user }, params) =>
      handle(request, user.id, user, params, action),
    { rateLimitKind: action === 'list' ? 'read' : 'mutate' }
  );
  return async (...args: Parameters<typeof route>) => {
    const response = await route(...args);
    return response.status === 401 || response.status === 403
      ? notFound()
      : response;
  };
}
