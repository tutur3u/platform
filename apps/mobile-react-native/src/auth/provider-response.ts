import type { RawResponse } from '../data/request';
import {
  type AuthResult,
  decode,
  failed,
  retryAfterSeconds,
} from './auth-result';

/** Maps an answer of the provider sign-in endpoint by its `code`. */
export function mapProviderResponse(response: RawResponse): AuthResult {
  const { status, headers } = response;
  const { code, error, retryAfter } = decode(response.body);
  // The limit in front of the endpoint answers without a code.
  if (status === 429) {
    return failed(
      'rateLimited',
      retryAfterSeconds(retryAfter ?? headers.get('retry-after'))
    );
  }
  if (status >= 200 && status < 300 && (error ?? null) === null) {
    return { status: 'ok' };
  }
  switch (code) {
    case 'PROVIDER_LOGIN_DISABLED':
      return failed('providerDisabled');
    case 'PROVIDER_LOGIN_UNAVAILABLE':
      return failed('providerBusy');
    case 'PROVIDER_TOKEN_REJECTED':
    case 'ACCESS_TOKEN_REQUIRED':
    case 'INVALID_REQUEST':
      return failed('providerRejected');
    case 'MOBILE_SESSION_BROWSER_REFUSED':
    case 'REQUEST_BLOCKED':
    // The platform's general abuse check, which this step has no answer to.
    case 'ABUSE_CHALLENGE_REQUIRED':
      return failed('providerRefused');
  }
  // A server without the endpoint.
  if (status === 404) return failed('providerDisabled');
  return failed(status === 403 ? 'providerRefused' : 'unknown');
}
