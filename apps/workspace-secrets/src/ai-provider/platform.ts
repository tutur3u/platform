/**
 * Platform provider keys for inference. One resolver per isolate caches the
 * decrypted default for 30 seconds and re-authorizes it against the registry
 * at most every 10 seconds, so a busy isolate makes one small claim query per
 * provider per window instead of one per AI request. Rotating or disabling a
 * default advances its epoch, which every isolate observes within the window.
 */
import type { AiProvider } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { type KekEnv, loadKek } from '../kek';
import {
  type RegistryEnv,
  withRegistry,
} from '../platform-provider/admin-registry';
import type { ApiKeyProvider } from '../platform-provider/config';
import {
  createPlatformCredentialResolver,
  type ProviderClaim,
  type ProviderSlot,
} from '../platform-provider/credential-resolver';

export const PLATFORM_AUTHORIZATION_WINDOW_MS = 10_000;

export type PlatformEnv = RegistryEnv & KekEnv;

export const REGISTRY_PROVIDER: Readonly<Record<AiProvider, ApiKeyProvider>> = {
  anthropic: 'anthropic',
  google: 'google_ai_studio',
  openai: 'openai',
};

export class PlatformKeyChanged extends Error {
  constructor() {
    super('platform_key_changed');
    this.name = 'PlatformKeyChanged';
  }
}

type Environment = ProviderSlot['environment'];

function environmentOf(env: RegistryEnv): Environment | null {
  const value = env.PLATFORM_PROVIDER_ENVIRONMENT;
  return value === 'development' ||
    value === 'staging' ||
    value === 'production'
    ? value
    : null;
}

async function claim(
  env: RegistryEnv,
  slot: ProviderSlot,
  expectedEpoch?: number
): Promise<ProviderClaim> {
  const row = await withRegistry(env, 'runtime', async (sql) => {
    const rows =
      await sql`select * from private.claim_platform_provider_credential(
      ${slot.provider}, ${slot.environment}, ${expectedEpoch ?? null})`;
    return rows[0];
  });
  const epoch = Number(row?.epoch ?? 0);
  const state = row?.state;
  if (state === 'active') {
    return {
      state,
      epoch,
      credentialId: String(row.credential_id),
      secretRevision: Number(row.secret_revision),
      envelope: {
        kekVersion: Number(row.kek_version),
        wrappedDek: row.wrapped_dek,
        ciphertext: row.ciphertext,
      },
    };
  }
  if (state === 'stale' || state === 'unavailable' || state === 'unmigrated') {
    return { state, epoch };
  }
  return { state: 'unavailable', epoch };
}

type Resolver = ReturnType<typeof createPlatformCredentialResolver>;

/** Isolate-scoped: the env object is stable for an isolate's lifetime. */
const resolvers = new WeakMap<object, Resolver>();
/** Last epoch each isolate saw per slot, reported as the caller's keyRef. */
const lastEpochs = new Map<string, number>();

function resolverFor(env: PlatformEnv): Resolver {
  let resolver = resolvers.get(env);
  if (!resolver) {
    resolver = createPlatformCredentialResolver({
      authorizationWindowMs: PLATFORM_AUTHORIZATION_WINDOW_MS,
      claim: async (slot, expectedEpoch) => {
        const result = await claim(env, slot, expectedEpoch);
        lastEpochs.set(`${slot.environment}:${slot.provider}`, result.epoch);
        return result;
      },
      loadKey: (version) => ({ version, bytes: loadKek(env, version) }),
      // Environment keys stay with each caller; the broker never holds them.
      readLegacy: () => null,
    });
    resolvers.set(env, resolver);
  }
  return resolver;
}

function slotFor(env: RegistryEnv, provider: AiProvider): ProviderSlot | null {
  const environment = environmentOf(env);
  if (!environment || !env.PLATFORM_PROVIDER_RUNTIME_DB?.connectionString) {
    return null;
  }
  return { environment, provider: REGISTRY_PROVIDER[provider] };
}

export function platformKeyRef(epoch: number) {
  return `platform:${epoch}`;
}

/**
 * Metadata only. `unmanaged` means callers keep their environment key: the
 * registry has no managed default for this provider, or this Worker has no
 * runtime registry binding.
 */
export async function resolvePlatform(
  env: PlatformEnv,
  provider: AiProvider
): Promise<
  | { state: 'active'; keyRef: string }
  | { state: 'unmanaged' }
  | { state: 'unavailable' }
> {
  const slot = slotFor(env, provider);
  if (!slot) return { state: 'unmanaged' };
  try {
    const epoch = await resolverFor(env).run(slot, async () => {
      return lastEpochs.get(`${slot.environment}:${slot.provider}`) ?? 0;
    });
    return { state: 'active', keyRef: platformKeyRef(epoch) };
  } catch {
    // The resolver refuses unmigrated slots because it holds no legacy key.
    try {
      const status = await claim(env, slot);
      if (status.state === 'unmigrated') return { state: 'unmanaged' };
    } catch {
      // Fall through: the registry is unreachable.
    }
    return { state: 'unavailable' };
  }
}

/**
 * Runs `operation` with the platform key whose epoch the caller resolved.
 * A different epoch means the default rotated or was disabled after the
 * caller decided its billing, so the dispatch is refused instead.
 */
export async function withPlatformKey<T>(
  env: PlatformEnv,
  provider: AiProvider,
  keyRef: string,
  operation: (apiKey: string) => Promise<T>
): Promise<T> {
  const slot = slotFor(env, provider);
  if (!slot) throw new PlatformKeyChanged();
  return resolverFor(env).run(slot, async (credential) => {
    const epoch = lastEpochs.get(`${slot.environment}:${slot.provider}`) ?? 0;
    if (platformKeyRef(epoch) !== keyRef) throw new PlatformKeyChanged();
    if (!('apiKey' in credential)) throw new PlatformKeyChanged();
    return operation(credential.apiKey);
  });
}

/** Drops this isolate's cached key, for example after the provider refused it. */
export function invalidatePlatform(env: PlatformEnv, provider: AiProvider) {
  const slot = slotFor(env, provider);
  if (slot) resolverFor(env).invalidate(slot);
}
