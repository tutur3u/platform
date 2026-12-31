import { isAuthError, isAuthRetryableFetchError } from '@supabase/auth-js';
import { isRecord } from '../logic/shared/json';
import {
  type Fetch,
  OfflineError,
  type RawResponse,
  send,
} from '../data/request';
import {
  type AuthFailure,
  type AuthResult,
  decode,
  failed,
  ok,
  retryAfterSeconds,
} from './auth-result';
import { decodeClaims } from './jwt';
import type { Provider, ProviderIdentity } from './provider-identity';
import { mapProviderResponse } from './provider-response';
import type { RevokeSession } from './revoke-session';
import type { AuthSession, SessionBackend } from './session-backend';

export type { AuthFailure, AuthResult } from './auth-result';

/** The signed-in person. */
export type AccountUser = { id: string; email: string | null };

/** Runs before the first screen, so it is short. */
const STARTUP_REFRESH_MS = 5_000;

/** Native Tuturuuu sign-in, as used by apps/mobile. */
export interface AuthService {
  /**
   * The person whose session is complete. Null while a second step is
   * pending, so the app never opens on a partial session.
   */
  readonly currentUser: AccountUser | null;
  /** Email of the account waiting for its second step, if any. */
  readonly pendingSecondFactorEmail: string | null;
  start(): Promise<void>;
  onUserChange(listener: (user: AccountUser | null) => void): void;
  /**
   * Current access token for Bearer requests, refreshed when expired. Null
   * means the session is gone or incomplete. Throws OfflineError when an
   * expired session could not be refreshed for network reasons.
   */
  accessToken(): Promise<string | null>;
  /**
   * Call this before anything that a sign-in waits for, such as the security
   * check. It ends a stored session that is not open, so the renewal of that
   * session cannot open its account in the meantime.
   */
  beginSignIn(): void;
  /**
   * `captchaToken` is a single-use security check token. Each attempt needs a
   * fresh one; tokens are never cached or reused.
   */
  passwordLogin(
    email: string,
    password: string,
    captchaToken?: string | null
  ): Promise<AuthResult>;
  /**
   * Signs in with the provider's own sheet. `cancelled` when the person closed
   * it, or when a cancel, a sign-out or another sign-in came first: an answer
   * that arrives after that opens nothing.
   */
  providerLogin(provider: Provider): Promise<AuthResult>;
  /** Stops a running provider sign-in. Does nothing without one. */
  cancelProviderLogin(): void;
  /** Verifies an authenticator code against a fresh challenge. */
  verifySecondFactor(code: string): Promise<AuthResult>;
  /**
   * Abandons a pending second step and revokes the partial session. Returns
   * the same as `signOut`.
   */
  cancelSecondFactor(): Promise<boolean>;
  /**
   * False when the server could not be asked to end the session; one it no
   * longer accepts counts as ended. Rejects when the device kept the session.
   */
  signOut(): Promise<boolean>;
}

/** The existing mobile sign-in endpoint on the platform origin. */
export const PASSWORD_LOGIN_PATH = '/api/v1/auth/password-login';
export const PROVIDER_LOGIN_PATH = '/api/v1/auth/mobile/provider-login';

/**
 * Calls the platform auth API with `client: mobile`, then hydrates the
 * Supabase session from the returned refresh token.
 */
export class TuturuuuAuthService implements AuthService {
  /** From a successful primary sign-in until its session is complete. */
  private signingIn = false;
  /**
   * Bumped by every sign-in, cancel and sign-out. A sign-in whose number is no
   * longer the current one must not open a session.
   */
  private attempt = 0;
  private providerRunning = false;

  constructor(
    private readonly options: {
      session: SessionBackend;
      apiBase: string;
      locale: 'en' | 'vi';
      fetch: Fetch;
      identity: ProviderIdentity;
      revoke: RevokeSession;
    }
  ) {}

  private get session(): SessionBackend {
    return this.options.session;
  }

