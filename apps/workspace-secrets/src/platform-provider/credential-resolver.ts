import {
  openPlatformCredential,
  type PlatformCredentialBinding,
  type PlatformCredentialEnvelope,
  type PlatformCredentialKey,
} from '@tuturuuu/vault-crypto';
import {
  type CredentialProvider,
  googleOAuthTokenUrl,
  parseProviderCredential,
  type ProviderCredential,
} from './config';

export type ProviderSlot = {
  provider: CredentialProvider;
  environment: PlatformCredentialBinding['environment'];
};

type ActiveClaim = {
  state: 'active';
  epoch: number;
  credentialId: string;
  secretRevision: number;
  envelope: PlatformCredentialEnvelope;
};

export type ProviderClaim =
  | ActiveClaim
  | { state: 'stale' | 'unavailable' | 'unmigrated'; epoch: number };

type ResolverDependencies = {
  claim(slot: ProviderSlot, expectedEpoch?: number): Promise<ProviderClaim>;
  loadKey(version: number): PlatformCredentialKey;
  readLegacy(slot: ProviderSlot): unknown;
  now?: () => number;
  /**
   * How long one authoritative claim authorizes cached plaintext for later
   * dispatches in this isolate. Zero claims on every dispatch. A rotate or
   * disable reaches every isolate within this window, and at once in the
   * isolate that ran it (`invalidate`).
   */
  authorizationWindowMs?: number;
};

type CacheEntry = {
  identity: string;
  epoch: number;
  plaintext: Uint8Array;
  expiresAt: number;
  authorizedAt: number;
};

const cacheLifetimeMs = 30_000;
const decoder = new TextDecoder('utf-8', { fatal: true });

export class PlatformCredentialUnavailable extends Error {
  constructor() {
    super('Platform AI provider credential unavailable');
    this.name = 'PlatformCredentialUnavailable';
  }
}

export function parseStoredCredential(
  plaintext: Uint8Array,
  expectedProvider: CredentialProvider
): ProviderCredential {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new PlatformCredentialUnavailable();
  }
  const credential = parseProviderCredential(
    value?.provider === 'google_vertex'
      ? {
          provider: value.provider,
          projectId: value.projectId,
          location: value.location,
          serviceAccount: {
            type: 'service_account',
            project_id: value.projectId,
            token_uri: googleOAuthTokenUrl,
            client_email: value.serviceAccountEmail,
            private_key: value.privateKey,
          },
        }
      : value
  );
  if (credential?.provider !== expectedProvider) {
    throw new PlatformCredentialUnavailable();
  }
  return credential;
}

function claimIdentity(claim: ActiveClaim) {
  return `${claim.epoch}:${claim.credentialId}:${claim.secretRevision}:${claim.envelope.kekVersion}`;
}

