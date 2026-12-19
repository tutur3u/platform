// Token and error-code diagnostics for the settings readback, split out of
// cf-worker-settings.mjs unchanged. Messages never quote server text.
import { createHash } from 'node:crypto';

export const CLOUDFLARE_ID = /^[0-9a-f]{32}$/;
const TOKEN_STATUSES = new Set(['active', 'disabled', 'expired']);

/** Numeric Cloudflare error codes from a response body, bounded. */
export function errorCodes(body) {
  const codes = (Array.isArray(body?.errors) ? body.errors : [])
    .map((error) => error?.code)
    .filter((code) => Number.isSafeInteger(code))
    .slice(0, 3);
  return codes.length ? ` (codes ${codes.join(', ')})` : '';
}

export async function failedResponseCodes(response) {
  try {
    return errorCodes(await response.json());
  } catch {
    return '';
  }
}

/**
 * Fingerprint of a token id: the first 12 hex of its SHA-256, computed only
 * for a well-formed 32-hex id. The raw id is response-derived and could carry
 * an encoded credential, so it is never printed or returned.
 */
export function tokenFingerprint(id) {
  return CLOUDFLARE_ID.test(id)
    ? `fp:${createHash('sha256').update(id).digest('hex').slice(0, 12)}`
    : 'fp:<invalid>';
}

/**
 * Diagnostic only: identify which API token CI used. User tokens verify at
 * /user/tokens/verify and account-owned tokens at the account endpoint. Only a
 * fingerprint of the token id and a known status are printed; operators match
 * it against `sha256(id)` of the dashboard's candidate tokens. An unverifiable
 * token is reported but left to the settings readback to fail.
 */
export async function describeToken({
  accountId,
  token,
  fetchImpl = fetch,
  log = console.log,
}) {
  if (!token) return null;
  const attempts = [];
  for (const [owner, path] of [
    ['user', '/user/tokens/verify'],
    [
      'account',
      `/accounts/${encodeURIComponent(accountId ?? '')}/tokens/verify`,
    ],
  ]) {
    if (owner === 'account' && !accountId) break;
    try {
      const response = await fetchImpl(
        `https://api.cloudflare.com/client/v4${path}`,
        {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
          headers: { authorization: `Bearer ${token}` },
        }
      );
      if (response.ok) {
        const { result } = await response.json();
        const description = {
          owner,
          fingerprint: tokenFingerprint(result?.id),
          status: TOKEN_STATUSES.has(result?.status)
            ? result.status
            : 'unrecognized',
        };
        log(
          `Cloudflare API token ${description.fingerprint} status ${description.status} (${owner} token)`
        );
        return description;
      }
      attempts.push(
        `${owner} HTTP ${response.status}${await failedResponseCodes(response)}`
      );
    } catch (error) {
      // Local fetch failures only; their names are fixed identifiers.
      attempts.push(
        `${owner} ${/^[A-Za-z]{1,40}$/.test(error?.name) ? error.name : 'error'}`
      );
    }
  }
  log(`Cloudflare API token could not be verified: ${attempts.join('; ')}`);
  return null;
}
