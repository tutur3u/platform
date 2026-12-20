import { describe, expect, it, vi } from 'vitest';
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
        body: '{"cart":"c1"}',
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

  it('validates the credentialedUpstream pin even when origin coincides with centralOrigin', () => {
    const req = new NextRequest(
      'https://tuturuuu.com/storefront/api/v1/inventory/orders',
      { headers: { authorization: 'Bearer proxy-minted' } }
    );
    expect(() =>
      prepareIsolatedUpstreamRequest(req, {
        origin: 'https://tuturuuu.com',
        centralOrigin: 'https://tuturuuu.com',
        isolated: {
          ownedCookies: ['NEXT_LOCALE'],
          credentialedUpstream: (env) => {
            if (env.INVENTORY_APP_URL !== 'https://inventory.tuturuuu.com') {
              throw new Error('pinned origin mismatch');
            }
            return env.INVENTORY_APP_URL;
          },
        },
        env: { INVENTORY_APP_URL: 'https://tuturuuu.com' },
        incomingAuth: null,
      })
    ).toThrow(/pinned origin mismatch/u);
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

  it('preserves POST body bytes when stripping client Authorization before proxy runs', async () => {
    const payload = JSON.stringify({ cartId: 'cart-123', qty: 2 });
    const req = new Request(
      'https://tuturuuu.com/storefront/api/v1/inventory/storefronts/demo/checkouts',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer client-spoofed',
          'content-type': 'application/json',
        },
        body: payload,
      }
    );
    const stripped = stripClientAuthForCredentialedUpstream(req, {
      isolated: {
        ownedCookies: ['NEXT_LOCALE'],
        credentialedUpstream: () => 'https://inventory.tuturuuu.com',
      },
      appPath: '/api/v1/inventory/storefronts/demo/checkouts',
      env: {},
      apiOrigin: () => 'https://inventory.tuturuuu.com',
      centralOrigin: () => 'https://tuturuuu.com',
    });
    expect(stripped.headers.get('authorization')).toBeNull();
    expect(await stripped.text()).toBe(payload);
  });

  it('does not invoke centralOrigin resolver when credentialedUpstream is not configured', () => {
    const centralOrigin = vi.fn(() => 'https://tuturuuu.com');
    const req = new Request('https://tuturuuu.com/app/api/items', {
      headers: { authorization: 'Bearer caller' },
    });
    const out = stripClientAuthForCredentialedUpstream(req, {
      isolated: { ownedCookies: ['NEXT_LOCALE'] },
      appPath: '/api/items',
      env: {},
      apiOrigin: () => 'https://other.example',
      centralOrigin,
    });
    expect(out).toBe(req);
    expect(centralOrigin).not.toHaveBeenCalled();
  });
});
