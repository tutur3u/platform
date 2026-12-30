import {
  type AuthClient as AuthClientClass,
  isAuthRefreshDiscardedError,
  isAuthRetryableFetchError,
  type Session,
} from '@supabase/auth-js';
import { isRecord } from '../logic/shared/json';
import { OfflineError } from '../data/request';
import { decodeClaims } from './jwt';
import { requiresAccountMfa } from './required-mfa-policy';
import type { SessionStorage } from './session-storage';

/** auth-js exports the class as a value only. */
type AuthClient = InstanceType<typeof AuthClientClass>;

/** The parts of a session the sign-in rules read. */
export type AuthSession = {
  access_token: string;
  user: Pick<Session['user'], 'id' | 'email' | 'app_metadata' | 'factors'>;
  expires_at?: number;
};

/**
 * The Supabase session operations sign-in needs, behind one seam so the
 * sign-in and second-step rules are testable without a live project. Failed
 * calls reject with the Supabase auth error.
 */
export interface SessionBackend {
  readonly currentSession: AuthSession | null;
  /** Restores the stored session. */
  start(): Promise<void>;
  /** Every session change: sign-in, refresh, step-up and sign-out. */
  onSessionChange(listener: (session: AuthSession | null) => void): void;
  /**
   * Ends any earlier session, then opens the one from a platform refresh token.
   * Rejects, signed out, if the result is not `userId`'s session or `wanted`
   * says that nobody waits for it any more.
   */
  hydrate(
    refreshToken: string,
    userId: string,
    wanted?: () => boolean
  ): Promise<void>;
  /**
   * The current access token, refreshed when expired; null once the session
   * can't be refreshed. Throws OfflineError, keeping the session, if the
   * refresh can't be reached within `limitMs`.
   */
  freshAccessToken(limitMs?: number): Promise<string | null>;
  /**
   * Whether the session still needs an authenticator step: the account
   * requires MFA by policy, or it has a verified factor and is at aal1.
   */
  needsSecondFactor(session: AuthSession): boolean;
  /** IDs of the account's verified authenticator-app (TOTP) factors. */
  verifiedTotpFactorIds(): Promise<string[]>;
  /** Opens a new challenge for the factor and verifies the code against it. */
  challengeAndVerify(factorId: string, code: string): Promise<void>;
  /** Refreshes the session so the required-MFA policy is current. */
  refresh(): Promise<void>;
  /**
   * Clears this device's session at once, then revokes it. False when the
   * server did not confirm, so the session may still be valid there.
   */
  signOut(): Promise<boolean>;
}

const EXPIRY_MARGIN_SECONDS = 30;
/** The client retries an unreachable refresh for far longer than this. */
const REFRESH_LIMIT_MS = 10_000;

export class SupabaseSessionBackend implements SessionBackend {
  private session: AuthSession | null = null;
  /** The sign-out in progress, which removes whatever session is stored. */
  private ending: Promise<boolean> | null = null;
  /** While a new session is not yet known to be the right account's. */
  private opening = false;
  /** The last `hydrate`, so that two never use the client's storage at once. */
  private hydrating: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(s: AuthSession | null) => void>();

  constructor(
    private readonly auth: AuthClient,
    private readonly storage: SessionStorage,
    private readonly storageKey: string,
    private readonly refreshLimitMs = REFRESH_LIMIT_MS
  ) {}

  get currentSession(): AuthSession | null {
    return this.session;
  }

  async start(): Promise<void> {
    // Read directly so an expired session still opens offline; the first
    // request refreshes it.
    this.session = parseStored(await this.storage.getItem(this.storageKey));
    this.auth.onAuthStateChange((event, session) => {
      // Signing out can refresh the token first, which is not a new sign-in.
      if (this.ending || this.opening) return;
      // Reports null when its refresh is offline, which is not a sign-out.
      if (event !== 'INITIAL_SESSION') this.set(session);
    });
  }

  onSessionChange(listener: (session: AuthSession | null) => void): void {
    this.listeners.add(listener);
  }

  hydrate(
    refreshToken: string,
    userId: string,
    wanted: () => boolean = () => true
  ): Promise<void> {
    const opened = this.hydrating.then(() =>
      this.openSession(refreshToken, userId, wanted)
    );
    this.hydrating = opened.catch(() => undefined);
    return opened;
  }

