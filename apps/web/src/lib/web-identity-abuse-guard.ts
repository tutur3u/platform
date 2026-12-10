import {
  assertLegacyAiProviderAllowed,
  legacyAiProviderRefusal,
  withAiProviderBrokerPolicy,
} from '@tuturuuu/ai/routing/legacy-provider-policy';
import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import {
  type AiProviderBrokerPolicy,
  aiProviderBrokerPolicy,
} from '@tuturuuu/ai/routing/resolve';
import { configureAiProviderBroker } from '@tuturuuu/ai/routing/runtime';
import type { AbuseGuardBinding } from '@tuturuuu/utils/abuse-guard/client';
import { configureAbuseGuardRuntime } from '@tuturuuu/utils/abuse-guard/select';
import type {
  AiProviderBrokerBinding,
  AiProviderKeyAdminBinding,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { WorkspaceSecretsBinding } from '@tuturuuu/utils/workspace-secrets/protocol';
import { configureWorkspaceSecretsRuntime } from '@tuturuuu/utils/workspace-secrets/runtime';

type AiKeyRevoker = Pick<AiProviderKeyAdminBinding, 'revokeAiProviderKey'>;

declare global {
  interface CloudflareEnv {
    AI_BYOK_ENABLED?: string;
    ABUSE_GUARD?: AbuseGuardBinding;
    ABUSE_GUARD_FAMILIES?: string;
    ABUSE_GUARD_KEY_PEPPER?: string;
    ABUSE_GUARD_TIMEOUT_MS?: string;
    WORKSPACE_AI_KEY_REVOKE?: AiKeyRevoker;
    WORKSPACE_SECRETS?: WorkspaceSecretsBinding & AiProviderBrokerBinding;
  }
}

/**
 * Web Workers that bind ABUSE_GUARD: the OpenNext API identity family and the
 * vinext Workers (`web-vinext`, `web-vinext-<family>`). Other runtimes keep
 * their configured store.
 */
export function isAbuseGuardWorkerService(
  serviceName = process.env.TUTURUUU_SERVICE_NAME
) {
  return (
    serviceName === 'web-api-identity' ||
    serviceName === 'web-vinext' ||
    serviceName?.startsWith('web-vinext-') === true
  );
}

function readWebAiProviderRuntime() {
  try {
    const env = getCloudflareContext().env;
    return {
      policy: aiProviderBrokerPolicy(env.AI_BYOK_ENABLED),
      broker: env.WORKSPACE_SECRETS ?? null,
    };
  } catch {
    if (isAbuseGuardWorkerService()) {
      return { policy: 'required' as const, broker: {} };
    }
    return { policy: aiProviderBrokerPolicy(), broker: null };
  }
}

export function webAiProviderBrokerPolicy(): AiProviderBrokerPolicy {
  return readWebAiProviderRuntime().policy;
}

export function assertWebLegacyAiProviderAllowed() {
  assertLegacyAiProviderAllowed(webAiProviderBrokerPolicy());
}

export function webLegacyAiProviderRefusal() {
  return legacyAiProviderRefusal(webAiProviderBrokerPolicy());
}

export function withWebAiProviderPolicy<Args extends unknown[], Result>(
  handler: (...args: Args) => Result
): (...args: Args) => Result {
  return (...args) =>
    withAiProviderBrokerPolicy(webAiProviderBrokerPolicy(), () =>
      handler(...args)
    );
}

/** Reads the broker for a Web request without treating an unreadable binding as absent. */
export function resolveWebAiProviderBroker(): unknown {
  return readWebAiProviderRuntime().broker;
}

/** The revoke-only secrets binding; cloudflare.config.ts says when it exists. */
export function resolveWebAiKeyRevoker(): AiKeyRevoker | null {
  try {
    return getCloudflareContext().env.WORKSPACE_AI_KEY_REVOKE ?? null;
  } catch {
    return null;
  }
}

/** Key administration may bind WebSecrets while shared chat stays on legacy credentials. */
export function resolveWebChatAiProviderBroker(): unknown {
  const { policy, broker } = readWebAiProviderRuntime();
  return policy === 'required' ? broker : null;
}

/**
 * Installs the Worker's ABUSE_GUARD binding, and its WORKSPACE_SECRETS binding
 * (the WebSecrets entrypoint of tuturuuu-workspace-secrets, for credential
 * reads and writes and as the AI provider broker), in the current server
 * bundle.
 */
export function configureWebIdentityAbuseGuard() {
  if (!isAbuseGuardWorkerService()) return;

  const { env } = getCloudflareContext();
  configureWorkspaceSecretsRuntime(env.WORKSPACE_SECRETS ?? null);
  configureAiProviderBroker(
    aiProviderBrokerPolicy(env.AI_BYOK_ENABLED) === 'required'
      ? (env.WORKSPACE_SECRETS ?? null)
      : null
  );
  configureAbuseGuardRuntime(
    env.ABUSE_GUARD
      ? {
          binding: env.ABUSE_GUARD,
          families: env.ABUSE_GUARD_FAMILIES,
          pepper: env.ABUSE_GUARD_KEY_PEPPER,
          timeoutMs: env.ABUSE_GUARD_TIMEOUT_MS,
        }
      : null
  );
}
