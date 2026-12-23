import { beforeAll, describe, expect, it } from 'vitest';
import {
  certificateSchema,
  endpointSchema,
  identitySchema,
  spProfileSchema,
} from '../contracts';
import { createIdpMetadata } from '../saml/metadata';
import { createNodeSigner } from '../saml/node-signer';
import { createLoginResponse } from '../saml/response';
import { type Fixture, fixture } from './fixture';

let f: Fixture;
beforeAll(() => {
  f = fixture();
});

describe('issuance contract without application authorization', () => {
  it('requires both authentication times, in order and not in the future', async () => {
    await expect(
      f.response({
        assurance: { method: 'totp-mfa', authenticatedAt: f.now.toISOString() },
      })
    ).rejects.toThrow();
    const future = new Date(f.now.getTime() + 1).toISOString();
    await expect(
      f.response({ assurance: { ...f.assurance, mfaVerifiedAt: future } })
    ).rejects.toThrow('SAML_MFA_TIMES');
    const before = new Date(f.now.getTime() - 1).toISOString();
    await expect(
      f.response({ assurance: { ...f.assurance, mfaVerifiedAt: before } })
    ).rejects.toThrow('SAML_MFA_TIMES');
  });

  it('states the real time of an old authenticator check', async () => {
    const at = (hours: number) =>
      new Date(f.now.getTime() - hours * 3_600_000).toISOString();
    const { xml } = await f.response({
      assurance: {
        ...f.assurance,
        authenticatedAt: at(9),
        mfaVerifiedAt: at(8),
      },
    });
    expect(xml).toContain(`AuthnInstant="${at(8)}"`);
    expect(xml).not.toContain(`AuthnInstant="${f.now.toISOString()}"`);
  });

  it('signs with an authenticator check for exactly seven days', async () => {
    const week = 7 * 24 * 3_600_000;
    const aged = (age: number) => {
      const at = new Date(f.now.getTime() - age).toISOString();
      return f.response({
        assurance: { ...f.assurance, authenticatedAt: at, mfaVerifiedAt: at },
      });
    };
    expect((await aged(week)).xml).toContain('AuthnInstant=');
    await expect(aged(week + 1)).rejects.toThrow('SAML_MFA_EXPIRED');
  });

  it('requires a new primary authentication and MFA after ForceAuthn', async () => {
    const prior = new Date(f.now.getTime() - 1000).toISOString();
    const request = { ...f.request, forceAuthn: true };
    await expect(
      f.response({
        request,
        assurance: { ...f.assurance, authenticatedAt: prior },
      })
    ).rejects.toThrow('SAML_FORCE_AUTHN_REQUIRED');
    await expect(f.response({ request })).resolves.toBeDefined();
  });

  it('rejects expired requests, cross-client requests and changed registered ACS', async () => {
    const issueInstant = new Date(f.now.getTime() - 300_001).toISOString();
    await expect(
      f.response({ request: { ...f.request, issueInstant } })
    ).rejects.toThrow('SAML_REQUEST_EXPIRED');
    await expect(
      f.response({ request: { ...f.request, issuer: 'urn:other' } })
    ).rejects.toThrow('SAML_REQUEST_PROFILE');
    await expect(
      f.response({
        profile: { ...f.profile, acsUrl: 'https://other.example.test/acs' },
      })
    ).rejects.toThrow('SAML_REQUEST_PROFILE');
    await expect(
      f.response({
        profile: {
          ...f.profile,
          requestSigning: { mode: 'required', certificate: f.certificate },
        },
      })
    ).rejects.toThrow('SAML_REQUEST_PROFILE');
  });

  it('rejects reused IDs from an injected generator', async () => {
    await expect(
      createLoginResponse(
        {
          profile: f.profile,
          idp: f.idp,
          request: f.request,
          identity: f.identity,
          assurance: f.assurance,
        },
        {
          now: () => f.now,
          generateId: () => '_request',
          signer: f.signer,
        }
      )
    ).rejects.toThrow('SAML_ID_COLLISION');
  });

  it('refuses to return a response after the five-second issuance window', async () => {
    let reads = 0;
    await expect(
      createLoginResponse(
        {
          profile: f.profile,
          idp: f.idp,
          request: f.request,
          identity: f.identity,
          assurance: f.assurance,
        },
        {
          now: () => new Date(f.now.getTime() + (reads++ ? 5001 : 0)),
          generateId: (() => {
            let n = 0;
            return () => `_id${++n}`;
          })(),
          signer: f.signer,
        }
      )
    ).rejects.toThrow('SAML_ISSUANCE_EXPIRED');
  });

  it('validates HTTPS endpoint configuration without normalizing requests into a match', () => {
    for (const url of [
      'http://sp.example.test/acs',
      'https://sp.example.test:444/acs',
      'https://user:password@sp.example.test/acs',
      'https://sp.example.test/acs#fragment',
      'https://sp.example.test/acs#',
      'https://*.example.test/acs',
      'https://SP.example.test/acs',
    ]) {
      expect(endpointSchema.safeParse(url).success).toBe(false);
    }
    expect(
      endpointSchema.safeParse('https://sp.example.test/acs').success
    ).toBe(true);
    expect(
      spProfileSchema.safeParse({ ...f.profile, nameIdFormat: 'email' }).success
    ).toBe(false);
  });

  it('rejects private/unapproved attributes and invalid XML characters at the input boundary', () => {
    expect(
      identitySchema.safeParse({ ...f.identity, groups: ['admin'] }).success
    ).toBe(false);
    expect(
      identitySchema.safeParse({ ...f.identity, firstName: 'bad\u0000name' })
        .success
    ).toBe(false);
    expect(
      identitySchema.safeParse({
        ...f.identity,
        pairwiseSubject: f.identity.email,
      }).success
    ).toBe(false);
  });

  it('checks RSA key/certificate association and certificate validity', () => {
    expect(
      certificateSchema.safeParse(f.certificate + f.certificate).success
    ).toBe(false);
    expect(() =>
      createNodeSigner({
        privateKey: fixture().privateKey,
        certificate: f.certificate,
      })
    ).toThrow('SAML_KEY_MISMATCH');
    expect(() =>
      createIdpMetadata(f.idp, () => new Date(f.now.getTime() + 172_800_000))
    ).toThrow('SAML_CERTIFICATE_EXPIRED');
  });
});
