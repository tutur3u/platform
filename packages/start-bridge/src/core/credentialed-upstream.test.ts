import { describe, expect, it } from 'vitest';
import { NextRequest } from '../next/server';
import {
  prepareIsolatedUpstreamRequest,
  resolveCredentialedUpstreamOrigin,
  stripClientAuthForCredentialedUpstream,
  withBearerOnly,
} from './credentialed-upstream';

describe('isolated mount credentialedUpstream', () => {
  it('accepts an exact https origin and rejects invalid values', () => {
    expect(
      resolveCredentialedUpstreamOrigin('https://inventory.tuturuuu.com')
    ).toBe('https://inventory.tuturuuu.com');
    for (const bad of [
      undefined,
      '',
      'http://inventory.tuturuuu.com',
      'https://inventory.tuturuuu.com/',
      'https://inventory.tuturuuu.com/api',
      'https://inventory.tuturuuu.com?a=1',
      'https://inventory.tuturuuu.com#frag',
      'https://user:pass@inventory.tuturuuu.com',
      'not-a-url',
    ]) {
      expect(() => resolveCredentialedUpstreamOrigin(bad)).toThrow();
    }
  });

  it('forwards only a proxy-minted bearer and drops Cookie for the allowed upstream', () => {
    const req = new NextRequest(
      'https://tuturuuu.com/storefront/api/v1/inventory/storefronts/demo/checkouts',
      {
        method: 'POST',
        headers: {
          cookie: 'NEXT_LOCALE=en; sb-abc-auth-token=secret',
          authorization: 'Bearer proxy-minted',
          'x-custom': 'ok',
        },
      }
    );
    const out = prepareIsolatedUpstreamRequest(req, {
      origin: 'https://inventory.tuturuuu.com',
      centralOrigin: 'https://tuturuuu.com',
      isolated: {
        ownedCookies: ['NEXT_LOCALE'],
        credentialedUpstream: (env) => env.INVENTORY_APP_URL as string,
      },
      env: { INVENTORY_APP_URL: 'https://inventory.tuturuuu.com' },
      incomingAuth: 'Bearer client-spoofed',
    });
    expect(out.headers.get('authorization')).toBe('Bearer proxy-minted');
    expect(out.headers.get('cookie')).toBeNull();
    expect(out.headers.get('x-custom')).toBe('ok');
  });

  it('drops a client-supplied bearer when the proxy did not mint a new token', () => {
    const req = new NextRequest(
      'https://tuturuuu.com/storefront/api/v1/inventory/storefronts/demo',
      {
        headers: {
          cookie: 'NEXT_LOCALE=en',
          authorization: 'Bearer client-spoofed',
        },
      }
    );
    const out = withBearerOnly(req, 'Bearer client-spoofed');
    expect(out.headers.get('authorization')).toBeNull();
    expect(out.headers.get('cookie')).toBeNull();
  });

  it('strips both Cookie and Authorization for any other non-central origin', () => {
    const req = new NextRequest('https://tuturuuu.com/storefront/api/other', {
      headers: {
        cookie: 'NEXT_LOCALE=en',
        authorization: 'Bearer proxy-minted',
      },
    });
    const out = prepareIsolatedUpstreamRequest(req, {
      origin: 'https://other.example',
      centralOrigin: 'https://tuturuuu.com',
      isolated: {
        ownedCookies: ['NEXT_LOCALE'],
        credentialedUpstream: () => 'https://inventory.tuturuuu.com',
      },
      env: {},
      incomingAuth: null,
    });
    expect(out.headers.get('cookie')).toBeNull();
    expect(out.headers.get('authorization')).toBeNull();
  });

  it('keeps default credential stripping when credentialedUpstream is omitted', () => {
    const req = new NextRequest('https://tuturuuu.com/storefront/api/other', {
      headers: {
        cookie: 'NEXT_LOCALE=en',
        authorization: 'Bearer proxy-minted',
      },
    });
    const out = prepareIsolatedUpstreamRequest(req, {
      origin: 'https://inventory.tuturuuu.com',
      centralOrigin: 'https://tuturuuu.com',
      isolated: { ownedCookies: ['NEXT_LOCALE'] },
      env: {},
      incomingAuth: null,
    });
    expect(out.headers.get('cookie')).toBeNull();
    expect(out.headers.get('authorization')).toBeNull();
  });

  it('strips client Authorization before proxy runs for non-central upstreams only', () => {
    const req = new Request(
      'https://tuturuuu.com/storefront/api/v1/inventory/orders',
      { headers: { authorization: 'Bearer client-spoofed' } }
    );
    const stripped = stripClientAuthForCredentialedUpstream(req, {
      isolated: {
        ownedCookies: ['NEXT_LOCALE'],
        credentialedUpstream: () => 'https://inventory.tuturuuu.com',
      },
      appPath: '/api/v1/inventory/orders',
      env: {},
      apiOrigin: () => 'https://inventory.tuturuuu.com',
      centralOrigin: 'https://tuturuuu.com',
    });
    expect(stripped.headers.get('authorization')).toBeNull();
  });
});