  private completeUser(session: AuthSession | null): AccountUser | null {
    if (!session || this.session.needsSecondFactor(session)) return null;
    return { id: session.user.id, email: session.user.email ?? null };
  }

  get currentUser(): AccountUser | null {
    return this.completeUser(this.session.currentSession);
  }

  get pendingSecondFactorEmail(): string | null {
    const session = this.session.currentSession;
    if (!session || !this.session.needsSecondFactor(session)) return null;
    return session.user.email ?? null;
  }

  /**
   * Restores the session, ending one left waiting for its second step (for
   * example, the app was closed during it). The person starts again.
   *
   * An expired session always looks incomplete under the required-MFA policy,
   * so it is refreshed before that verdict counts. If the server cannot be
   * reached the session is kept, and `currentUser` stays null until a refresh
   * proves the session complete.
   */
  async start(): Promise<void> {
    // A renewal can also show that the account now needs a second step. Outside
    // a sign-in nobody is there to complete it, so the session ends.
    this.session.onSessionChange((session) => {
      if (!session) return;
      if (!this.session.needsSecondFactor(session)) this.signingIn = false;
      else if (!this.signingIn) this.discard();
    });
    await this.session.start();
    if (!this.stillPending()) return;
    const { attempt } = this;
    try {
      await this.session.freshAccessToken(STARTUP_REFRESH_MS);
    } catch (error) {
      if (error instanceof OfflineError) return;
      throw error;
    }
    // A sign-in or sign-out in the meantime has dealt with this session.
    if (attempt === this.attempt && this.stillPending()) this.discard();
  }

  /** Revoking can wait on the network; the screen does not. */
  private discard(): void {
    void this.signOut().catch(() => undefined);
  }

  onUserChange(listener: (user: AccountUser | null) => void): void {
    this.session.onSessionChange((session) =>
      listener(this.completeUser(session))
    );
  }

  async accessToken(): Promise<string | null> {
    // Refresh first: the required-MFA policy rejects every expired token, and
    // the refreshed session carries the current policy.
    if ((await this.session.freshAccessToken()) === null) return null;
    // A partial session never reaches the API. The token returned is
    // the one that was checked.
    const session = this.session.currentSession;
    if (!session || this.session.needsSecondFactor(session)) return null;
    return session.access_token;
  }

  async passwordLogin(
    email: string,
    password: string,
    captchaToken?: string | null
  ): Promise<AuthResult> {
    const attempt = this.beginSignIn();
    const { response, result } = await this.post(
      PASSWORD_LOGIN_PATH,
      {
        client: 'mobile',
        email,
        password,
        ...(captchaToken && { captchaToken }),
      },
      mapAuthResponse
    );
    if (result.status !== 'ok') return result;
    return this.openAnswer(attempt, response, 'invalidCredentials');
  }

  async providerLogin(provider: Provider): Promise<AuthResult> {
    // The provider's sheet is already open, or its answer is being checked.
    if (this.providerRunning) return cancelled;
    const attempt = this.beginSignIn();
    this.providerRunning = true;
    try {
      const result = await this.runProviderLogin(provider, attempt);
      return attempt === this.attempt ? result : cancelled;
    } finally {
      // After a cancel, a newer attempt can be the running one.
      if (attempt === this.attempt) this.providerRunning = false;
    }
  }

  cancelProviderLogin(): void {
    // Once the session is complete there is nothing left to stop.
    if (!this.providerRunning || this.currentUser) return;
    this.begin();
    // The session may just have opened and wait for its second step.
    if (this.stillPending()) void this.session.signOut().catch(() => undefined);
  }

  /** Makes every earlier sign-in stale. */
  private begin(): number {
    if (this.providerRunning) this.options.identity.cancel();
    this.providerRunning = false;
    this.signingIn = false;
    return ++this.attempt;
  }

  /**
   * A stored session that is not open, because it expired or lacks its second
   * step, ends now: its renewal must not open that account during the sign-in
   * or after a failed one. `hydrate` waits for this.
   */
  beginSignIn(): number {
    const attempt = this.begin();
    if (this.stillPending()) void this.session.signOut().catch(() => undefined);
    return attempt;
  }