export function createPlatformCredentialResolver(deps: ResolverDependencies) {
  const entries = new Map<string, CacheEntry>();
  const latestEpochs = new Map<string, number>();
  const loading = new Map<
    string,
    { identity: string; result: Promise<CacheEntry> }
  >();
  const now = deps.now ?? Date.now;
  const authorizationWindowMs = Math.min(
    Math.max(deps.authorizationWindowMs ?? 0, 0),
    cacheLifetimeMs
  );

  function evict(key: string, entry: CacheEntry | undefined) {
    if (!entry || entries.get(key) !== entry) return;
    entries.delete(key);
    entry.plaintext.fill(0);
  }

  function parseEntry(
    key: string,
    entry: CacheEntry,
    provider: CredentialProvider
  ) {
    try {
      return parseStoredCredential(entry.plaintext, provider);
    } catch {
      evict(key, entry);
      throw new PlatformCredentialUnavailable();
    }
  }

  async function readClaim(slot: ProviderSlot, expectedEpoch?: number) {
    try {
      return await deps.claim(slot, expectedEpoch);
    } catch {
      throw new PlatformCredentialUnavailable();
    }
  }

  async function fill(slot: ProviderSlot, claim: ActiveClaim) {
    let key: PlatformCredentialKey | undefined;
    try {
      key = deps.loadKey(claim.envelope.kekVersion);
      const plaintext = await openPlatformCredential(
        key,
        {
          provider: slot.provider,
          environment: slot.environment,
          credentialId: claim.credentialId,
          secretRevision: claim.secretRevision,
        },
        claim.envelope
      );
      return {
        identity: claimIdentity(claim),
        epoch: claim.epoch,
        plaintext,
        expiresAt: now() + cacheLifetimeMs,
        authorizedAt: now(),
      };
    } catch {
      throw new PlatformCredentialUnavailable();
    } finally {
      key?.bytes.fill(0);
    }
  }

  return {
    /** Drops this isolate's cached credential and authorization for a slot. */
    invalidate(slot: ProviderSlot) {
      const cacheKey = `${slot.environment}:${slot.provider}`;
      loading.delete(cacheKey);
      evict(cacheKey, entries.get(cacheKey));
    },
    /**
     * The operation stays inside the broker. An authoritative claim no older
     * than the authorization window authorizes each use before cached
     * plaintext can participate in provider dispatch.
     */
    async run<T>(
      slot: ProviderSlot,
      operation: (credential: ProviderCredential) => Promise<T>
    ): Promise<T> {
      const cacheKey = `${slot.environment}:${slot.provider}`;
      const previous = entries.get(cacheKey);
      if (previous && previous.expiresAt <= now()) evict(cacheKey, previous);
      const cached = entries.get(cacheKey);
      if (
        cached &&
        authorizationWindowMs > 0 &&
        now() - cached.authorizedAt < authorizationWindowMs &&
        cached.epoch === latestEpochs.get(cacheKey)
      ) {
        return operation(parseEntry(cacheKey, cached, slot.provider));
      }
      let claim = await readClaim(slot, cached?.epoch);
      if (claim.state === 'stale') {
        latestEpochs.set(
          cacheKey,
          Math.max(latestEpochs.get(cacheKey) ?? 0, claim.epoch)
        );
        evict(cacheKey, cached);
        claim = await readClaim(slot);
      }
      if (claim.epoch < (latestEpochs.get(cacheKey) ?? 0)) {
        throw new PlatformCredentialUnavailable();
      }
      latestEpochs.set(cacheKey, claim.epoch);
      if (claim.state !== 'active') {
        loading.delete(cacheKey);
        evict(cacheKey, entries.get(cacheKey));
      }
      if (claim.state === 'unmigrated') {
        let fallback: ProviderCredential | null;
        try {
          fallback = parseProviderCredential(deps.readLegacy(slot));
        } catch {
          throw new PlatformCredentialUnavailable();
        }
        if (fallback?.provider !== slot.provider) {
          throw new PlatformCredentialUnavailable();
        }
        return operation(fallback);
      }
      if (claim.state !== 'active') {
        throw new PlatformCredentialUnavailable();
      }
      const identity = claimIdentity(claim);
      const current = entries.get(cacheKey);
      if (current?.identity === identity && current.expiresAt > now()) {
        current.authorizedAt = now();
        return operation(parseEntry(cacheKey, current, slot.provider));
      }
      evict(cacheKey, current);
      let flight = loading.get(cacheKey);
      if (flight?.identity !== identity) {
        const result = fill(slot, claim).then((entry) => {
          if (
            latestEpochs.get(cacheKey) !== entry.epoch ||
            loading.get(cacheKey)?.identity !== entry.identity
          ) {
            entry.plaintext.fill(0);
            throw new PlatformCredentialUnavailable();
          }
          evict(cacheKey, entries.get(cacheKey));
          entries.set(cacheKey, entry);
          return entry;
        });
        flight = { identity, result };
        loading.set(cacheKey, flight);
      }
      try {
        const entry = await flight.result;
        if (
          entries.get(cacheKey) !== entry ||
          latestEpochs.get(cacheKey) !== entry.epoch
        ) {
          throw new PlatformCredentialUnavailable();
        }
        return operation(parseEntry(cacheKey, entry, slot.provider));
      } finally {
        if (loading.get(cacheKey) === flight) loading.delete(cacheKey);
      }
    },
  };
}
