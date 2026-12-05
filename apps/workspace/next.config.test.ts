// @vitest-environment node

import { readdirSync } from 'node:fs';
import type { createTuturuuuWebApiV1Rewrites } from '@tuturuuu/utils/next-config';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  formatUrl,
  getPathMatch,
  getRouteMatcher,
  getRouteRegex,
  prepareDestination,
} from '../../packages/start-bridge/test/next-router-matchers';

const { localRoutes, fixtureRoute } = vi.hoisted(() => ({
  localRoutes: vi.fn<(routes: readonly string[]) => void>(),
  fixtureRoute: { pattern: '' },
}));

vi.mock('next-intl/plugin', () => ({
  default: () => (config: unknown) => config,
}));

vi.mock('@tuturuuu/utils/next-config', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/utils/next-config')>();
  const createRewrites: typeof createTuturuuuWebApiV1Rewrites = (
    origin,
    routes = []
  ) => {
    localRoutes(routes);
    return actual.createTuturuuuWebApiV1Rewrites(
      origin,
      fixtureRoute.pattern ? [...routes, fixtureRoute.pattern] : routes
    );
  };
  return { ...actual, createTuturuuuWebApiV1Rewrites: createRewrites };
});

const web = 'https://web.example.com';
const appFiles = readdirSync(new URL('./src/app/', import.meta.url), {
  recursive: true,
  encoding: 'utf8',
});
const pages = appFiles
  .filter((file) => /(?:^|\/)page\.[jt]sx?$/.test(file))
  .map(
    (file) =>
      '/' +
      file
        .split('/')
        .slice(0, -1)
        .filter((segment) => !segment.startsWith('('))
        .join('/')
  );
const v1RouteFiles = appFiles
  .filter((file) => /^api\/v1(?:\/[^/]+)*\/route\.[cm]?[jt]sx?$/.test(file))
  .map((file) => '/' + file.replace(/\/route\.[^.]+$/, ''));
const matchesPage = (pathname: string) =>
  pages.some((page) => getRouteMatcher(getRouteRegex(page))(pathname));

beforeEach(() => {
  localRoutes.mockClear();
  vi.stubEnv('WEB_APP_URL', web);
  vi.stubEnv('INTERNAL_WEB_API_ORIGIN', '');
  vi.stubEnv('NEXT_PUBLIC_WEB_APP_URL', '');
});

afterEach(() => {
  fixtureRoute.pattern = '';
  vi.unstubAllEnvs();
});

async function ownerOf(path: string, handlers: string[] = []) {
  const { default: config } = await import('./next.config');
  const rewrites = await config.rewrites?.();
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error('Workspace requires phased rewrites');
  }
  const url = new URL(path, 'https://workspace.example.com');
  function webDestination(rules: typeof rewrites.beforeFiles) {
    for (const rule of rules) {
      const params = getPathMatch(rule.source)(url.pathname);
      if (!params) continue;
      const { parsedDestination } = prepareDestination({
        appendParamsToQuery: false,
        destination: rule.destination,
        params,
        query: Object.fromEntries(url.searchParams),
      });
      return formatUrl(parsedDestination);
    }
  }
  return (
    webDestination(rewrites.beforeFiles) ??
    (handlers.some((route) =>
      getRouteMatcher(getRouteRegex(route))(url.pathname)
    )
      ? 'local handler'
      : undefined) ??
    webDestination(rewrites.afterFiles) ??
    (matchesPage(url.pathname) ? 'local page' : undefined) ??
    webDestination(rewrites.fallback)
  );
}

it.each([
  '/api/v1/integrations/discord',
  '/api/v1/inquiries',
  '/api/v1/documents',
  '/api/v1/documents/example-document?include=content',
])('sends %s to Web before the matching Workspace page', async (path) => {
  expect(matchesPage(path.split('?')[0]!)).toBe(true);
  await expect(ownerOf(path)).resolves.toBe(web + path);
});

const workspaceId = '00000000-0000-4000-8000-000000000001';

it.each(['domains', 'list', 'uncrawled'])(
  'sends the legacy crawler %s API to Web before the matching Workspace page',
  async (operation) => {
    const path = `/api/${workspaceId}/crawlers/${operation}`;
    expect(matchesPage(path)).toBe(true);
    await expect(ownerOf(path)).resolves.toBe(web + path);
  }
);

it('limits legacy crawler forwarding to the Web-owned API operations', async () => {
  const path = `/api/${workspaceId}/crawlers/example-crawler`;
  await expect(ownerOf(path)).resolves.toBe('local page');
});

it('declares exactly the Workspace v1 route handlers as local', async () => {
  await ownerOf('/api/v1/documents');
  const expected = v1RouteFiles
    .map((route) => route.replace(/\[([^\]]+)\]/g, ':$1'))
    .sort();
  expect(localRoutes.mock.lastCall?.[0].toSorted()).toEqual(expected);
});

it('keeps a Workspace v1 handler local while forwarding the Web-owned list', async () => {
  // Workspace has no production v1 handlers. Exercise the exclusion with a
  // fixture in the same rewrite configuration and without publishing a route.
  fixtureRoute.pattern = '/api/v1/documents/:documentId';
  const handler = '/api/v1/documents/[documentId]';
  await expect(ownerOf('/api/v1/documents/example', [handler])).resolves.toBe(
    'local handler'
  );
  await expect(ownerOf('/api/v1/documents', [handler])).resolves.toBe(
    web + '/api/v1/documents'
  );
  fixtureRoute.pattern = '/api/v1/crawlers/domains';
  await expect(
    ownerOf(fixtureRoute.pattern, [fixtureRoute.pattern])
  ).resolves.toBe('local handler');
});

it('keeps the production build-info handler local', async () => {
  expect(appFiles).toContain('api/build-info/route.ts');
  await expect(ownerOf('/api/build-info', ['/api/build-info'])).resolves.toBe(
    'local handler'
  );
});

it.each([
  '/api/ai/chat',
  '/api/ai/chat/file-urls',
  '/api/ai/chat/new',
  '/api/ai/chat/signed-read-url',
  '/api/ai/chat/openai',
  '/api/ai/chat/openai/summary',
  '/api/ai/chat/openai/new',
  '/api/ai/chatgpt',
])('keeps unversioned %s on the Web fallback', async (path) => {
  expect(matchesPage(path)).toBe(false);
  await expect(ownerOf(path)).resolves.toBe(web + path);
});
