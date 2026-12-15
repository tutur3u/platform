import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ initDev: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => ({
  initOpenNextCloudflareForDev: mocks.initDev,
}));
vi.mock('@tuturuuu/utils/next-config', () => ({
  createTuturuuuNextConfig: (config: unknown) => config,
  resolveTuturuuuWebAppUrl: () => 'https://web.example',
  createTuturuuuWebWorkspaceApiRewrites: () => [
    {
      source: '/workspace-api',
      destination: 'https://web.example/workspace-api',
    },
  ],
}));
vi.mock('next-intl/plugin', () => ({
  default: () => (config: unknown) => config,
}));

import configureLettin from './next.config';

afterEach(() => vi.unstubAllEnvs());
it('preserves the original proxy URL and existing web API rewrite ordering', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const config = await configureLettin();
  expect(config.skipProxyUrlNormalize).toBe(true);
  expect(typeof config.rewrites).toBe('function');
  if (typeof config.rewrites !== 'function')
    throw new Error('Missing Lettin API rewrites');
  expect(await config.rewrites()).toEqual({
    beforeFiles: [],
    afterFiles: [
      {
        source: '/workspace-api',
        destination: 'https://web.example/workspace-api',
      },
    ],
    fallback: [
      {
        source: '/api/:path((?!v1/wiki/share/exchange/?$).+)?',
        destination: 'https://web.example/api/:path*',
      },
    ],
  });
  expect(mocks.initDev).not.toHaveBeenCalled();
});

it('keeps public wiki token exchange on Web and forwards other API paths intact', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const config = await configureLettin();
  const rewrites = await config.rewrites?.();
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error('Expected phased Lettin API rewrites');
  }

  for (const { source } of [
    ...rewrites.beforeFiles,
    ...rewrites.afterFiles,
    ...rewrites.fallback,
  ]) {
    const match = getPathMatch(source);
    expect(match('/api/v1/wiki/share/exchange')).toBe(false);
    expect(match('/api/v1/wiki/share/exchange/')).toBe(false);
  }

  const [fallback] = rewrites.fallback;
  const match = getPathMatch(fallback.source);
  for (const path of [
    '/api',
    '/api/v1/workspaces/personal/settings/configs',
    '/api/v1/wiki/share/exchange-other',
  ]) {
    const params = match(path);
    if (!params) throw new Error(`Missing Lettin API fallback for ${path}`);
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: true,
      destination: fallback.destination,
      params,
      query: { page: '2' },
    });
    expect(parsedDestination).toMatchObject({
      hostname: 'web.example',
      pathname: path,
      query: { page: '2' },
    });
  }
});
