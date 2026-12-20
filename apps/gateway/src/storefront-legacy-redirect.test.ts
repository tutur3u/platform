import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';
import {
  APP_PUBLIC_ASSETS,
  handleSubdomainRedirect,
  MACHINE_PATH_PREFIXES,
} from './subdomain-redirect';

const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

const STOREFRONT_LABELS = [
  'store',
  'stores',
  'storefronts',
  'storefront',
] as const;

/**
 * Exact Storefront alias machine-path list (G13 parity with
 * `ALIAS_MACHINE_PATH_PREFIXES` in `apps/storefront/start-bridge.config.ts`).
 */
const EXPECTED_STOREFRONT_MACHINE_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_fn',
  '/_serverFn',
  '/_next',
  '/_rum',
  '/auth',
  '/verify-token',
  '/apple-app-site-association',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/serwist',
  '/offline.html',
  '/site.webmanifest',
] as const;

function extractStringArrayConstant(
  source: string,
  name: string
): string[] | null {
  const match = new RegExp(
    `(?:export\\s+)?const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`,
    'u'
  ).exec(source);
  if (!match) return null;
  return [...match[1]!.matchAll(/['"]([^'"]+)['"]/gu)].map(
    (entry) => entry[1]!
  );
}

function setup(label: string, status: string | undefined = '307') {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(
        `${label} ${request.method} ${new URL(request.url).pathname}`,
        {
          status: 200,
        }
      )
  );
  const key = label.toUpperCase();
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: label,
      [`APP_${key}`]: { fetch },
      ...(status === undefined
        ? {}
        : { [`${key}_LEGACY_REDIRECT_STATUS`]: status }),
    },
  };
}

describe('Storefront legacy redirect declarations and G13 parity (S2)', () => {
  it.each(STOREFRONT_LABELS)(
    'declares apps/gateway/redirect-apps/%s.json bound to tuturuuu-storefront at 307',
    (label) => {
      const declaration = JSON.parse(
        readFileSync(
          resolve(__dirname, `../redirect-apps/${label}.json`),
          'utf8'
        )
      );
      expect(declaration).toEqual({
        service: 'tuturuuu-storefront',
        status: '307',
      });
    }
  );

  it('matches Storefront alias machine-path list and publicAssets exactly', () => {
    const utilsSource = readFileSync(
      resolve(__dirname, '../../../packages/utils/src/one-origin-routing.ts'),
      'utf8'
    );
    const utilsParsed = extractStringArrayConstant(
      utilsSource,
      'CANONICAL_MACHINE_PATH_PREFIXES'
    );
    expect(utilsParsed).toEqual([...MACHINE_PATH_PREFIXES]);
    expect([...MACHINE_PATH_PREFIXES].sort()).toEqual(
      [...EXPECTED_STOREFRONT_MACHINE_PREFIXES].sort()
    );

    const storefrontConfigSource = readFileSync(
      resolve(__dirname, '../../storefront/start-bridge.config.ts'),
      'utf8'
    );
    const storefrontParsed = extractStringArrayConstant(
      storefrontConfigSource,
      'ALIAS_MACHINE_PATH_PREFIXES'
    );
    if (storefrontParsed !== null) {
      expect([...storefrontParsed].sort()).toEqual(
        [...MACHINE_PATH_PREFIXES].sort()
      );
    }

    // Verify the source extractor catches mismatches against the Storefront format.
    const synthetic = `export const ALIAS_MACHINE_PATH_PREFIXES = [\n${EXPECTED_STOREFRONT_MACHINE_PREFIXES.map((p) => `  '${p}',`).join('\n')}\n] as const;`;
    expect(
      extractStringArrayConstant(synthetic, 'ALIAS_MACHINE_PATH_PREFIXES')
    ).toEqual([...MACHINE_PATH_PREFIXES]);

    // Storefront publicAssets must be wired into APP_PUBLIC_ASSETS for storefront.
    expect(APP_PUBLIC_ASSETS.get('storefront')).toBe(STOREFRONT_PUBLIC_ASSETS);
    expect([...STOREFRONT_PUBLIC_ASSETS]).toContain('/robots.txt');
  });

  describe.each(STOREFRONT_LABELS)(
    '%s.tuturuuu.com -> /storefront',
    (label) => {
      const origin = `https://${label}.tuturuuu.com`;

      it.each([
        ['GET', '/', ''],
        ['HEAD', '/', ''],
        ['GET', '/demo', '/demo'],
        ['GET', '/demo/', '/demo'],
        ['GET', '/en/demo/', '/en/demo'],
        [
          'GET',
          '/vi/demo/products/p1/?q=a%2Fb&q=2&space=a%20b',
          '/vi/demo/products/p1?q=a%2Fb&q=2&space=a%20b',
        ],
        ['GET', '/store/demo/cart/?ref=1', '/store/demo/cart?ref=1'],
      ] as const)(
        'redirects %s %s to /storefront%s at 307 canary',
        async (method, path, suffix) => {
          const { env, fetch } = setup(label, '307');
          const response = await handleSubdomainRedirect(
            new Request(`${origin}${path}`, { method, headers: DOC_NAV }),
            env
          );
          expect(response.status).toBe(307);
          expect(response.headers.get('location')).toBe(
            `https://tuturuuu.com/storefront${suffix}`
          );
          expect(response.headers.get('cache-control')).toBe('no-store');
          expect(response.headers.get('strict-transport-security')).toBe(
            'max-age=63072000'
          );
          expect(fetch).not.toHaveBeenCalled();
        }
      );

      it.each([
        ...EXPECTED_STOREFRONT_MACHINE_PREFIXES.flatMap((prefix) => [
          prefix === '/api' ? '/api/build-info' : prefix,
          `/en${prefix === '/api' ? '/api/build-info' : prefix}`,
          `/vi${prefix === '/api' ? '/api/build-info' : prefix}`,
        ]),
        '/API/BUILD-INFO',
        '//api/build-info',
        '/EN//API/build-info',
        '/api/v1/inventory/square/webhook/wh_1',
        '/api/v1/inventory/square/pos/callback?data=1',
        '/_SERVERFN/action',
        '/FAVICON.ICO',
        '/SITEMAP.XML',
        '/ROBOTS.TXT',
        ...STOREFRONT_PUBLIC_ASSETS,
      ])('never redirects machine path %s (G13)', async (path) => {
        const { env, fetch } = setup(label, '307');
        const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
        const response = await handleSubdomainRedirect(request, env);
        expect(response.status, `${label}${path}`).toBe(200);
        expect(response.headers.get('location'), `${label}${path}`).toBeNull();
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      });

      it.each([
        ['POST', DOC_NAV, 'payload'],
        ['PUT', DOC_NAV, 'payload'],
        ['PATCH', DOC_NAV, 'payload'],
        ['DELETE', DOC_NAV, undefined],
        ['GET', { ...DOC_NAV, accept: 'application/json' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-fetch-mode': 'cors' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-purpose': 'prefetch' }, undefined],
      ] as const)(
        'never redirects %s non-navigation traffic',
        async (method, headers, body) => {
          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}/en/demo/`, {
            method,
            headers,
            ...(body === undefined ? {} : { body }),
          });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status).toBe(200);
          expect(response.headers.get('location')).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }
      );
    }
  );

  it('refuses storefront.tutur3u.com when SHARED_HOST is tuturuuu.com', async () => {
    const { env, fetch } = setup('storefront', '307');
    const response = await handleSubdomainRedirect(
      new Request('https://storefront.tutur3u.com/demo', { headers: DOC_NAV }),
      env
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
