import { describe, expect, it, vi } from 'vitest';
import { STRICT_NAVIGATION_VARY_HEADER } from '../../../packages/utils/src/one-origin-routing';
import { handleSubdomainRedirect } from './subdomain-redirect';

const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

describe('Strict canonical subdomain redirect pass-through Vary and edge cases', () => {
  describe.each([
    ['playground', '/playground'],
    ['research', '/research'],
    ['pay', '/pay'],
    ['chat', '/chat'],
    ['cms', '/cms'],
  ])('%s -> %s', (app, base) => {
    const origin = `https://${app}.tuturuuu.com`;

    it('merges STRICT_NAVIGATION_VARY into pass-through responses without dropping upstream Vary or altering Vary: *', async () => {
      const makeEnv = (upstreamResponse: () => Response) => ({
        SUBDOMAIN_REDIRECT_APPS: app,
        [`${app.toUpperCase()}_LEGACY_REDIRECT_STATUS`]: '307',
        [`APP_${app.toUpperCase()}`]: {
          fetch: vi.fn(async () => upstreamResponse()),
        },
      });
      const rscRequest = () =>
        new Request(`${origin}/en/x/`, {
          headers: { ...DOC_NAV, rsc: '1' },
        });

      // 0. Baseline control: plain document navigation redirects to canonical base.
      const redirected = await handleSubdomainRedirect(
        new Request(`${origin}/en/x/`, { headers: DOC_NAV }),
        makeEnv(() => new Response('unexpected', { status: 500 }))
      );
      expect(redirected.status).toBe(307);
      expect(redirected.headers.get('location')).toBe(
        `https://tuturuuu.com${base}/en/x`
      );
      expect(redirected.headers.get('vary')).toBe(
        STRICT_NAVIGATION_VARY_HEADER
      );

      // 1. Pass-through with no Vary gets the full STRICT_NAVIGATION_VARY set.
      const noVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => new Response('ok', { status: 200 }))
      );
      expect(noVary.status).toBe(200);
      expect(noVary.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);

      // 2. Pass-through with existing Vary keeps its tokens plus the full set (case-insensitive de-dup).
      const withVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(
          () =>
            new Response('ok', {
              status: 200,
              headers: { Vary: 'Origin, accept-encoding, accept' },
            })
        )
      );
      const mergedTokens = (withVary.headers.get('vary') ?? '')
        .split(',')
        .map((t) => t.trim());
      expect(mergedTokens.slice(0, 3)).toEqual([
        'Origin',
        'accept-encoding',
        'accept',
      ]);
      const mergedLower = mergedTokens.map((t) => t.toLowerCase());
      expect(new Set(mergedLower).size).toBe(mergedLower.length);
      for (const selector of STRICT_NAVIGATION_VARY_HEADER.split(',').map((t) =>
        t.trim().toLowerCase()
      )) {
        expect(mergedLower).toContain(selector);
      }

      // 3. Pass-through with Vary: * preserves * unchanged.
      const starVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(
          () =>
            new Response('ok', {
              status: 200,
              headers: { Vary: '*' },
            })
        )
      );
      expect(starVary.headers.get('vary')).toBe('*');

      // 4. Immutable upstream responses (Response.redirect) are cloned safely.
      const immutable = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => Response.redirect('https://tuturuuu.com/other', 307))
      );
      expect(immutable.status).toBe(307);
      expect(immutable.headers.get('location')).toBe(
        'https://tuturuuu.com/other'
      );
      expect(immutable.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);

      // 5. Multiple Set-Cookie headers are preserved without collapsing.
      const multiCookie = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => {
          const headers = new Headers();
          headers.append('Set-Cookie', 'a=1; Path=/; HttpOnly');
          headers.append('Set-Cookie', 'b=2; Path=/; Secure');
          return new Response('ok', { status: 200, headers });
        })
      );
      expect(multiCookie.headers.getSetCookie()).toEqual([
        'a=1; Path=/; HttpOnly',
        'b=2; Path=/; Secure',
      ]);
      expect(multiCookie.headers.get('vary')).toBe(
        STRICT_NAVIGATION_VARY_HEADER
      );

      // 6. Streaming bodies pass through incrementally without buffering.
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      const streamed = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => new Response(stream, { status: 200 }))
      );
      expect(streamed.status).toBe(200);
      expect(streamed.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
      const reader = streamed.body!.getReader();
      controller.enqueue(new TextEncoder().encode('chunk-1'));
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toBe('chunk-1');
      controller.enqueue(new TextEncoder().encode('chunk-2'));
      controller.close();
      const second = await reader.read();
      expect(new TextDecoder().decode(second.value)).toBe('chunk-2');
      expect((await reader.read()).done).toBe(true);

      // 7. HEAD, 204, and 304 pass-through responses keep null body + merged Vary.
      for (const [method, status] of [
        ['HEAD', 200],
        ['GET', 204],
        ['GET', 304],
      ] as const) {
        const res = await handleSubdomainRedirect(
          new Request(`${origin}/en/x/`, {
            method,
            headers: { ...DOC_NAV, rsc: '1' },
          }),
          makeEnv(() => new Response(null, { status }))
        );
        expect(res.status).toBe(status);
        expect(res.body).toBeNull();
        expect(res.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
      }

      // 8. Status 101 WebSocket upgrade responses are returned untouched.
      const upgradeResp = {
        status: 101,
        statusText: 'Switching Protocols',
        headers: new Headers({ Upgrade: 'websocket' }),
        body: null,
      } as unknown as Response;
      const ws = await handleSubdomainRedirect(
        new Request(`${origin}/en/x/`, {
          headers: { ...DOC_NAV, upgrade: 'websocket' },
        }),
        makeEnv(() => upgradeResp)
      );
      expect(ws).toBe(upgradeResp);
      expect(ws.status).toBe(101);
    });
  });
});
