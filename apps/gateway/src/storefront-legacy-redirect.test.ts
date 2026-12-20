import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
} from '../../../packages/utils/src/one-origin-routing';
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
  const items = [...match[1]!.matchAll(/['"]([^'"]+)['"]/gu)].map(
    (entry) => entry[1]!
  );
  return items.length > 0 ? items : null;
}

function setup(
  label: string,
  status: string | undefined = '307',
  upstream?: (request: Request) => Promise<Response>
) {
  const fetch = vi.fn(
    upstream ??
      (async (request: Request) =>
        new Response(
          `upstream ${label} ${request.method} ${new URL(request.url).pathname}`,
          { status: 200 }
        ))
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
    'declares apps/gateway/redirect-apps/%s.json at 307 with LS activation prerequisite',
    (label) => {
      const declaration = JSON.parse(
        readFileSync(
          resolve(__dirname, `../redirect-apps/${label}.json`),
          'utf8'
        )
      );
      expect(declaration.service).toBe('tuturuuu-storefront');
      expect(declaration.status).toBe('307');
      expect(declaration.notes).toContain(
        'S2 activation requires LS >= fixed head'
      );
    }
  );

  it('shares CANONICAL_MACHINE_PATH_PREFIXES and Storefront host inventory without silent skips', () => {
    // Gateway MUST re-export the exact shared packages/utils constant.
    expect(MACHINE_PATH_PREFIXES).toBe(CANONICAL_MACHINE_PATH_PREFIXES);

    const utilsSource = readFileSync(
      resolve(__dirname, '../../../packages/utils/src/one-origin-routing.ts'),
      'utf8'
    );
    const utilsParsed = extractStringArrayConstant(
      utilsSource,
      'CANONICAL_MACHINE_PATH_PREFIXES'
    );
    expect(utilsParsed).not.toBeNull();
    expect([...(utilsParsed ?? [])].sort()).toEqual(
      [...EXPECTED_STOREFRONT_MACHINE_PREFIXES].sort()
    );

    // Every verified Storefront host label must be present in Storefront's own config.
    const storefrontConfigSource = readFileSync(
      resolve(__dirname, '../../storefront/start-bridge.config.ts'),
      'utf8'
    );
    for (const host of [
      'store.tuturuuu.com',
      'storefront.tuturuuu.com',
      'stores.tuturuuu.com',
      'storefronts.tuturuuu.com',
    ]) {
      expect(storefrontConfigSource, host).toContain(`'${host}'`);
    }

    // If Storefront declares ALIAS_MACHINE_PATH_PREFIXES, an unparseable or mismatched
    // constant must fail immediately (never skip).
    if (storefrontConfigSource.includes('ALIAS_MACHINE_PATH_PREFIXES')) {
      const storefrontParsed = extractStringArrayConstant(
        storefrontConfigSource,
        'ALIAS_MACHINE_PATH_PREFIXES'
      );
      expect(storefrontParsed).not.toBeNull();
      expect([...(storefrontParsed ?? [])].sort()).toEqual(
        [...CANONICAL_MACHINE_PATH_PREFIXES].sort()
      );
    }

    // Storefront publicAssets must be wired directly into APP_PUBLIC_ASSETS.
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
        ['GET', '/apix', '/apix'],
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
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(
            classifyMachinePath(pathname, CANONICAL_MACHINE_PATH_PREFIXES, {
              publicAssets: STOREFRONT_PUBLIC_ASSETS,
            }).machine
          ).toBe(false);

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
        '/api.',
        '/en/api.',
        '/API/BUILD-INFO',
        '//api/build-info',
        '/EN//API/build-info',
        '/%61pi/build-info',
        '/en/%61pi/build-info',
        '/api%2Fbuild-info',
        '/api%5Cbuild-info',
        '/api%252Fbuild-info',
        '/api%00',
        '/bad%ZZ',
        '/%2e%2e/api/build-info',
        '/api/v1/inventory/square/webhook/wh_1',
        '/api/v1/inventory/square/pos/callback?data=1',
        '/_SERVERFN/action',
        '/FAVICON.ICO',
        '/SITEMAP.XML',
        '/ROBOTS.TXT',
        '/en/robots.txt',
        '/vi/robots.txt',
        ...STOREFRONT_PUBLIC_ASSETS,
      ])(
        'agrees with classifyMachinePath and forwards %s (G13)',
        async (path) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(
            classifyMachinePath(pathname, CANONICAL_MACHINE_PATH_PREFIXES, {
              publicAssets: STOREFRONT_PUBLIC_ASSETS,
            }).machine,
            `${label}${path}`
          ).toBe(true);

          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status, `${label}${path}`).toBe(200);
          expect(
            response.headers.get('location'),
            `${label}${path}`
          ).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }
      );

      it.each([
        ['POST', DOC_NAV, 'payload'],
        ['PUT', DOC_NAV, 'payload'],
        ['PATCH', DOC_NAV, 'payload'],
        ['DELETE', DOC_NAV, undefined],
        ['GET', { ...DOC_NAV, accept: 'application/json' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-fetch-mode': 'cors' }, undefined],
        [
          'GET',
          { ...DOC_NAV, 'x-requested-with': 'XMLHttpRequest' },
          undefined,
        ],
        ['GET', { ...DOC_NAV, rsc: '1' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-purpose': 'prefetch' }, undefined],
      ] as const)(
        'forwards %s non-navigation traffic without issuing a gateway redirect',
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

      it('passes downstream upstream responses verbatim (proving why S2 activation requires LS >= fixed head)', async () => {
        const downstream = new Response(null, {
          status: 404,
          headers: { 'x-upstream-sentinel': 'storefront-fixed-head' },
        });
        const { env, fetch } = setup(label, '307', async () => downstream);
        const request = new Request(`${origin}/api/build-info`, {
          method: 'POST',
          headers: DOC_NAV,
          body: '{}',
        });
        const response = await handleSubdomainRedirect(request, env);
        expect(response).toBe(downstream);
        expect(response.headers.get('x-upstream-sentinel')).toBe(
          'storefront-fixed-head'
        );
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      });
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
