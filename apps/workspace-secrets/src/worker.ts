/**
 * tuturuuu-workspace-secrets: credential-tier workspace secrets
 * (apps/docs/platform/architecture/workspace-secrets-encryption.mdx).
 *
 * There is no HTTP surface: `fetch` answers 404. Callers bind to one named
 * entrypoint, and that entrypoint fixes the caller id that selects the
 * allowlist in ./policy.ts.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import type {
  AiProviderKeyRevokeInput,
  AiProviderKeySaveInput,
  AiProviderKeyTestInput,
  AiProviderResolveInput,
  AiProviderSendFence,
  MeetLiveKeyInput,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { brokerFetch, resolveAiProvider } from './ai-provider/broker';
import {
  revokeWorkspaceAiProviderKey,
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
} from './ai-provider/manage';
import { mintMeetLiveKeyToken } from './ai-provider/meet-live';
import { createDb, type DbEnv } from './db';
import type { KekEnv } from './kek';
import {
  mutateCredential,
  type Mutation,
} from './platform-provider/admin-mutation';
import {
  listCredentials,
  listEvents,
  type RegistryEnv,
} from './platform-provider/admin-registry';
import { invalidatePlatform } from './ai-provider/platform';
import {
  AI_PROVIDERS,
  allowsWorkspaceAiProviderKeys,
  type WorkspaceAiKeyRollout,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { CallerId } from './policy';
import {
  credentialKeyStatus,
  type PutInput,
  putCredential,
  type RenameInput,
  renameCredential,
  revealCredential,
  type RevealInput,
} from './service';

export type Env = DbEnv & KekEnv & RegistryEnv & WorkspaceAiKeyRollout;

function deps(env: Env) {
  return { db: createDb(env), env };
}

abstract class CallerEntrypoint extends WorkerEntrypoint<Env> {
  protected abstract readonly caller: CallerId;

  put(input: PutInput) {
    return putCredential(deps(this.env), this.caller, input);
  }

  rename(input: RenameInput) {
    return renameCredential(deps(this.env), this.caller, input);
  }

  reveal(input: RevealInput) {
    return revealCredential(deps(this.env), this.caller, input);
  }

  keyStatus(input: { wsId: string; keyId: string }) {
    return credentialKeyStatus(deps(this.env), this.caller, input);
  }

  /** Which credential would serve a request; metadata only. */
  resolveAiProvider(input: AiProviderResolveInput) {
    return resolveAiProvider(deps(this.env), this.caller, input);
  }

  /** Forwards one provider request with the resolved key added here. */
  override fetch(request: Request) {
    return brokerFetch(deps(this.env), this.caller, request);
  }
}

const byokRefused = { status: 'forbidden' } as const;

// Revoking stays available with BYOK off, so keys can always be removed.
function revokeAsUser(env: Env, input: AiProviderKeyRevokeInput) {
  return revokeWorkspaceAiProviderKey(deps(env), {
    ...input,
    actorKind: 'user',
  });
}

export class WebSecrets extends CallerEntrypoint {
  protected readonly caller = 'web' as const;

  // Workspace provider keys: only the web BYOK handlers, which check the
  // workspace's manage_workspace_secrets permission, hold this binding.
  saveAiProviderKey(input: AiProviderKeySaveInput) {
    if (!allowsWorkspaceAiProviderKeys(this.env, input?.wsId))
      return byokRefused;
    return saveWorkspaceAiProviderKey(deps(this.env), input);
  }

  testAiProviderKey(input: AiProviderKeyTestInput) {
    if (!allowsWorkspaceAiProviderKeys(this.env, input?.wsId))
      return byokRefused;
    return testWorkspaceAiProviderKey(deps(this.env), input);
  }

  revokeAiProviderKey(input: AiProviderKeyRevokeInput) {
    return revokeAsUser(this.env, input);
  }
}

/**
 * Web's binding for removing a workspace key, which it can hold with both flags
 * off.
 * It does not extend CallerEntrypoint: revoke is its whole RPC surface, with
 * the same user-actor rule as WebSecrets.
 */
export class WebAiKeyRevocation extends WorkerEntrypoint<Env> {
  revokeAiProviderKey(input: AiProviderKeyRevokeInput) {
    return revokeAsUser(this.env, input);
  }
}

export class MeetSecrets extends CallerEntrypoint {
  protected readonly caller = 'meet' as const;

  fetchWithMeetFence(request: Request, fence: AiProviderSendFence) {
    // The dedicated RPC refuses malformed calls before the broker can send.
    if (!fence || typeof fence.check !== 'function')
      return new Response(null, { status: 400 });
    return brokerFetch(deps(this.env), this.caller, request, fence);
  }

  mintMeetLiveKeyToken(input: MeetLiveKeyInput) {
    return mintMeetLiveKeyToken(deps(this.env), input);
  }
}

export class AdminSecrets extends CallerEntrypoint {
  protected readonly caller = 'admin' as const;

  /** Operator revocation for abuse; never reads or replaces a key. */
  revokeAiProviderKey(input: AiProviderKeyRevokeInput) {
    return revokeWorkspaceAiProviderKey(deps(this.env), {
      ...input,
      actorKind: 'operator',
    });
  }
}

export class StorageSecrets extends CallerEntrypoint {
  protected readonly caller = 'storage' as const;
}

export class KeyStatusSecrets extends CallerEntrypoint {
  protected readonly caller = 'key-status' as const;
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export class PlatformProviderAdmin extends WorkerEntrypoint<Env> {
  async list(cursor: string | null) {
    try {
      return await listCredentials(this.env, cursor);
    } catch {
      throw new Error('unavailable');
    }
  }
  async events(id: string, cursor: string | null) {
    try {
      return await listEvents(this.env, id, cursor);
    } catch {
      throw new Error('unavailable');
    }
  }
  async mutate(input: Mutation) {
    const result = await mutateCredential(this.env, input);
    // This isolate drops its cached defaults at once; other isolates follow
    // within the platform authorization window.
    for (const provider of AI_PROVIDERS) invalidatePlatform(this.env, provider);
    return result;
  }
}
