import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  isStrictDocumentNavigation,
  STRICT_NAVIGATION_VARY_HEADER,
} from '../../../packages/utils/src/one-origin-routing';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';

interface StorefrontBridgeWrapContext {
  request: Request;
  mounts?: unknown;
  publicAssets?: ReadonlySet<string>;
}

type BridgeWrapResponse = (
  response: Response,
  context: StorefrontBridgeWrapContext
) => Response | Promise<Response>;

interface StorefrontBridgeConfigLike {
  mounts?: unknown;
  wrapResponse?: BridgeWrapResponse;
}

async function loadStorefrontBridgeConfig(): Promise<StorefrontBridgeConfigLike> {
  const url = pathToFileURL(
    resolve(__dirname, '../../storefront/start-bridge.config.ts')
  ).href;
  const mod = (await import(/* @vite-ignore */ url)) as {
    default?: StorefrontBridgeConfigLike;
  };
  if (!mod.default) {
    throw new Error(
      'apps/storefront/start-bridge.config.ts has no default export'
    );
  }
  return mod.default;
}
import {
  APP_PUBLIC_ASSETS,
  classifySubdomainMachinePath,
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

const STOREFRONT_ALIAS_HOSTS = [
  'storefront.tuturuuu.com',
  'stores.tuturuuu.com',
  'storefronts.tuturuuu.com',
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

const BEHAVIORAL_MACHINE_PROBES = [
  ...EXPECTED_STOREFRONT_MACHINE_PREFIXES,
  ...EXPECTED_STOREFRONT_MACHINE_PREFIXES.map((prefix) => `${prefix}/nested`),
  ...EXPECTED_STOREFRONT_MACHINE_PREFIXES.map(
    (prefix) => `/en${prefix}/nested`
  ),
  ...EXPECTED_STOREFRONT_MACHINE_PREFIXES.map(
    (prefix) => `/vi${prefix}/nested`
  ),
  '/api/build-info',
  '/en/api/build-info',
  '/vi/api/build-info',
  '//api/build-info',
  '/API/build-info',
  '/EN/API/build-info',
  '/api.',
  '/en/api.',
  '/%61pi/build-info',
  '/%2561pi/build-info',
  '/api%2Fbuild-info',
  '/api%5Cbuild-info',
  '/api%252Fbuild-info',
  '/api%00',
  '/%2Fapi',
  '/%5Cevil.com',
  '/robots.txt',
  '/en/robots.txt',
  '/vi/robots.txt',
] as const;

const BEHAVIORAL_NAV_PROBES = ['/demo', '/en/demo', '/vi/demo'] as const;

function parseCommittedRedirectApps(jsonc: string): string[] {
  const match = /"SUBDOMAIN_REDIRECT_APPS"\s*:\s*"([^"]*)"/u.exec(jsonc);
  if (!match) {
    throw new Error(
      'Unable to parse SUBDOMAIN_REDIRECT_APPS from wrangler.subdomain-redirect.jsonc'
    );
  }
  return match[1]!
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Behavioral parity verification against Storefront's `wrapResponse` hook:
 * executes real requests for every entry in `CANONICAL_MACHINE_PATH_PREFIXES`
 * (plus nested, localized, encoded and case variants and POST) and for document
 * navigations across all alias hosts. Always enforces the activation hold when
 * any Storefront label is listed in `wrangler.subdomain-redirect.jsonc`.
 */
async function verifyStorefrontBridgeParity(
  wrapResponse: BridgeWrapResponse,
  mounts: unknown,
  committedRedirectApps: readonly string[]
) {
  const redirectedMachine: string[] = [];
  let totalMachineChecks = 0;

  for (const host of STOREFRONT_ALIAS_HOSTS) {
    for (const navPath of BEHAVIORAL_NAV_PROBES) {
      const request = new Request(`https://${host}${navPath}`, {
        method: 'GET',
        headers: DOC_NAV,
      });
      const response = await wrapResponse(new Response('ok', { status: 200 }), {
        request,
        mounts,
        publicAssets: STOREFRONT_PUBLIC_ASSETS,
      });
      if (
        response.status !== 307 ||
        response.headers.get('location') !==
          `https://store.tuturuuu.com${navPath}`
      ) {
        throw new Error(
          `Storefront alias ${host}${navPath} failed to redirect document navigation (status=${response.status}, location=${response.headers.get('location')})`
        );
      }
    }

    for (const machinePath of BEHAVIORAL_MACHINE_PROBES) {
      totalMachineChecks += 1;
      const request = new Request(`https://${host}${machinePath}`, {
        method: 'GET',
        headers: DOC_NAV,
      });
      const response = await wrapResponse(new Response('ok', { status: 200 }), {
        request,
        mounts,
        publicAssets: STOREFRONT_PUBLIC_ASSETS,
      });
      if (
        (response.status >= 300 && response.status < 400) ||
        response.headers.get('location') !== null
      ) {
        redirectedMachine.push(`${host}${machinePath} -> ${response.status}`);
      }
    }

    totalMachineChecks += 1;
    const postReq = new Request(`https://${host}/demo`, {
      method: 'POST',
      headers: DOC_NAV,
      body: '{}',
    });
    const postRes = await wrapResponse(new Response('ok', { status: 200 }), {
      request: postReq,
      mounts,
      publicAssets: STOREFRONT_PUBLIC_ASSETS,
    });
    if (
      (postRes.status >= 300 && postRes.status < 400) ||
      postRes.headers.get('location') !== null
    ) {
      redirectedMachine.push(`POST ${host}/demo -> ${postRes.status}`);
    }
  }

  // Unconditional activation hold check: no Storefront label may be activated
  // while Storefront's alias handler still redirects any machine/non-nav probe.
  if (redirectedMachine.length > 0) {
    for (const label of STOREFRONT_LABELS) {
      if (committedRedirectApps.includes(label)) {
        throw new Error(
          `Cannot activate ${label} in wrangler.subdomain-redirect.jsonc while Storefront alias wrapResponse redirects machine/non-nav requests (e.g. ${redirectedMachine[0]})`
        );
      }
    }
    // Partial machine-path filtering (e.g. a dropped prefix) fails closed even
    // before activation so prefix drift is caught immediately.
    if (redirectedMachine.length < totalMachineChecks) {
      throw new Error(
        `Storefront alias wrapResponse has partial machine-path parity drift (${redirectedMachine.length}/${totalMachineChecks} failed, e.g. ${redirectedMachine[0]})`
      );
    }
  }
}

function makeParityStorefrontWrap(
  prefixes: readonly string[],
  classifier: (pathname: string, list: readonly string[]) => boolean = (
    pathname,
    list
  ) =>
    classifyMachinePath(pathname, list, {
      publicAssets: STOREFRONT_PUBLIC_ASSETS,
    }).machine
): BridgeWrapResponse {
  const aliases = new Set<string>(STOREFRONT_ALIAS_HOSTS);
  return (response, { request }) => {
    const url = new URL(request.url);
    const shouldRedirect =
      aliases.has(url.hostname) &&
      isStrictDocumentNavigation(request) &&
      !classifier(url.pathname, prefixes);
    if (shouldRedirect) {
      const rawQuery = request.url.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '';
      return new Response(null, {
        status: 307,
        headers: {
          Location: `https://store.tuturuuu.com${url.pathname}${rawQuery}`,
        },
      });
    }
    return new Response(response.body, response);
  };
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

describe('Storefront legacy redirect declarations and behavioral machine-path parity', () => {
  it.each(STOREFRONT_LABELS)(
    'declares apps/gateway/redirect-apps/%s.json at 307 with alias parity activation prerequisite',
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
        'Activation prerequisite: Storefront alias wrapResponse must gate on isStrictDocumentNavigation and classifyMachinePath'
      );
    }
  );

  it('verifies behavioral parity against the imported Storefront bridge config and enforces the unconditional activation hold', async () => {
    expect(MACHINE_PATH_PREFIXES).toBe(CANONICAL_MACHINE_PATH_PREFIXES);
    expect([...CANONICAL_MACHINE_PATH_PREFIXES].sort()).toEqual(
      [...EXPECTED_STOREFRONT_MACHINE_PREFIXES].sort()
    );
    expect(APP_PUBLIC_ASSETS.get('storefront')).toBe(STOREFRONT_PUBLIC_ASSETS);
    expect([...STOREFRONT_PUBLIC_ASSETS]).toContain('/robots.txt');

    const storefrontBridgeConfig = await loadStorefrontBridgeConfig();
    const wrapResponse = storefrontBridgeConfig.wrapResponse;
    expect(wrapResponse).toBeTypeOf('function');

    const committedRedirectApps = parseCommittedRedirectApps(
      readFileSync(
        resolve(__dirname, '../wrangler.subdomain-redirect.jsonc'),
        'utf8'
      )
    );

    // Call the REAL imported Storefront wrapResponse directly against committed apps.
    await verifyStorefrontBridgeParity(
      wrapResponse!,
      storefrontBridgeConfig.mounts,
      committedRedirectApps
    );

    // Activating any Storefront label against the current un-gated Storefront module
    // MUST fail unconditionally.
    for (const label of STOREFRONT_LABELS) {
      await expect(
        verifyStorefrontBridgeParity(
          wrapResponse!,
          storefrontBridgeConfig.mounts,
          [label]
        )
      ).rejects.toThrow(new RegExp(`Cannot activate ${label}`, 'u'));
    }

    // Full behavioral parity handler passes across all 4 activated labels.
    await expect(
      verifyStorefrontBridgeParity(
        makeParityStorefrontWrap(CANONICAL_MACHINE_PATH_PREFIXES),
        storefrontBridgeConfig.mounts,
        STOREFRONT_LABELS
      )
    ).resolves.toBeUndefined();

    // Mutant 1: dropping a single prefix from Storefront's set MUST fail (activated and unactivated).
    const droppedPrefixWrap = makeParityStorefrontWrap(
      CANONICAL_MACHINE_PATH_PREFIXES.filter((p) => p !== '/sitemap.xml')
    );
    await expect(
      verifyStorefrontBridgeParity(
        droppedPrefixWrap,
        storefrontBridgeConfig.mounts,
        ['store']
      )
    ).rejects.toThrow(/Cannot activate store/u);
    await expect(
      verifyStorefrontBridgeParity(
        droppedPrefixWrap,
        storefrontBridgeConfig.mounts,
        []
      )
    ).rejects.toThrow(/partial machine-path parity drift/u);

    // Mutant 2: stubbing the classifier to return false MUST fail when activated.
    const stubbedFalseWrap = makeParityStorefrontWrap(
      CANONICAL_MACHINE_PATH_PREFIXES,
      () => false
    );
    await expect(
      verifyStorefrontBridgeParity(
        stubbedFalseWrap,
        storefrontBridgeConfig.mounts,
        ['store']
      )
    ).rejects.toThrow(/Cannot activate store/u);

    // Mutant 3: breaking navigation redirects MUST fail.
    const noNavRedirectWrap: BridgeWrapResponse = (response) =>
      new Response(response.body, response);
    await expect(
      verifyStorefrontBridgeParity(
        noNavRedirectWrap,
        storefrontBridgeConfig.mounts,
        []
      )
    ).rejects.toThrow(/failed to redirect document navigation/u);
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
        'classifies %s %s as document and redirects to /storefront%s at 307 canary',
        async (method, path, suffix) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(classifySubdomainMachinePath(label, pathname).machine).toBe(
            false
          );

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

      it.each(BEHAVIORAL_MACHINE_PROBES)(
        'classifies %s as machine and never redirects',
        async (path) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(classifySubdomainMachinePath(label, pathname).machine).toBe(
            true
          );

          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status).toBe(200);
          expect(response.headers.get('location')).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }
      );

      it.each([
        ['POST', '/demo', DOC_NAV, '{}'],
        ['PUT', '/demo', DOC_NAV, '{}'],
        ['PATCH', '/demo', DOC_NAV, '{}'],
        ['DELETE', '/demo', DOC_NAV, undefined],
        [
          'GET',
          '/demo',
          { 'sec-fetch-mode': 'cors', accept: 'application/json' },
          undefined,
        ],
        ['GET', '/demo', { ...DOC_NAV, 'sec-purpose': 'prefetch' }, undefined],
        [
          'GET',
          '/demo',
          { ...DOC_NAV, 'x-requested-with': 'XMLHttpRequest' },
          undefined,
        ],
        ['GET', '/demo', { ...DOC_NAV, rsc: '1' }, undefined],
        ['GET', '/demo', { ...DOC_NAV, 'x-tsr-serverfn': '1' }, undefined],
      ] as const)(
        'forwards %s non-navigation traffic without issuing a gateway redirect',
        async (method, path, headers, body) => {
          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}${path}`, {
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

      it('passes downstream upstream responses with merged Vary (activation requires Storefront alias parity first)', async () => {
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
        expect(response.status).toBe(404);
        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-upstream-sentinel')).toBe(
          'storefront-fixed-head'
        );
        expect(response.headers.get('vary')).toBe(
          STRICT_NAVIGATION_VARY_HEADER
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
