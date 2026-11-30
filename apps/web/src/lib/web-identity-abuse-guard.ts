import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import type { AiProviderBrokerPolicy } from '@tuturuuu/ai/routing/resolve';
import { configureAiProviderBroker } from '@tuturuuu/ai/routing/runtime';
import type { AbuseGuardBinding } from '@tuturuuu/utils/abuse-guard/client';
import { configureAbuseGuardRuntime } from '@tuturuuu/utils/abuse-guard/select';
import type { AiProviderBrokerBinding } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { WorkspaceSecretsBinding } from '@tuturuuu/utils/workspace-secrets/protocol';
import { configureWorkspaceSecretsRuntime } from '@tuturuuu/utils/workspace-secrets/runtime';

declare global {
  interface CloudflareEnv {
    ABUSE_GUARD?: AbuseGuardBinding;
    ABUSE_GUARD_FAMILIES?: string;
    ABUSE_GUARD_KEY_PEPPER?: string;
    ABUSE_GUARD_TIMEOUT_MS?: string;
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

export function webAiProviderBrokerPolicy(): AiProviderBrokerPolicy {
  return process.env.AI_BYOK_ENABLED === 'true' ? 'required' : 'legacy-env';
}

/** Reads the broker for a Web request without treating an unreadable binding as absent. */
export function resolveWebAiProviderBroker(): unknown {
  if (!isAbuseGuardWorkerService()) return undefined;
  try {
    return getCloudflareContext().env.WORKSPACE_SECRETS ?? null;
  } catch {
    return {};
  }
}

/** Key administration may bind WebSecrets while shared chat stays on legacy credentials. */
export function resolveWebChatAiProviderBroker(): unknown {
  return webAiProviderBrokerPolicy() === 'required'
    ? resolveWebAiProviderBroker()
    : null;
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
    webAiProviderBrokerPolicy() === 'required'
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
