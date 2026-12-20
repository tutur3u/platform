import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { STRICT_NAVIGATION_VARY_HEADER } from '../../../packages/utils/src/one-origin-routing';
import {
  BEHAVIORAL_MACHINE_PROBES,
  BEHAVIORAL_NAV_PROBES,
  buildPerPrefixMachineProbes,
  DOC_NAV,
  EXPECTED_STOREFRONT_MACHINE_PREFIXES,
  EXTRA_MACHINE_PROBES,
  parseCommittedRedirectApps,
  readCommittedRedirectConfigJsonc,
  STOREFRONT_LABELS,
} from './storefront-redirect-probes.test-helpers';
import {
  classifySubdomainMachinePath,
  handleSubdomainRedirect,
} from './subdomain-redirect';

function setup(
  label: string,
  status: string | undefined = '307',
  upstream?: (request: Request) => Promise<Response>,
  redirectApps: string = label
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
      SUBDOMAIN_REDIRECT_APPS: redirectApps,
      [`APP_${key}`]: { fetch },
      ...(status === undefined
        ? {}
        : { [`${key}_LEGACY_REDIRECT_STATUS`]: status }),
    },
  };
}

const COMMITTED_REDIRECT_CONFIG_JSONC = readCommittedRedirectConfigJsonc();

describe('Storefront legacy redirect declarations and routing', () => {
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

  describe.each(STOREFRONT_LABELS)(
    '%s.tuturuuu.com -> /storefront',
    (label) => {
      const origin = `https://${label}.tuturuuu.com`;
      const committedApps = parseCommittedRedirectApps(
        COMMITTED_REDIRECT_CONFIG_JSONC
      );
      const unlistedAllowlist = committedApps
        .filter(
          (app) => !(STOREFRONT_LABELS as readonly string[]).includes(app)
        )
        .join(',');

      it('passes through everything without redirecting when unlisted in SUBDOMAIN_REDIRECT_APPS', async () => {
        for (const path of [
          '/',
          ...BEHAVIORAL_NAV_PROBES,
          ...BEHAVIORAL_MACHINE_PROBES,
        ]) {
          const { env, fetch } = setup(
            label,
            undefined,
            undefined,
            unlistedAllowlist
          );
          const request = new Request(`${origin}${path}`, {
            method: 'GET',
            headers: DOC_NAV,
          });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status, `unlisted GET ${origin}${path}`).toBe(200);
          expect(
            response.headers.get('location'),
            `unlisted GET ${origin}${path}`
          ).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }

        const { env, fetch } = setup(
          label,
          undefined,
          undefined,
          unlistedAllowlist
        );
        const postRequest = new Request(`${origin}/demo`, {
          method: 'POST',
          headers: DOC_NAV,
          body: '{}',
        });
        const postResponse = await handleSubdomainRedirect(postRequest, env);
        expect(postResponse.status).toBe(200);
        expect(postResponse.headers.get('location')).toBeNull();
        expect(fetch).toHaveBeenCalledExactlyOnceWith(postRequest);
      });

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
        'when listed, classifies %s %s as document and redirects to /storefront%s at 307 canary',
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

      it.each(EXPECTED_STOREFRONT_MACHINE_PREFIXES)(
        'when listed, classifies %s (exact, nested, localized, case and encoded variants) as machine and never redirects',
        async (prefix) => {
          const variants = buildPerPrefixMachineProbes([prefix]);
          for (const path of variants) {
            const pathname = new URL(`${origin}${path}`).pathname;
            expect(
              classifySubdomainMachinePath(label, pathname).machine,
              `${origin}${path}`
            ).toBe(true);

            const { env, fetch } = setup(label, '307');
            const request = new Request(`${origin}${path}`, {
              headers: DOC_NAV,
            });
            const response = await handleSubdomainRedirect(request, env);
            expect(response.status, `${origin}${path}`).toBe(200);
            expect(
              response.headers.get('location'),
              `${origin}${path}`
            ).toBeNull();
            expect(response.headers.get('vary'), `${origin}${path}`).toBe(
              STRICT_NAVIGATION_VARY_HEADER
            );
            expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
          }
        }
      );

      it.each(EXTRA_MACHINE_PROBES)(
        'when listed, classifies edge machine path %s as machine and never redirects',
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
          expect(response.headers.get('vary')).toBe(
            STRICT_NAVIGATION_VARY_HEADER
          );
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
        'when listed, forwards %s non-navigation traffic without issuing a gateway redirect',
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
