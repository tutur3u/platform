import { isAuthError, isAuthRetryableFetchError } from '@supabase/auth-js';
import { isRecord, type JsonRecord } from '../logic/shared/json';
import {
  type Fetch,
  OfflineError,
  type RawResponse,
  send,
} from '../data/request';
import { decodeClaims } from './jwt';
import type { AuthSession, SessionBackend } from './session-backend';

/** The signed-in person. */
export type AccountUser = { id: string; email: string | null };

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
   * Primary sign-in worked, but the app stays closed until the account's
   * authenticator code is verified.
   */
  | { status: 'secondFactor' }
  | { status: 'failed'; failure: AuthFailure; retryAfter?: number };

/** Runs before the first screen, so it is short. */
const STARTUP_REFRESH_MS = 5_000;

const ok: AuthResult = { status: 'ok' };
const failed = (failure: AuthFailure, retryAfter?: number): AuthResult => ({
  status: 'failed',
  failure,
  ...(retryAfter !== undefined && { retryAfter }),
});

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
   * `captchaToken` is a single-use security check token. Each attempt needs a
   * fresh one; tokens are never cached or reused.
   */
  passwordLogin(
    email: string,
    password: string,
    captchaToken?: string | null
  ): Promise<AuthResult>;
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

/**
 * Calls the platform auth API with `client: mobile`, then hydrates the
 * Supabase session from the returned refresh token.
 */
export class TuturuuuAuthService implements AuthService {
  /** From a successful primary sign-in until its session is complete. */
  private signingIn = false;

  constructor(
    private readonly options: {
      session: SessionBackend;
      apiBase: string;
      locale: 'en' | 'vi';
      fetch: Fetch;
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
    try {
      await this.session.freshAccessToken(STARTUP_REFRESH_MS);
    } catch (error) {
      if (error instanceof OfflineError) return;
      throw error;
    }
    if (this.stillPending()) this.discard();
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

  passwordLogin(email: string, password: string, captchaToken?: string | null) {
    return this.signIn({
      email,
      password,
      ...(captchaToken && { captchaToken }),
    });
  }

  private async signIn(body: Record<string, string>): Promise<AuthResult> {
    const { result, json } = await this.post(PASSWORD_LOGIN_PATH, body);
    if (result.status !== 'ok') return result;
    const { refresh_token: refreshToken, access_token: accessToken } = isRecord(
      json.session
    )
      ? json.session
      : {};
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
    const opened = await this.open(refreshToken, userId);
    if (opened.status !== 'secondFactor') this.signingIn = false;
    return opened;
  }

  private async open(
    refreshToken: string,
    userId: string
  ): Promise<AuthResult> {
    try {
      await this.session.hydrate(refreshToken, userId);
    } catch (error) {
      return authFailure(error, 'invalidCredentials');
    }
    const current = this.session.currentSession;
    if (!current) return failed('unknown');
    if (!this.session.needsSecondFactor(current)) return ok;
    const factors = await this.verifiedFactors();
    if (factors?.length) return { status: 'secondFactor' };
    await this.signOut();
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
    const result = await this.completeSecondFactor(code);
    if (result.status === 'ok') this.signingIn = false;
    return result;
  }

  private async completeSecondFactor(code: string): Promise<AuthResult> {
    const session = this.session.currentSession;
    if (!session) return failed('sessionLost');
    if (!this.session.needsSecondFactor(session)) return ok;
    const factors = await this.verifiedFactors();
    if (!factors) return failed('offline');
    if (factors.length === 0) {
      await this.signOut();
      return failed('mfaRequired');
    }
    const attempt = await this.tryFactors(factors, code);
    if (attempt.status !== 'ok') return attempt;
    if (this.stillPending()) {
      // Read the account's required-MFA policy fresh before deciding.
      await this.session.refresh();
    }
    if (!this.session.currentSession) return failed('sessionLost');
    if (this.stillPending()) {
      await this.signOut();
      return failed('mfaRequired');
    }
    return ok;
  }

  private stillPending(): boolean {
    const session = this.session.currentSession;
    return session !== null && this.session.needsSecondFactor(session);
  }

  private async tryFactors(factors: string[], code: string) {
    for (const factor of factors) {
      try {
        // A fresh challenge for every attempt; challenge IDs are not reused.
        await this.session.challengeAndVerify(factor, code);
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
    this.signingIn = false;
    return this.session.signOut();
  }

  private url(path: string): string {
    return this.options.apiBase.replace(/\/+$/, '') + path;
  }

  private async post(path: string, body: Record<string, string>) {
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

function authFailure(error: unknown, fallback: AuthFailure): AuthResult {
  if (isAuthRetryableFetchError(error)) return failed('offline');
  if (!isAuthError(error)) return failed('unknown');
  return failed(error.status === 429 ? 'rateLimited' : fallback);
}

function decode(body: string): JsonRecord {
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