  private async openSession(
    refreshToken: string,
    userId: string,
    wanted: () => boolean
  ): Promise<void> {
    if (!wanted()) throw new Error('The sign-in was stopped');
    // Signing out waits for a renewal of the earlier session. A sign-out still
    // in progress would remove the new one.
    if (this.session || this.ending) await this.signOut().catch(() => false);
    this.opening = true;
    try {
      const session = await this.exchange(refreshToken, wanted);
      const stopped = !wanted();
      if (stopped || session?.user.id !== userId) {
        // A sign-out that began before the exchange has not seen its session.
        await this.ending?.catch(() => false);
        await this.signOut().catch(() => false);
        throw new Error(
          stopped
            ? 'The sign-in was stopped'
            : 'The session belongs to another account'
        );
      }
      this.set(session);
    } finally {
      this.opening = false;
    }
  }

  private async exchange(refreshToken: string, wanted: () => boolean) {
    const refresh = () =>
      this.auth.refreshSession({ refresh_token: refreshToken });
    let { data, error } = await refresh();
    // The answer to the earlier session's renewal, dropped by its sign-out.
    if (isAuthRefreshDiscardedError(error) && wanted()) {
      ({ data, error } = await refresh());
    }
    if (error) throw error;
    return data.session;
  }

  async freshAccessToken(
    limitMs = this.refreshLimitMs
  ): Promise<string | null> {
    const session = this.session;
    if (!session) return null;
    const expiresAt = session.expires_at ?? 0;
    if (expiresAt - EXPIRY_MARGIN_SECONDS > Date.now() / 1000) {
      return session.access_token;
    }
    const { data, error } = await this.boundedRefresh(limitMs);
    if (isAuthRetryableFetchError(error)) throw new OfflineError();
    return error ? null : (data.session?.access_token ?? null);
  }

  /**
   * Joins a refresh the client already started, or starts one. Gives up
   * waiting after the limit; the refresh itself carries on.
   */
  private async boundedRefresh(limitMs: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OfflineError()), limitMs);
    });
    try {
      return await Promise.race([this.auth.getSession(), limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  needsSecondFactor(session: AuthSession): boolean {
    if (requiresAccountMfa(session)) return true;
    const claims = decodeClaims(session.access_token);
    // Unknown assurance: keep the app closed.
    if (!claims) return true;
    const enrolled = session.user.factors?.some(
      (factor) => factor.status === 'verified'
    );
    return Boolean(enrolled) && claims.aal !== 'aal2';
  }

  async verifiedTotpFactorIds(): Promise<string[]> {
    // Every refresh returns the account with its factors, so no extra request.
    return (this.session?.user.factors ?? [])
      .filter(
        ({ status, factor_type }) =>
          status === 'verified' && factor_type === 'totp'
      )
      .map(({ id }) => id);
  }

  async challengeAndVerify(factorId: string, code: string): Promise<void> {
    const { error } = await this.auth.mfa.challengeAndVerify({
      factorId,
      code,
    });
    if (error) throw error;
  }

  async refresh(): Promise<void> {
    // The original denial stands when the refresh fails.
    await this.auth.refreshSession();
  }

  signOut(): Promise<boolean> {
    this.ending ??= this.end().finally(() => {
      this.ending = null;
    });
    return this.ending;
  }

  private async end(): Promise<boolean> {
    const hadSession = this.session !== null;
    if (hadSession) this.set(null);
    try {
      // Before the request, so closing the app during it stays signed out.
      await this.storage.forget(this.storageKey);
      const found = (await this.storage.getItem(this.storageKey)) !== null;
      // The client's default scope would end the person's other devices too.
      // It reports an unreachable server instead of throwing.
      const { error } = await this.auth.signOut({ scope: 'local' });
      // Without a stored session the client asks the server nothing.
      return !error && (found || !hadSession);
    } finally {
      await this.storage.finishForgetting(this.storageKey);
    }
  }

  private set(session: AuthSession | null): void {
    this.session = session;
    for (const listener of [...this.listeners]) listener(session);
  }
}

function parseStored(raw: string | null): AuthSession | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      isRecord(value) &&
      typeof value.access_token === 'string' &&
      typeof value.refresh_token === 'string' &&
      isRecord(value.user) &&
      typeof value.user.id === 'string'
    ) {
      return value as unknown as AuthSession;
    }
  } catch {
    // Unreadable: treat as signed out.
  }
  return null;
}
