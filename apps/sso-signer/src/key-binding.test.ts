import { fixture } from '@tuturuuu/sso/testing';
import { describe, expect, it } from 'vitest';
import { CLIENT, KID, keyMapText } from './__tests__/harness';
import { signingKeySecretName } from './input';
import { MAX_BOUND_KIDS, parseKeyMap, resolveSigningKey } from './key-binding';

const f = fixture();
const secrets: Record<string, string> = { SSO_SIGNING_KEY_SAML_TEST_1: 'pem' };
const resolve = (over: Partial<Parameters<typeof resolveSigningKey>[0]> = {}) =>
  resolveSigningKey({
    keyMap: parseKeyMap(keyMapText(f)),
    kid: KID,
    client: CLIENT,
    protocol: 'saml',
    entityId: f.profile.entityId,
    idpEntityId: f.idp.entityId,
    acsUrl: f.profile.acsUrl,
    email: 'person@example.test',
    secret: (name) => secrets[name],
    ...over,
  });

describe('kid binding', () => {
  it('maps a kid to its secret name injectively', () => {
    expect(signingKeySecretName('saml-test-1')).toBe(
      'SSO_SIGNING_KEY_SAML_TEST_1'
    );
  });

  it('resolves the bound certificate and the kid secret', () => {
    expect(resolve()).toEqual({
      ok: true,
      certificate: f.certificate,
      privateKey: 'pem',
    });
  });

  it.each([
    ['an unknown kid', { kid: 'saml-test-2' }],
    ['another client', { client: '00000000-0000-4000-8000-000000000bad' }],
    ['another protocol', { protocol: 'oidc' }],
    ['an inherited property name', { kid: 'constructor' }],
    ['another SP entity ID', { entityId: 'urn:example:other:sp' }],
    [
      'another IdP entity ID',
      { idpEntityId: 'https://idp.example.test/other' },
    ],
    [
      'another ACS path on the same origin',
      { acsUrl: 'https://sp.example.test/acs/other' },
    ],
    [
      'the same ACS path with a query',
      { acsUrl: `${f.profile.acsUrl}?next=1` },
    ],
    [
      'an ACS URL on another origin',
      { acsUrl: 'https://attacker.example.test/acs' },
    ],
    [
      'an ACS URL on another port',
      { acsUrl: 'https://sp.example.test:8443/acs' },
    ],
    ['an ACS URL over http', { acsUrl: 'http://sp.example.test/acs' }],
    ['an unparseable ACS URL', { acsUrl: 'not a url' }],
    ['another email domain', { email: 'person@other.test' }],
    ['a subdomain', { email: 'person@sub.example.test' }],
    ['a parent domain', { email: 'person@test' }],
    ['a look-alike prefix', { email: 'person@notexample.test' }],
    ['a look-alike suffix', { email: 'person@example.test.evil.test' }],
    ['a look-alike letter', { email: 'person@examp1e.test' }],
    ['a second @', { email: 'person@example.test@evil.test' }],
    ['an empty address', { email: '' }],
  ])('refuses %s', (_label, over) => {
    expect(resolve(over)).toEqual({ ok: false, error: 'key_binding' });
  });

  it('compares the email domain without regard to case', () => {
    expect(resolve({ email: 'Person@EXAMPLE.test' }).ok).toBe(true);
  });

  it('refuses a kid bound to OIDC when asked for SAML', () => {
    expect(
      resolve({ keyMap: parseKeyMap(keyMapText(f, { protocol: 'oidc' })) })
    ).toEqual({ ok: false, error: 'key_binding' });
  });

  it('is misconfigured without a map or without the kid secret', () => {
    expect(resolve({ keyMap: null })).toEqual({
      ok: false,
      error: 'misconfigured',
    });
    expect(resolve({ secret: () => undefined })).toEqual({
      ok: false,
      error: 'misconfigured',
    });
  });

  it('parses only well-formed maps', () => {
    const entry = JSON.parse(keyMapText(f))[KID];
    const many = Object.fromEntries(
      Array.from({ length: MAX_BOUND_KIDS + 1 }, (_, i) => [`k${i}`, entry])
    );
    for (const raw of [
      '',
      '{',
      '[]',
      JSON.stringify({ Bad_Kid: entry }),
      JSON.stringify({ [KID]: { ...entry, extra: true } }),
      JSON.stringify({ [KID]: { ...entry, certificate: 'not a cert' } }),
      JSON.stringify({ [KID]: { ...entry, protocol: 'ws-fed' } }),
      JSON.stringify({ [KID]: { ...entry, acsUrls: [] } }),
      JSON.stringify({ [KID]: { ...entry, acsUrls: undefined } }),
      JSON.stringify({
        [KID]: { ...entry, acsUrls: ['http://sp.example.test/acs'] },
      }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: undefined } }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: [] } }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: 'example.test' } }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: ['*.test'] } }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: ['Example.test'] } }),
      JSON.stringify({ [KID]: { ...entry, emailDomains: ['@example.test'] } }),
      JSON.stringify({
        [KID]: { ...entry, emailDomains: Array(5).fill('example.test') },
      }),
      JSON.stringify({ [KID]: { ...entry, idpEntityId: 'not a uri' } }),
      JSON.stringify({ [KID]: { ...entry, idpEntityId: undefined } }),
      JSON.stringify({ [KID]: { ...entry, entityId: 'not a uri' } }),
      JSON.stringify({ [KID]: { ...entry, entityId: undefined } }),
      JSON.stringify(many),
    ]) {
      expect(parseKeyMap(raw), raw.slice(0, 40)).toBeNull();
    }
  });
});
