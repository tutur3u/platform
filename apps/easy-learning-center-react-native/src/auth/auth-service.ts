import { isAuthError, isAuthRetryableFetchError } from '@supabase/auth-js';
import { isRecord } from '../data/models';
import {
  type Fetch,
  OfflineError,
  type RawResponse,
  send,
} from '../data/request';
import { decodeClaims } from './jwt';
import type { RevokeSession } from './revoke-session';
import type { AuthSession, SessionBackend } from './session-backend';

/** The signed-in Tuturuuu parent. */
export type ParentUser = { id: string; email: string | null };

export type AuthFailure =
  | 'invalidCredentials'
  | 'rateLimited'
  /** The platform rejected or did not receive a security check token. */
  | 'securityCheck'
  /**
   * The account needs a second step this app cannot complete (no verified
   * authenticator app, enrollment pending, or a fresh primary sign-in).
   */
  | 'mfaRequired'
  | 'mfaInvalidCode'
  /** The partial session for the second step is gone. */
  | 'sessionLost'
  | 'offline'
  | 'unknown';

export type AuthResult =
  | { status: 'ok' }
  /**
   * Primary sign-in worked, but the portal stays closed until the account's
   * authenticator code is verified.
   */
  | { status: 'secondFactor' }
  /**
   * A sign-out or another sign-in came first. The answer opened nothing, and
   * its session was ended.
   */
  | { status: 'cancelled' }
  | { status: 'failed'; failure: AuthFailure; retryAfter?: number };

/** Runs before the first screen, so it is short. */
const STARTUP_REFRESH_MS = 5_000;

const ok: AuthResult = { status: 'ok' };
const cancelled: AuthResult = { status: 'cancelled' };
const failed = (failure: AuthFailure, retryAfter?: number): AuthResult => ({
  status: 'failed',
  failure,
  ...(retryAfter !== undefined && { retryAfter }),
});

/** Native Tuturuuu sign-in, as used by apps/mobile. */
export interface AuthService {
  /**
   * The parent whose session is complete. Null while a second step is
   * pending, so the portal never opens on a partial session.
   */
  readonly currentUser: ParentUser | null;
  /** Email of the account waiting for its second step, if any. */
  readonly pendingSecondFactorEmail: string | null;
  start(): Promise<void>;
  onUserChange(listener: (user: ParentUser | null) => void): void;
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
   * Whether the platform sends sign-in codes to this app now. False when it
   * did not say so: while codes are off, it refuses every address.
   */
  codeSignInAvailable(): Promise<boolean>;
  sendOtp(email: string, captchaToken?: string | null): Promise<AuthResult>;
  verifyOtp(email: string, code: string): Promise<AuthResult>;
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
   * `before` runs first and still has the session, which is then no longer on
   * the device. A sign-in that starts in the
   * meantime waits, so this never ends the next account's session.
   */
  signOut(before?: () => Promise<void>): Promise<boolean>;
}

/** Paths of the existing mobile auth endpoints on the platform origin. */
export const authEndpoints = {
  otpSend: '/api/v1/auth/otp/send',
  otpSettings: '/api/v1/auth/otp/settings',
  otpVerify: '/api/v1/auth/otp/verify',
  passwordLogin: '/api/v1/auth/password-login',
} as const;

/**
 * Calls the platform auth API with `client: mobile`, then hydrates the
 * Supabase session from the returned refresh token.
 */
export class TuturuuuAuthService implements AuthService {
  /** From a successful primary sign-in until its session is complete. */
  private signingIn = false;
  /**
   * Bumped by every sign-in and sign-out. A sign-in whose number is no longer
   * the current one must not open a session.
   */
  private attempt = 0;
  /** The sign-out in progress, with what has to happen before it. */
  private leaving: Promise<boolean> | null = null;

  constructor(
    private readonly options: {
      session: SessionBackend;
      apiBase: string;
      locale: 'en' | 'vi';
      platform: 'ios' | 'android';
      fetch: Fetch;
      revoke: RevokeSession;
    }
  ) {}

  private get session(): SessionBackend {
    return this.options.session;
  }

  private completeUser(session: AuthSession | null): ParentUser | null {
    if (!session || this.session.needsSecondFactor(session)) return null;
    return { id: session.user.id, email: session.user.email ?? null };
  }

  get currentUser(): ParentUser | null {
    return this.completeUser(this.session.currentSession);
  }

  get pendingSecondFactorEmail(): string | null {
    const session = this.session.currentSession;
    if (!session || !this.session.needsSecondFactor(session)) return null;
    return session.user.email ?? null;
  }

  /**
   * Restores the session, ending one left waiting for its second step (for
   * example, the app was closed during it). The parent starts again.
   *
   * An expired session is refreshed before the first screen, so one the server
   * no longer accepts never opens. It also always looks incomplete under the
   * required-MFA policy. If the server cannot be reached the session is kept;
   * no data loads until a refresh succeeds.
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
    if (!this.session.currentSession) return;
    const { attempt } = this;
    let token: string | null;
    try {
      token = await this.session.freshAccessToken(STARTUP_REFRESH_MS);
    } catch (error) {
      if (error instanceof OfflineError) return;
      throw error;
    }
    // A sign-in or sign-out in the meantime has dealt with this session.
    if (attempt !== this.attempt) return;
    const refused = token === null && this.session.currentSession !== null;
    if (refused || this.stillPending()) this.discard();
  }

  /** Revoking can wait on the network; the screen does not. */
  private discard(): void {
    void this.signOut().catch(() => undefined);
  }

