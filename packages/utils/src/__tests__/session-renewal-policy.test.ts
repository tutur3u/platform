// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isRequiredMfaProofAllowed,
  isSessionRenewalAllowed,
} from '../required-mfa-app-session';
import { allowsSessionRenewal } from '../required-mfa-policy';

const mocks = vi.hoisted(() => ({ getUserById: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
}));

const NOW = 1_795_000_000;
const totp = { factor_type: 'totp', status: 'verified' };
const enrolled = { app_metadata: {}, factors: [totp] };
const proof = { sessionId: 'session', verifiedAt: NOW - 60 };

describe('renewing a signed session', () => {
  it.each([
    ['without a recorded step', null, false],
    ['with one', proof, true],
    ['with one dated in the future', { ...proof, verifiedAt: NOW + 1 }, false],
    ['with one that is still open', { ...proof, expiresAt: NOW + 1 }, true],
    ['with one that has ended', { ...proof, expiresAt: NOW }, false],
  ])('on an account with an authenticator app, %s', (_name, given, allowed) => {
    expect(allowsSessionRenewal(enrolled, given, NOW)).toBe(allowed);
  });

  it.each([
    ['no authenticator', []],
    ['no list of authenticators', undefined],
    ['a half-added one', [{ ...totp, status: 'unverified' }]],
  ])('needs no step with %s', (_name, factors) => {
    expect(allowsSessionRenewal({ app_metadata: {}, factors }, null, NOW)).toBe(
      true
    );
  });

  it('keeps the stricter rule of an enforced policy', () => {
    const user = {
      app_metadata: {
        tuturuuu_required_mfa: { required: true, verifiedAfter: NOW - 30 },
      },
      factors: [totp],
    };
    expect(allowsSessionRenewal(user, proof, NOW)).toBe(false);
    expect(
      allowsSessionRenewal(user, { ...proof, verifiedAt: NOW - 10 }, NOW)
    ).toBe(true);
  });
});

describe('looking the account up for a renewal', () => {
  beforeEach(() => {
    mocks.getUserById.mockResolvedValue({
      data: { user: { id: 'actor', ...enrolled } },
      error: null,
    });
  });

  it('asks for the recorded step only when renewing', async () => {
    expect(await isSessionRenewalAllowed('actor', null)).toBe(false);
    expect(await isRequiredMfaProofAllowed('actor', null)).toBe(true);
    expect(
      await isSessionRenewalAllowed('actor', {
        sessionId: 'session',
        verifiedAt: Math.floor(Date.now() / 1000) - 60,
      })
    ).toBe(true);
  });

  it('throws when the account cannot be read, so the caller can retry', async () => {
    mocks.getUserById.mockResolvedValue({
      data: { user: null },
      error: { status: 503 },
    });
    await expect(isSessionRenewalAllowed('actor', proof)).rejects.toThrow();
  });
});
