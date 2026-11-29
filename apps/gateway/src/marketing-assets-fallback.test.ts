import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { routeFamily } from './web-route-table';
import { type CacheLike, createHandler, type Env } from './worker';

class MemoryCache implements CacheLike {
  async match() {
    return undefined;
  }
  async put() {}
}

describe('marketing-assets fallback to Web families', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['unset', undefined],
    ['malformed', 'not-a-valid-url'],
    ['non-http protocol', 'ftp://marketing.example'],
  ])(
    'preserves Cookie on Web family fallback when MARKETING_ORIGIN is %s',
    async (_label, marketingOrigin) => {
      const originFetch = vi.fn(async () => new Response('origin'));
      vi.stubGlobal('fetch', originFetch);

      const received: Request[] = [];
      const env: Env = {
        PUBLIC_HOST: 'tuturuuu.com',
        MARKETING_ORIGIN: marketingOrigin,
        WEB_FAMILY_WEB_REST: {
          fetch: async (request: Request) => {
            received.push(request);
            return new Response('web-rest');
          },
        },
      };

      const handle = createHandler({
        cache: () => new MemoryCache(),
        now: () => 0,
        manifest,
      });

      const response = await handle(
        new Request('https://tuturuuu.com/assets/app-abc.js', {
          headers: { cookie: 'sb-fixture-auth-token=session-value' },
        }),
        env
      );

      expect(originFetch).not.toHaveBeenCalled();
      expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
      expect(response.headers.get('x-gateway-family')).toBe('web-rest');
      expect(received).toHaveLength(1);
      expect(received[0]?.headers.get('cookie')).toBe(
        'sb-fixture-auth-token=session-value'
      );
    }
  );

  it('routes /assets/* dashboard subpaths through dynamic workspace routes in Web', () => {
    expect(routeFamily('/assets/tasks', manifest.locales)).toBe(
      'dashboard-apps'
    );
    expect(routeFamily('/assets/settings', manifest.locales)).toBe('dashboard');
  });
});
