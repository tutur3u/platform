import { describe, expect, it } from 'vitest';
import { SAML, validatedRequestSchema } from '../contracts';
import { authorizeIdentity } from '../issuance/policy';

const now = new Date('2026-10-22T10:00:00Z');

import { actor, policy } from './issuance-fixture';

const request = validatedRequestSchema.parse({
  id: '_request',
  issuer: 'urn:example:sp',
  destination: 'https://idp.example.test/sso',
  acsUrl: 'https://sp.example.test/acs',
  issueInstant: now.toISOString(),
  forceAuthn: false,
  nameIdFormat: SAML.persistent,
  allowCreate: false,
  binding: 'redirect',
  provenance: 'unsigned',
});

describe('identity authorization intersection', () => {
  it.each(['unassigned', 'guest', 'removed member'])(
    'denies %s',
    (scenario) => {
      const rejected = {
        ...policy,
        ...(scenario === 'unassigned'
          ? { assigned: false }
          : { member: false }),
      };
      expect(() =>
        authorizeIdentity({ policy: rejected, principal: actor, request, now })
      ).toThrow();
    }
  );
  it.each([
    { emailConfirmed: false },
    { accountAllowed: false },
    { email: 'other@evil.test' },
    { email: 'member@sub.example.test' },
    { email: 'member@example.test.evil.test' },
    { email: 'member@notexample.test' },
    { email: 'member@examp1e.test' },
    { email: '"member@example.test"@evil.test' },
    { factorCurrent: false },
    { mfaAt: now.getTime() / 1000 + 1 },
    { primaryAt: now.getTime() / 1000 },
  ])('denies invalid identity/proof %j', (change) => {
    expect(() =>
      authorizeIdentity({
        policy,
        principal: { ...actor, ...change },
        request,
        now,
      })
    ).toThrow();
  });
  it('accepts an authenticator check from earlier in the session, with its real times', () => {
    const mfaAt = now.getTime() / 1000 - 8 * 3600;
    const old = { ...actor, primaryAt: mfaAt - 60, mfaAt };
    expect(
      authorizeIdentity({ policy, principal: old, request, now }).assurance
    ).toEqual({
      method: 'totp-mfa',
      authenticatedAt: '2026-10-22T01:59:00.000Z',
      mfaVerifiedAt: '2026-10-22T02:00:00.000Z',
    });
    expect(() =>
      authorizeIdentity({
        policy,
        principal: { ...old, factorCurrent: false },
        request,
        now,
      })
    ).toThrow();
  });
  it('accepts an authenticator check for exactly seven days', () => {
    const week = 7 * 24 * 3600;
    const at = (age: number) => {
      const mfaAt = now.getTime() / 1000 - age;
      return () =>
        authorizeIdentity({
          policy,
          principal: { ...actor, primaryAt: mfaAt - 60, mfaAt },
          request,
          now,
        });
    };
    expect(at(week - 1)().email).toBe(actor.email);
    expect(at(week)().email).toBe(actor.email);
    expect(at(week + 1)).toThrow(
      expect.objectContaining({ code: 'mfa_required' })
    );
  });
  it('ForceAuthn rejects pre-request authentication', () => {
    expect(() =>
      authorizeIdentity({
        policy,
        principal: actor,
        request: { ...request, forceAuthn: true },
        now,
      })
    ).toThrow();
  });
  it('returns only explicitly shared identity and assurance', () => {
    expect(
      Object.keys(
        authorizeIdentity({ policy, principal: actor, request, now })
      ).sort()
    ).toEqual(['assurance', 'email', 'firstName', 'lastName']);
  });
  it.each([
    [{ emailApproved: false }, {}, 'email_review_required'],
    [{}, { firstName: null }, 'name_required'],
    [{}, { lastName: null }, 'name_required'],
    // The name form opens only once every other rule has passed.
    [{ emailApproved: false }, { firstName: null }, 'email_review_required'],
    [{ assigned: false }, { firstName: null }, 'forbidden'],
  ])('names the refusal for %j %j', (policyChange, change, code) => {
    let refusal: unknown;
    try {
      authorizeIdentity({
        policy: { ...policy, ...policyChange },
        principal: { ...actor, ...change },
        request,
        now,
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code });
  });
  it('compares the domain without regard to case', () => {
    expect(
      authorizeIdentity({
        policy,
        principal: { ...actor, email: 'Member@EXAMPLE.test' },
        request,
        now,
      }).email
    ).toBe('Member@EXAMPLE.test');
  });
});
