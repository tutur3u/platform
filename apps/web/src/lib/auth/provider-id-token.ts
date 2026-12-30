import { createHash, timingSafeEqual } from 'node:crypto';
import { decodeJwt } from 'jose';

export type MobileIdentityProvider = 'apple' | 'google';

const ISSUERS: Record<MobileIdentityProvider, readonly string[]> = {
  apple: ['https://appleid.apple.com'],
  google: ['https://accounts.google.com', 'accounts.google.com'],
};
const MAX_AGE_SECONDS = 10 * 60;
const CLOCK_SKEW_SECONDS = 60;

function matchesNonce(claim: unknown, rawNonce: string) {
  if (typeof claim !== 'string') return false;
  const expected = Buffer.from(
    createHash('sha256').update(rawNonce).digest('hex')
  );
  const actual = Buffer.from(claim);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Checks the claims Supabase may leave unchecked: its Google nonce check can
 * be switched off, and it accepts a token for its whole lifetime. The
 * signature, audience and expiry are not checked here, so a token that passes
 * proves nothing until Supabase has accepted the same token.
 */
export function checkProviderIdToken({
  accessToken,
  idToken,
  nonce,
  now = Date.now(),
  provider,
}: {
  accessToken?: string;
  idToken: string;
  nonce: string;
  now?: number;
  provider: MobileIdentityProvider;
}): 'access-token-required' | 'ok' | 'rejected' {
  let claims: ReturnType<typeof decodeJwt>;
  try {
    claims = decodeJwt(idToken);
  } catch {
    return 'rejected';
  }

  const age = now / 1000 - (claims.iat ?? Number.NaN);
  if (
    !ISSUERS[provider].includes(claims.iss ?? '') ||
    !matchesNonce(claims.nonce, nonce) ||
    !(age >= -CLOCK_SKEW_SECONDS && age <= MAX_AGE_SECONDS)
  ) {
    return 'rejected';
  }

  return provider === 'google' && claims.at_hash && !accessToken
    ? 'access-token-required'
    : 'ok';
}
