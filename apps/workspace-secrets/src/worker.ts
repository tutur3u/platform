/**
 * tuturuuu-workspace-secrets: credential-tier workspace secrets
 * (apps/docs/platform/architecture/workspace-secrets-encryption.mdx).
 *
 * There is no HTTP surface: `fetch` answers 404. Callers bind to one named
 * entrypoint, and that entrypoint fixes the caller id that selects the
 * allowlist in ./policy.ts.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { AiProviderResolveInput } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { brokerFetch, resolveAiProvider } from './ai-provider/broker';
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
import { AI_PROVIDERS } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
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

export type Env = DbEnv & KekEnv & RegistryEnv;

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
    return resolveAiProvider({ env: this.env }, this.caller, input);
  }

  /** Forwards one provider request with the resolved key added here. */
  override fetch(request: Request) {
    return brokerFetch({ env: this.env }, this.caller, request);
  }
}

export class WebSecrets extends CallerEntrypoint {
  protected readonly caller = 'web' as const;
}

export class MeetSecrets extends CallerEntrypoint {
  protected readonly caller = 'meet' as const;
}

export class AdminSecrets extends CallerEntrypoint {
  protected readonly caller = 'admin' as const;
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
