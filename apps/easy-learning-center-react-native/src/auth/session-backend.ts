import {
  type AuthClient as AuthClientClass,
  isAuthRefreshDiscardedError,
  isAuthRetryableFetchError,
  type Session,
} from '@supabase/auth-js';
import { isRecord } from '../data/models';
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
  /**
   * Restores the stored session. One whose token was not issued to the account
   * stored with it is ended instead.
   */
  start(): Promise<void>;
  /** Every session change: sign-in, refresh, step-up and sign-out. */
  onSessionChange(listener: (session: AuthSession | null) => void): void;
  /**
   * Ends any earlier session, then opens the one from a platform refresh token.
   * Rejects, signed out, if the result is not a new session of `userId` or `wanted`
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
  /**
   * Opens a new challenge for the factor and verifies the code against it. The
   * code is not sent once `wanted` says that nobody waits for it any more.
   */
  challengeAndVerify(
    factorId: string,
    code: string,
    wanted?: () => boolean
  ): Promise<void>;
  /** Refreshes the session so the required-MFA policy is current. */
  refresh(): Promise<void>;
  /**
   * Deletes the session from the device but leaves it usable until `signOut`,
   * so that an app closed in the meantime starts signed out.
   */
  prepareSignOut(): Promise<void>;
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
  /** The account a new session must belong to, until that is known. */
  private opening: { userId: string; mixed: boolean } | null = null;
  /** The last `hydrate`, so that two never use the client's storage at once. */
  private hydrating: Promise<void> = Promise.resolve();
  /**
   * IDs of sessions that this device closed. An answer that was still on its way
   * can bring one back, which is then neither stored nor opened.
   */
  private readonly closed = new Set<unknown>();
  private readonly listeners = new Set<(s: AuthSession | null) => void>();

  constructor(
    private readonly auth: AuthClient,
    private readonly storage: SessionStorage,
    private readonly storageKey: string,
    private readonly refreshLimitMs = REFRESH_LIMIT_MS
  ) {
    storage.accepts = (value) => {
      const session = parseStored(value);
      return !session || !this.isClosed(session);
    };
  }

  get currentSession(): AuthSession | null {
    return this.session;
  }

  async start(): Promise<void> {
    // Read directly so an expired session still opens offline; the first
    // request refreshes it.
    const raw = await this.storage.getItem(this.storageKey);
    this.session = parseStored(raw);
    this.auth.onAuthStateChange((event, session) => {
      // Signing out can refresh the token first, which is not a new sign-in.
      if (this.ending) return;
      if (session && this.isClosed(session)) return;
      if (this.opening) {
        if (session && session.user.id !== this.opening.userId) {
          this.opening.mixed = true;
        }
        return;
      }
      // Reports null when its refresh is offline, which is not a sign-out.
      if (event === 'INITIAL_SESSION') return;
      // Only `hydrate` opens an account. The client has already stored this
      // session, so it has to be removed as well.
      const userId = this.session?.user.id;
      if (session && !(userId && belongsTo(session, userId))) this.discard();
      else this.set(session);
    });
    if (raw && !this.session) this.discard();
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
    const opening = { userId, mixed: false };
    this.opening = opening;
    try {
      const session = await this.exchange(refreshToken, wanted);
      const stopped = !wanted();
      const usable =
        session !== null &&
        belongsTo(session, userId) &&
        !this.isClosed(session);
      if (stopped || opening.mixed || !usable) {
        // A sign-out that began before the exchange has not seen its session.
        await this.ending?.catch(() => false);
        await this.signOut().catch(() => false);
        throw new Error(
          stopped
            ? 'The sign-in was stopped'
            : 'The session is closed or of another account'
        );
      }
      this.set(session);
    } finally {
      this.opening = null;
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
    // Unknown assurance: keep the portal closed.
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

  async challengeAndVerify(
    factorId: string,
    code: string,
    wanted: () => boolean = () => true
  ): Promise<void> {
    const challenge = await this.auth.mfa.challenge({ factorId });
    if (challenge.error) throw challenge.error;
    if (!wanted()) throw new Error('The second step was stopped');
    const { error } = await this.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code,
    });
    if (error) throw error;
  }

  async refresh(): Promise<void> {
    // The original denial stands when the refresh fails.
    await this.auth.refreshSession();
  }

  prepareSignOut(): Promise<void> {
    return this.storage.forget(this.storageKey);
  }

  signOut(): Promise<boolean> {
    this.ending ??= this.end().finally(() => {
      this.ending = null;
    });
    return this.ending;
  }

  /** Revoking can wait on the network; nothing here waits for it. */
  private discard(): void {
    void this.signOut().catch(() => undefined);
  }

  private async end(): Promise<boolean> {
    const hadSession = this.session !== null;
    if (hadSession) this.set(null);
    try {
      // Before the request, so closing the app during it stays signed out.
      await this.storage.forget(this.storageKey);
      const found = (await this.storage.getItem(this.storageKey)) !== null;
      // The client's default scope would end the parent's other devices too.
      // It reports an unreachable server instead of throwing.
      const { error } = await this.auth.signOut({ scope: 'local' });
      // Without a stored session the client asks the server nothing.
      return !error && (found || !hadSession);
    } finally {
      await this.storage.finishForgetting(this.storageKey);
    }
  }

  private isClosed(session: AuthSession): boolean {
    return this.closed.has(sessionIdOf(session));
  }

  private set(session: AuthSession | null): void {
    const before = this.session && sessionIdOf(this.session);
    if (before && !(session && sessionIdOf(session) === before)) {
      this.closed.add(before);
    }
    this.session = session;
    for (const listener of [...this.listeners]) listener(session);
  }
}

/** Stays the same when the session is renewed or completes its second step. */
const sessionIdOf = (session: AuthSession): unknown =>
  decodeClaims(session.access_token)?.session_id;

/** The token decides whose data the server returns, so both must agree. */
function belongsTo(session: AuthSession | null, userId: string): boolean {
  return (
    session?.user.id === userId &&
    decodeClaims(session.access_token)?.sub === userId
  );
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
      const session = value as unknown as AuthSession;
      if (belongsTo(session, value.user.id)) return session;
    }
  } catch {
    // Unreadable: treat as signed out.
  }
  return null;
}