  private async runProviderLogin(
    provider: Provider,
    attempt: number
  ): Promise<AuthResult> {
    const answer = await this.options.identity.request(provider);
    if (attempt !== this.attempt) return cancelled;
    if (answer.outcome !== 'token') {
      return answer.outcome === 'cancelled'
        ? cancelled
        : failed(identityFailures[answer.outcome]);
    }
    const { idToken, nonce, accessToken, fullName } = answer;
    const { response, result } = await this.post(
      PROVIDER_LOGIN_PATH,
      {
        provider,
        idToken,
        nonce,
        // The server needs it only to check an ID token that is tied to it.
        ...(accessToken && decodeClaims(idToken)?.at_hash
          ? { accessToken }
          : {}),
        ...(fullName && { fullName }),
      },
      mapProviderResponse
    );
    if (result.status !== 'ok') return result;
    return this.openAnswer(attempt, response, 'providerRejected');
  }

  /**
   * Opens the session in a sign-in answer. If the attempt is stale, the session
   * ends at the server instead.
   */
  private async openAnswer(
    attempt: number,
    response: RawResponse | null,
    refused: AuthFailure
  ): Promise<AuthResult> {
    const { session } = decode(response?.body ?? '');
    const { refresh_token: refreshToken, access_token: accessToken } = isRecord(
      session
    )
      ? session
      : {};
    if (attempt !== this.attempt) return this.abandon(accessToken);
    const userId =
      typeof accessToken === 'string' ? decodeClaims(accessToken)?.sub : null;
    if (
      typeof refreshToken !== 'string' ||
      !refreshToken ||
      typeof userId !== 'string' ||
      !userId
    ) {
      return failed('unknown');
    }
    this.signingIn = true;
    const opened = await this.open(attempt, refreshToken, userId, refused);
    if (attempt !== this.attempt) return this.abandon(accessToken);
    if (opened.status !== 'secondFactor') this.signingIn = false;
    return opened;
  }

  /**
   * Ends a session nobody waits for, in the background and with one try. The
   * result is the same if the server cannot be asked. Never ends the open one.
   */
  private abandon(accessToken: unknown): AuthResult {
    const open = this.session.currentSession;
    if (
      typeof accessToken === 'string' &&
      accessToken &&
      !(open && sessionId(open.access_token) === sessionId(accessToken))
    ) {
      void this.options.revoke(accessToken).catch(() => undefined);
    }
    return cancelled;
  }

  private async open(
    attempt: number,
    refreshToken: string,
    userId: string,
    refused: AuthFailure
  ): Promise<AuthResult> {
    const wanted = () => attempt === this.attempt;
    try {
      await this.session.hydrate(refreshToken, userId, wanted);
    } catch (error) {
      return authFailure(error, refused);
    }
    if (!wanted()) return cancelled;
    const current = this.session.currentSession;
    if (!current) return failed('unknown');
    if (!this.session.needsSecondFactor(current)) return ok;
    const factors = await this.verifiedFactors();
    if (!wanted()) return cancelled;
    if (factors?.length) return { status: 'secondFactor' };
    await this.session.signOut();
    // With no factor, enrollment, recovery or another method is needed, and
    // none of those is available here.
    return failed(factors ? 'mfaRequired' : 'offline');
  }

  /** Null when the factors could not be read. */
  private async verifiedFactors(): Promise<string[] | null> {
    try {
      return await this.session.verifiedTotpFactorIds();
    } catch {
      return null;
    }
  }

  async verifySecondFactor(code: string): Promise<AuthResult> {
    const { attempt } = this;
    const wanted = () => attempt === this.attempt;
    const result = await this.completeSecondFactor(code, wanted);
    if (!wanted()) return cancelled;
    this.signingIn = this.stillPending();
    return result;
  }

