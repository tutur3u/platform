// A runner mints a token for each call, so a token older than five minutes is
// refused even while its exp still holds.
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyGithubToken } from './oidc';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

let signer: Awaited<ReturnType<typeof githubSigner>>;
beforeAll(async () => {
  signer = await githubSigner();
});

const NOW = 1_800_000_000;
async function verify(claims: Record<string, unknown>) {
  const token = await signer.sign({
    exp: NOW + 900,
    nbf: NOW - 900,
    ...claims,
  });
  const result = await verifyGithubToken(token, {
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    keys: async () => signer.jwk,
    nowSeconds: NOW,
  });
  return result.ok ? 'OK' : result.reason;
}

describe('token age', () => {
  it('accepts a token issued up to five minutes ago', async () => {
    expect(await verify({ iat: NOW })).toBe('OK');
    expect(await verify({ iat: NOW - 300 })).toBe('OK');
  });

  it('refuses a token issued five minutes and one second ago', async () => {
    expect(await verify({ iat: NOW - 301 })).toBe('EXPIRED');
  });

  it('allows only the clock skew for a future issue time', async () => {
    expect(await verify({ iat: NOW + 60 })).toBe('OK');
    expect(await verify({ iat: NOW + 61 })).toBe('NOT_YET_VALID');
  });

  it('refuses a token without a numeric issue time', async () => {
    expect(await verify({ iat: undefined })).toBe('MALFORMED');
    expect(await verify({ iat: String(NOW) })).toBe('MALFORMED');
  });
});
