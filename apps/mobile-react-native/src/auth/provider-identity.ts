/** The accounts of other companies that can open a Tuturuuu account. */
export type Provider = 'google' | 'apple';

export type IdentityAnswer =
  | {
      outcome: 'token';
      idToken: string;
      /** The raw value whose SHA-256 is inside `idToken`. */
      nonce: string;
      accessToken?: string;
      fullName?: string;
    }
  | { outcome: 'cancelled' | 'offline' | 'unavailable' | 'failed' };

/** Google's and Apple's own sign-in sheets. Nothing they return is stored. */
export interface ProviderIdentity {
  /** The providers this phone and this build support, in display order. */
  readonly providers: readonly Provider[];
  /** Opens the provider's sheet with a nonce used for this call only. */
  request(provider: Provider): Promise<IdentityAnswer>;
  /** Closes an open sheet where the system allows it. */
  cancel(): void;
  /** Removes what the provider's library remembers of the last account. */
  signOut(): Promise<void>;
}

/** Public OAuth client IDs. The server accepts Google tokens for these only. */
export type GoogleClientIds = { ios: string; web: string };

type SignInOptions = {
  provider: Provider;
  nonceHash: string;
  iosClientId: string;
  webClientId: string;
};

/** modules/provider-sign-in, the app's own native module. */
export interface NativeProviderSignIn {
  createNonce(): { raw: string; hash: string };
  isAvailable(options: SignInOptions): boolean;
  signIn(options: SignInOptions): Promise<Record<string, unknown>>;
  cancel(): Promise<void>;
  signOut(): Promise<void>;
}

/** At least 32 random bytes in base64url, as the server requires. */
const rawNonce = /^[\w-]{43,128}$/;
const sha256Hex = /^[0-9a-f]{64}$/;
/** The server refuses the whole sign-in for a longer name. */
const MAX_NAME_LENGTH = 100;

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

export class NativeProviderIdentity implements ProviderIdentity {
  readonly providers: readonly Provider[];

  constructor(
    /** Null in a build without the module. */
    private readonly native: NativeProviderSignIn | null,
    private readonly clientIds: GoogleClientIds
  ) {
    this.providers = (['google', 'apple'] as const).filter((provider) =>
      this.isAvailable(provider)
    );
  }

  private options(provider: Provider, nonceHash: string): SignInOptions {
    const { ios, web } = this.clientIds;
    return { provider, nonceHash, iosClientId: ios, webClientId: web };
  }

  private isAvailable(provider: Provider): boolean {
    if (!this.native) return false;
    // A token for any other client ID would be refused by the server.
    if (provider === 'google' && !this.clientIds.web) return false;
    try {
      return this.native.isAvailable(this.options(provider, ''));
    } catch {
      return false;
    }
  }

  async request(provider: Provider): Promise<IdentityAnswer> {
    if (!this.native || !this.providers.includes(provider)) {
      return { outcome: 'unavailable' };
    }
    try {
      const { raw, hash } = this.native.createNonce();
      if (!rawNonce.test(raw) || !sha256Hex.test(hash)) {
        return { outcome: 'failed' };
      }
      const answer = await this.native.signIn(this.options(provider, hash));
      return read(answer, provider, raw);
    } catch {
      // The reason can name the account, so it goes nowhere.
      return { outcome: 'failed' };
    }
  }

  cancel(): void {
    void this.native?.cancel().catch(() => undefined);
  }

  async signOut(): Promise<void> {
    await this.native?.signOut();
  }
}

function read(
  answer: Record<string, unknown>,
  provider: Provider,
  nonce: string
): IdentityAnswer {
  const { outcome, idToken, accessToken, fullName } = answer;
  switch (outcome) {
    case 'cancelled':
    case 'offline':
    case 'unavailable':
      return { outcome };
    case 'token':
      if (!filled(idToken)) return { outcome: 'failed' };
      return {
        outcome,
        idToken,
        nonce,
        ...(provider === 'google' && filled(accessToken) && { accessToken }),
        ...(provider === 'apple' &&
          filled(fullName) &&
          fullName.length <= MAX_NAME_LENGTH && { fullName }),
      };
    default:
      return { outcome: 'failed' };
  }
}
