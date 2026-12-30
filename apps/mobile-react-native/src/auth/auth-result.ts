import { isRecord, type JsonRecord } from '../logic/shared/json';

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
  /** Google or Apple sign-in does not work on this phone. */
  | 'providerUnavailable'
  /** The server does not offer provider sign-in, or not yet. */
  | 'providerDisabled'
  /** The provider or the server did not accept this attempt. */
  | 'providerRejected'
  /** The server refuses this phone or connection. */
  | 'providerRefused'
  /** The server cannot check the provider's answer right now. */
  | 'providerBusy'
  | 'unknown';

export type AuthResult =
  | { status: 'ok' }
  /**
   * Primary sign-in worked, but the app stays closed until the account's
   * authenticator code is verified.
   */
  | { status: 'secondFactor' }
  /** The person stopped the attempt, or a newer action replaced it. */
  | { status: 'cancelled' }
  | { status: 'failed'; failure: AuthFailure; retryAfter?: number };

export const ok: AuthResult = { status: 'ok' };
export const failed = (
  failure: AuthFailure,
  retryAfter?: number
): AuthResult => ({
  status: 'failed',
  failure,
  ...(retryAfter !== undefined && { retryAfter }),
});

export function decode(body: string): JsonRecord {
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

export function retryAfterSeconds(value: unknown): number | undefined {
  const seconds =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isInteger(seconds) ? (seconds as number) : undefined;
}
