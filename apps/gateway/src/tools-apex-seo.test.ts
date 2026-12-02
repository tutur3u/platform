import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createPageMetadata } from '../../../packages/utils/src/common/page-metadata';
import seoPolicy from '../../../packages/utils/src/seo-policy.json';
import {
  type AppSeoPolicy,
  PRIVATE_ROBOTS_HEADER,
  robotsForUrl,
} from '../../../packages/utils/src/seo-robots';
import { handleSubdomainRedirect } from './subdomain-redirect';

const TOOLS = resolve(__dirname, '../../tools');
const NAVIGATION = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };

/** The robots policy literal the Tools Worker actually serves with. */
function workerSeoPolicy(): AppSeoPolicy {
  const source = readFileSync(`${TOOLS}/cloudflare/worker.ts`, 'utf8');
  const literal = source.match(/const seoPolicy = (\{[\s\S]*?\n\});/u)?.[1];
  expect(
    literal,
    'seoPolicy literal in apps/tools/cloudflare/worker.ts'
  ).toBeTruthy();
  return new Function(`return ${literal};`)() as AppSeoPolicy;
}

/** The production canonical base the Tools pages pass to page metadata. */
function canonicalBase() {
  const source = readFileSync(`${TOOLS}/src/constants/common.ts`, 'utf8');
  const base = source.match(/CANONICAL_URL = PROD_MODE\s*\?\s*'([^']+)'/u)?.[1];
  expect(base, 'production CANONICAL_URL in apps/tools').toBeTruthy();
  return base as string;
}

describe('Tools apex SEO wiring', () => {
  const policy = workerSeoPolicy();

  it('serves the shared SEO policy entry from the Tools Worker', () => {
    expect(policy).toEqual(seoPolicy.tools);
  });

  it('declares indexable apex canonical and Open Graph URLs', () => {
    for (const pathname of ['/', '/qr', '/random']) {
      for (const locale of ['en', 'vi']) {
        const metadata = createPageMetadata({
          baseUrl: canonicalBase(),
          description: 'Tools',
          indexable: true,
          locale,
          localePrefix: 'never',
          pathname,
          title: 'Tools',
        });
        for (const url of [
          metadata.alternates.canonical,
          metadata.openGraph.url,
        ]) {
          expect(url, `${locale} ${pathname}`).toMatch(
            /^https:\/\/tuturuuu\.com\/tools(\/|$)/u
          );
          expect(robotsForUrl(policy, new URL(url)), url).toBeNull();
        }
      }
    }
  });

  it('301s every indexable legacy page to an indexable apex page', async () => {
    const fetch = vi.fn(async () => new Response('tools'));
    const env = { SUBDOMAIN_REDIRECT_APPS: 'tools', APP_TOOLS: { fetch } };
    for (const path of ['/', '/qr?text=a', '/en/qr?text=a', '/random']) {
      const legacy = new URL(`https://tools.tuturuuu.com${path}`);
      const response = await handleSubdomainRedirect(
        new Request(legacy, {
          headers: NAVIGATION,
        }),
        env
      );
      const location = response.headers.get('location') ?? '';

      expect(response.status, path).toBe(301);
      expect(robotsForUrl(policy, legacy), path).toBe(PRIVATE_ROBOTS_HEADER);
      expect(robotsForUrl(policy, new URL(location)), location).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('301s a public Tools link and keeps its machine paths on the subdomain', async () => {
    const fetch = vi.fn(
      async (request: Request) => new Response(`tools ${request.url}`)
    );
    const env = { SUBDOMAIN_REDIRECT_APPS: 'apps,tools', APP_TOOLS: { fetch } };
    for (const [path, location] of [
      ['/', 'https://tuturuuu.com/tools'],
      [
        '/en/qr?text=a%2Fb&text=c',
        'https://tuturuuu.com/tools/qr?text=a%2Fb&text=c',
      ],
      ['/vi/random?min=1', 'https://tuturuuu.com/tools/vi/random?min=1'],
    ] as const) {
      const response = await handleSubdomainRedirect(
        new Request(`https://tools.tuturuuu.com${path}`, {
          headers: NAVIGATION,
        }),
        env
      );
      expect(response.status).toBe(301);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('location')).toBe(location);
    }
    expect(fetch).not.toHaveBeenCalled();

    for (const passthrough of [
      'https://tools.tuturuuu.com/api/build-info',
      'https://tools.tuturuuu.com/robots.txt',
      'https://tools.tuturuuu.com/assets/index.js',
    ]) {
      await handleSubdomainRedirect(
        new Request(passthrough, { headers: NAVIGATION }),
        env
      );
      expect(fetch.mock.calls.at(-1)?.[0].url).toBe(passthrough);
    }
  });
});