  /** After every wait, the open session can be that of another account. */
  private async completeSecondFactor(
    code: string,
    wanted: () => boolean
  ): Promise<AuthResult> {
    const session = this.session.currentSession;
    if (!session) return failed('sessionLost');
    if (!this.session.needsSecondFactor(session)) return ok;
    const factors = await this.verifiedFactors();
    if (!wanted()) return cancelled;
    if (!factors) return failed('offline');
    if (factors.length === 0) {
      await this.endSession();
      return failed('mfaRequired');
    }
    const attempt = await this.tryFactors(factors, code, wanted);
    if (!wanted()) return cancelled;
    if (attempt.status !== 'ok') return attempt;
    if (this.stillPending()) {
      // Read the account's required-MFA policy fresh before deciding.
      await this.session.refresh();
      if (!wanted()) return cancelled;
    }
    if (!this.session.currentSession) return failed('sessionLost');
    if (this.stillPending()) {
      await this.endSession();
      return failed('mfaRequired');
    }
    return ok;
  }

  private stillPending(): boolean {
    const session = this.session.currentSession;
    return session !== null && this.session.needsSecondFactor(session);
  }

  private async tryFactors(
    factors: string[],
    code: string,
    wanted: () => boolean
  ): Promise<AuthResult> {
    for (const factor of factors) {
      if (!wanted()) return cancelled;
      try {
        // A fresh challenge for every attempt; challenge IDs are not reused.
        await this.session.challengeAndVerify(factor, code, wanted);
        return ok;
      } catch (error) {
        const mapped = authFailure(error, 'mfaInvalidCode');
        if (mapped.status !== 'failed' || mapped.failure !== 'mfaInvalidCode') {
          return mapped;
        }
      }
    }
    return failed('mfaInvalidCode');
  }

  cancelSecondFactor(): Promise<boolean> {
    return this.signOut();
  }

  signOut(): Promise<boolean> {
    this.begin();
    return this.endSession();
  }

  private endSession(): Promise<boolean> {
    // Not waited for: the session ends even when the library does not answer.
    void this.options.identity.signOut().catch(() => undefined);
    return this.session.signOut();
  }

  private url(path: string): string {
    return this.options.apiBase.replace(/\/+$/, '') + path;
  }

  private async post(
    path: string,
    body: Record<string, string>,
    map: (response: RawResponse) => AuthResult
  ): Promise<{ response: RawResponse | null; result: AuthResult }> {
    try {
      const response = await send(this.options.fetch, this.url(path), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ locale: this.options.locale, ...body }),
      });
      return { response, result: map(response) };
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
      return { response: null, result: failed('offline') };
    }
  }
}

const cancelled: AuthResult = { status: 'cancelled' };

const sessionId = (accessToken: string) =>
  decodeClaims(accessToken)?.session_id;

const identityFailures = {
  offline: 'offline',
  unavailable: 'providerUnavailable',
  failed: 'providerRejected',
} as const;

function authFailure(error: unknown, fallback: AuthFailure): AuthResult {
  if (isAuthRetryableFetchError(error)) return failed('offline');
  if (!isAuthError(error)) return failed('unknown');
  return failed(error.status === 429 ? 'rateLimited' : fallback);
}

/**
 * Maps an auth endpoint response to a result. Body text is only matched to
 * classify a rejected security check; it is never shown.
 */
export function mapAuthResponse(response: RawResponse): AuthResult {
  const { status, headers } = response;
  const { error, retryAfter } = decode(response.body);
  if (headers.get('x-abuse-challenge') !== null) return failed('securityCheck');
  if (status === 429) {
    return failed(
      'rateLimited',
      retryAfterSeconds(retryAfter ?? headers.get('retry-after'))
    );
  }
  if (
    status >= 200 &&
    status < 300 &&
    (error === undefined || error === null)
  ) {
    return ok;
  }
  if (
    status === 400 &&
    typeof error === 'string' &&
    /captcha|turnstile/i.test(error)
  ) {
    return failed('securityCheck');
  }
  return failed(status >= 500 ? 'unknown' : 'invalidCredentials');
}