  onUserChange(listener: (user: ParentUser | null) => void): void {
    this.session.onSessionChange((session) => {
      // A renewal before the session ends is not a new sign-in.
      if (session && this.leaving) return;
      listener(this.completeUser(session));
    });
  }

  async accessToken(): Promise<string | null> {
    const userId = this.session.currentSession?.user.id;
    // Refresh first: the required-MFA policy rejects every expired token, and
    // the refreshed session carries the current policy.
    if ((await this.session.freshAccessToken()) === null) return null;
    // A partial session never reaches the parent API. The token returned is
    // the one that was checked, and never that of a newer account.
    const session = this.session.currentSession;
    if (!session || session.user.id !== userId) return null;
    if (this.session.needsSecondFactor(session)) return null;
    return session.access_token;
  }

  passwordLogin(email: string, password: string, captchaToken?: string | null) {
    return this.signIn(authEndpoints.passwordLogin, {
      email,
      password,
      ...(captchaToken && { captchaToken }),
    });
  }

  async codeSignInAvailable(): Promise<boolean> {
    const query = `?client=mobile&platform=${this.options.platform}`;
    try {
      const { status, body } = await send(
        this.options.fetch,
        this.url(authEndpoints.otpSettings) + query,
        { method: 'GET', headers: { Accept: 'application/json' } }
      );
      return status === 200 && decode(body).otpEnabled === true;
    } catch (error) {
      if (error instanceof OfflineError) return false;
      throw error;
    }
  }

  async sendOtp(email: string, captchaToken?: string | null) {
    this.beginSignIn();
    const { result } = await this.post(authEndpoints.otpSend, {
      email,
      platform: this.options.platform,
      // The center provides the accounts, so an unknown email is refused.
      signInOnly: true,
      ...(captchaToken && { captchaToken }),
    });
    return result;
  }

  verifyOtp(email: string, code: string) {
    return this.signIn(authEndpoints.otpVerify, {
      email,
      otp: code,
      platform: this.options.platform,
    });
  }

  private async signIn(
    path: string,
    body: Record<string, string>
  ): Promise<AuthResult> {
    const attempt = this.beginSignIn();
    const { result, json } = await this.post(path, body);
    if (result.status !== 'ok') return result;
    const { refresh_token: refreshToken, access_token: accessToken } = isRecord(
      json.session
    )
      ? json.session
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
    const opened = await this.open(attempt, refreshToken, userId);
    if (attempt !== this.attempt) return this.abandon(accessToken);
    if (opened.status !== 'secondFactor') this.signingIn = false;
    return opened;
  }

  /** Makes every earlier sign-in stale. */
  private begin(): number {
    this.signingIn = false;
    return ++this.attempt;
  }

  /**
   * A stored session that is not open, because it expired or lacks its second
   * step, ends now: its renewal must not open that account during the sign-in
   * or after a failed one. `open` waits for this.
   */
  beginSignIn(): number {
    const attempt = this.begin();
    if (this.stillPending()) void this.endSession().catch(() => undefined);
    return attempt;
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
    userId: string
  ): Promise<AuthResult> {
    const wanted = () => attempt === this.attempt;
    // An earlier sign-out would otherwise end this new session.
    await this.leaving?.catch(() => false);
    try {
      await this.session.hydrate(refreshToken, userId, wanted);
    } catch (error) {
      return authFailure(error, 'invalidCredentials');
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
      await this.session.signOut();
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
      await this.session.signOut();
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

  signOut(before?: () => Promise<void>): Promise<boolean> {
    this.begin();
    return this.endSession(before);
  }

  private endSession(before?: () => Promise<void>): Promise<boolean> {
    this.leaving ??= this.leave(before).finally(() => {
      this.leaving = null;
    });
    return this.leaving;
  }

  private async leave(before?: () => Promise<void>): Promise<boolean> {
    if (before) {
      // `signOut` tries again and reports what the device kept.
      await this.session.prepareSignOut().catch(() => undefined);
      await before().catch(() => undefined);
    }
    return this.session.signOut();
  }

  private url(path: string): string {
    return this.options.apiBase.replace(/\/+$/, '') + path;
  }

  private async post(path: string, body: Record<string, string | boolean>) {
    try {
      const response = await send(this.options.fetch, this.url(path), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          client: 'mobile',
          locale: this.options.locale,
          ...body,
        }),
      });
      return { result: mapAuthResponse(response), json: decode(response.body) };
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
      return { result: failed('offline'), json: {} };
    }
  }
}

const sessionId = (accessToken: string) =>
  decodeClaims(accessToken)?.session_id;

function authFailure(error: unknown, fallback: AuthFailure): AuthResult {
  if (isAuthRetryableFetchError(error)) return failed('offline');
  if (!isAuthError(error)) return failed('unknown');
  return failed(error.status === 429 ? 'rateLimited' : fallback);
}

function decode(body: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function retryAfterSeconds(value: unknown): number | undefined {
  const seconds =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isInteger(seconds) ? (seconds as number) : undefined;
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
