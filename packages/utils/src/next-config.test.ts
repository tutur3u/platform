import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination';
import { tryToParsePath } from 'next/dist/lib/try-to-parse-path';
import { describe, expect, it } from 'vitest';
import {
  createTuturuuuNextConfig,
  createTuturuuuWebApiV1Rewrites,
  createTuturuuuWebWorkspaceApiRewrites,
  getTuturuuuNextOptimizePackageImports,
  isTuturuuuNextCacheComponentsEnabled,
  isTuturuuuNextReactCompilerEnabled,
  isTuturuuuTurbopackRustReactCompilerEnabled,
  resolveTuturuuuInfrastructureAppUrl,
  resolveTuturuuuWebAppUrl,
  TUTURUUU_NEXT_IMAGE_MINIMUM_CACHE_TTL_SECONDS,
  TUTURUUU_NEXT_IMAGE_REMOTE_PATTERNS,
  TUTURUUU_NEXT_OPTIMIZE_PACKAGE_IMPORTS,
  trimTrailingSlashes,
} from './next-config';

describe('createTuturuuuNextConfig', () => {
  it('stamps local builds with their build time and keeps app env', () => {
    const originalCi = process.env.CI;
    const originalEpoch = process.env.SOURCE_DATE_EPOCH;
    delete process.env.CI;
    delete process.env.SOURCE_DATE_EPOCH;
    try {
      const config = createTuturuuuNextConfig({ env: { APP_FLAG: '1' } });
      expect(
        Date.parse(config.env?.PLATFORM_LOCAL_BUILD_BUILT_AT ?? '')
      ).not.toBeNaN();
      expect(config.env?.APP_FLAG).toBe('1');

      process.env.CI = 'true';
      expect(createTuturuuuNextConfig().env).toEqual({});
    } finally {
      if (originalCi === undefined) delete process.env.CI;
      else process.env.CI = originalCi;
      if (originalEpoch === undefined) delete process.env.SOURCE_DATE_EPOCH;
      else process.env.SOURCE_DATE_EPOCH = originalEpoch;
    }
  });

  it('applies shared local development defaults', () => {
    const config = createTuturuuuNextConfig();

    expect(config.allowedDevOrigins).toContain('tuturuuu.localhost');
    expect(config.cacheComponents).toBe(true);
    expect(config.partialPrefetching).toBe(true);
    expect(config.experimental?.useTypeScriptCli).toBe(true);
    expect(config.experimental?.turbopackFileSystemCacheForBuild).toBe(true);
    expect(config.experimental?.turbopackRustReactCompiler).toBe(true);
    expect(config.images?.remotePatterns).toEqual(
      TUTURUUU_NEXT_IMAGE_REMOTE_PATTERNS
    );
    expect(config.images?.minimumCacheTTL).toBe(
      TUTURUUU_NEXT_IMAGE_MINIMUM_CACHE_TTL_SECONDS
    );
    expect(config.poweredByHeader).toBe(false);
    expect(config.reactCompiler).toBe(true);
    expect(config.reactStrictMode).toBe(true);
    expect(config.typescript?.ignoreBuildErrors).toBe(true);
  });

  it('does not expose loopback hosts to the shared image optimizer allowlist', () => {
    const config = createTuturuuuNextConfig();

    expect(config.images?.remotePatterns).not.toContainEqual({
      protocol: 'http',
      hostname: 'localhost',
    });
    expect(config.images?.remotePatterns).not.toContainEqual({
      protocol: 'http',
      hostname: '127.0.0.1',
    });
  });

  it('protects responses from framing by default', async () => {
    const config = createTuturuuuNextConfig();

    await expect(config.headers?.()).resolves.toEqual([
      {
        source:
          '/:path((?!api/v1/workspaces/[^/]+/external-projects/assets/[^/]+/webgl(?:/|$)).*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'",
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
        ],
      },
    ]);
  });

  it('preserves app-specific response headers after shared security headers', async () => {
    const config = createTuturuuuNextConfig({
      async headers() {
        return [
          {
            source: '/login',
            headers: [
              {
                key: 'Cache-Control',
                value: 'public, max-age=0, must-revalidate',
              },
              {
                key: 'X-Robots-Tag',
                value: 'noindex, nofollow',
              },
            ],
          },
        ];
      },
    });

    const headers = await config.headers?.();

    expect(headers).toHaveLength(2);
    expect(headers?.[1]).toEqual({
      source: '/login',
      headers: [
        {
          key: 'Cache-Control',
          value: 'public, max-age=0, must-revalidate',
        },
        {
          key: 'X-Robots-Tag',
          value: 'noindex, nofollow',
        },
      ],
    });
  });

  it('exempts only the sandboxed CMS WebGL asset route from anti-framing headers', async () => {
    const config = createTuturuuuNextConfig();
    const [antiFramingRule] = (await config.headers?.()) ?? [];
    const parsedPath = tryToParsePath(antiFramingRule?.source ?? '');

    expect(parsedPath.error).toBeUndefined();
    expect(parsedPath.regexStr).toBeDefined();

    const routePattern = new RegExp(parsedPath.regexStr ?? '');

    expect(routePattern.test('/')).toBe(true);
    expect(routePattern.test('/login')).toBe(true);
    expect(routePattern.test('/en/workspace')).toBe(true);
    expect(routePattern.test('/api/billing/workspace/invoice')).toBe(true);
    expect(
      routePattern.test(
        '/api/v1/workspaces/workspace-id/external-projects/assets/asset-id/webgl/index.html'
      )
    ).toBe(false);
    expect(
      routePattern.test(
        '/api/v1/workspaces/workspace-id/external-projects/assets/asset-id/webgl'
      )
    ).toBe(false);
    expect(
      routePattern.test(
        '/api/v1/workspaces/workspace-id/external-projects/assets/asset-id/webgl-preview'
      )
    ).toBe(true);
  });

  it('allows the exact worktree-prefixed Portless host for Next dev assets', () => {
    const originalPortlessUrl = process.env.PORTLESS_URL;

    try {
      process.env.PORTLESS_URL =
        'https://zalo-qr-chat-setup.chat.tuturuuu.localhost';

      const config = createTuturuuuNextConfig();

      expect(config.allowedDevOrigins).toContain(
        'zalo-qr-chat-setup.chat.tuturuuu.localhost'
      );
    } finally {
      if (originalPortlessUrl === undefined) {
        delete process.env.PORTLESS_URL;
      } else {
        process.env.PORTLESS_URL = originalPortlessUrl;
      }
    }
  });

  it('dedupes optimized package imports while preserving app additions', () => {
    const config = createTuturuuuNextConfig({
      experimental: {
        optimizePackageImports: ['lucide-react', '@tuturuuu/ui'],
      },
    });

    expect(config.experimental?.optimizePackageImports).toEqual([
      ...TUTURUUU_NEXT_OPTIMIZE_PACKAGE_IMPORTS,
      '@tuturuuu/ui',
    ]);
  });

  it('stabilizes the webpack-only E2E satellite fallback', () => {
    const originalWebpackBuild = process.env.NEXT_WEBPACK_BUILD;

    try {
      process.env.NEXT_WEBPACK_BUILD = '1';
      const config = createTuturuuuNextConfig();

      expect(config.experimental?.devMemoryThresholdRestart).toBe(false);
      expect(config.experimental?.optimizePackageImports).toEqual([]);
      expect(config.experimental?.turbopackRustReactCompiler).toBe(false);
    } finally {
      if (originalWebpackBuild === undefined) {
        delete process.env.NEXT_WEBPACK_BUILD;
      } else {
        process.env.NEXT_WEBPACK_BUILD = originalWebpackBuild;
      }
    }
  });

  it('dedupes image remote patterns while preserving app additions', () => {
    const config = createTuturuuuNextConfig({
      images: {
        remotePatterns: [
          ...TUTURUUU_NEXT_IMAGE_REMOTE_PATTERNS,
          {
            protocol: 'https',
            hostname: 'models.dev',
          },
        ],
      },
    });

    expect(config.images?.remotePatterns).toEqual([
      ...TUTURUUU_NEXT_IMAGE_REMOTE_PATTERNS,
      {
        protocol: 'https',
        hostname: 'models.dev',
      },
    ]);
  });

  it('preserves app-specific config overrides', () => {
    const config = createTuturuuuNextConfig({
      cacheComponents: false,
      partialPrefetching: false,
      reactCompiler: false,
      transpilePackages: ['@tuturuuu/ui'],
      images: { minimumCacheTTL: 86_400 },
      experimental: {
        cpus: 2,
        turbopackFileSystemCacheForBuild: false,
        turbopackRustReactCompiler: false,
        useTypeScriptCli: false,
      },
      typescript: {
        ignoreBuildErrors: false,
      },
    });

    expect(config.cacheComponents).toBe(false);
    expect(config.partialPrefetching).toBe(false);
    expect(config.reactCompiler).toBe(true);
    expect(config.transpilePackages).toEqual(['@tuturuuu/ui']);
    expect(config.images?.minimumCacheTTL).toBe(86_400);
    expect(config.experimental?.cpus).toBe(2);
    expect(config.experimental?.turbopackFileSystemCacheForBuild).toBe(false);
    expect(config.experimental?.turbopackRustReactCompiler).toBe(false);
    expect(config.experimental?.useTypeScriptCli).toBe(true);
    expect(config.typescript?.ignoreBuildErrors).toBe(false);
  });

  it('keeps cache components enabled for all apps by default', () => {
    const originalCacheComponents = process.env.TUTURUUU_NEXT_CACHE_COMPONENTS;

    try {
      process.env.TUTURUUU_NEXT_CACHE_COMPONENTS = '0';

      const config = createTuturuuuNextConfig();

      expect(config.cacheComponents).toBe(true);
      expect(config.partialPrefetching).toBe(true);
    } finally {
      if (originalCacheComponents === undefined) {
        delete process.env.TUTURUUU_NEXT_CACHE_COMPONENTS;
      } else {
        process.env.TUTURUUU_NEXT_CACHE_COMPONENTS = originalCacheComponents;
      }
    }
  });

  it('allows apps to explicitly override partial prefetching', () => {
    const config = createTuturuuuNextConfig({
      cacheComponents: true,
      partialPrefetching: false,
    });

    expect(config.cacheComponents).toBe(true);
    expect(config.partialPrefetching).toBe(false);
  });
});

describe('createTuturuuuWebWorkspaceApiRewrites', () => {
  it('routes reserved static workspace endpoints before satellite dynamic routes', () => {
    expect(
      createTuturuuuWebWorkspaceApiRewrites('https://tuturuuu.com/')
    ).toEqual([
      {
        source: '/api/workspaces/invitations',
        destination: 'https://tuturuuu.com/api/workspaces/invitations',
      },
      {
        source: '/api/v1/workspaces/:wsId/settings/permissions',
        destination:
          'https://tuturuuu.com/api/v1/workspaces/:wsId/settings/permissions',
      },
      {
        source: '/api/v1/workspaces/:wsId/users/feedbacks',
        destination:
          'https://tuturuuu.com/api/v1/workspaces/:wsId/users/feedbacks',
      },
    ]);
  });
});

describe('isTuturuuuNextCacheComponentsEnabled', () => {
  it('keeps cache components enabled by default', () => {
    expect(isTuturuuuNextCacheComponentsEnabled({})).toBe(true);
  });

  it('ignores deprecated environment opt-outs', () => {
    expect(
      isTuturuuuNextCacheComponentsEnabled({
        TUTURUUU_NEXT_CACHE_COMPONENTS: '0',
      })
    ).toBe(true);
    expect(
      isTuturuuuNextCacheComponentsEnabled({
        TUTURUUU_NEXT_CACHE_COMPONENTS: '1',
      })
    ).toBe(true);
  });
});

describe('isTuturuuuTurbopackRustReactCompilerEnabled', () => {
  it('keeps the native compiler enabled for normal builds', () => {
    expect(isTuturuuuTurbopackRustReactCompilerEnabled({})).toBe(true);
  });

  it('disables the Turbopack-only compiler for webpack fallback builds', () => {
    expect(
      isTuturuuuTurbopackRustReactCompilerEnabled({
        NEXT_WEBPACK_BUILD: '1',
      })
    ).toBe(false);
  });
});

describe('getTuturuuuNextOptimizePackageImports', () => {
  it('keeps shared package optimization for Turbopack', () => {
    expect(getTuturuuuNextOptimizePackageImports(['@tuturuuu/ui'], {})).toEqual(
      [...TUTURUUU_NEXT_OPTIMIZE_PACKAGE_IMPORTS, '@tuturuuu/ui']
    );
  });

  it('avoids webpack React Server Consumer Manifest barrel corruption', () => {
    expect(
      getTuturuuuNextOptimizePackageImports(['@tuturuuu/ui'], {
        NEXT_WEBPACK_BUILD: '1',
      })
    ).toEqual(['@tuturuuu/ui']);
  });
});

describe('isTuturuuuNextReactCompilerEnabled', () => {
  it('keeps React Compiler enabled for next dev', () => {
    expect(
      isTuturuuuNextReactCompilerEnabled({ NODE_ENV: 'development' })
    ).toBe(true);
  });

  it('keeps React Compiler enabled by default outside next dev', () => {
    expect(isTuturuuuNextReactCompilerEnabled({ NODE_ENV: 'production' })).toBe(
      true
    );
  });

  it('ignores explicit environment opt-outs', () => {
    expect(
      isTuturuuuNextReactCompilerEnabled({
        NODE_ENV: 'production',
        TUTURUUU_NEXT_REACT_COMPILER: '0',
      })
    ).toBe(true);
    expect(
      isTuturuuuNextReactCompilerEnabled({
        NODE_ENV: 'development',
        TUTURUUU_NEXT_REACT_COMPILER: '1',
      })
    ).toBe(true);
  });
});

describe('resolveTuturuuuWebAppUrl', () => {
  it('trims configured web app origins', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          INTERNAL_WEB_API_ORIGIN: 'https://example.com///',
          NODE_ENV: 'development',
        },
      })
    ).toBe('https://example.com');
  });

  it('uses the local Portless platform app in development', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        centralPort: 7903,
        env: {
          NODE_ENV: 'development',
        },
      })
    ).toBe('https://tuturuuu.localhost');
  });

  it('allows a custom local fallback URL', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          NODE_ENV: 'development',
        },
        localFallbackUrl: 'https://tuturuuu.localhost/',
      })
    ).toBe('https://tuturuuu.localhost');
  });

  it('uses the production platform app in deployed environments', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          VERCEL_ENV: 'production',
        },
      })
    ).toBe('https://tuturuuu.com');
  });

  it('ignores known satellite NEXT_PUBLIC_APP_URL values when resolving the Web app URL', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          NEXT_PUBLIC_APP_URL: 'https://chat.tuturuuu.com',
          NODE_ENV: 'production',
        },
      })
    ).toBe('https://tuturuuu.com');
  });

  it('keeps explicit Web origins authoritative over satellite app URLs', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          NEXT_PUBLIC_APP_URL: 'https://chat.tuturuuu.com',
          WEB_APP_URL: 'https://web.internal.example.com/',
        },
      })
    ).toBe('https://web.internal.example.com');
  });

  it('allows platform NEXT_PUBLIC_APP_URL values as Web app URLs', () => {
    expect(
      resolveTuturuuuWebAppUrl({
        env: {
          NEXT_PUBLIC_APP_URL: 'https://tuturuuu.com/',
        },
      })
    ).toBe('https://tuturuuu.com');
  });
});

describe('resolveTuturuuuInfrastructureAppUrl', () => {
  it('trims configured infrastructure origins', () => {
    expect(
      resolveTuturuuuInfrastructureAppUrl({
        env: {
          INTERNAL_INFRASTRUCTURE_API_ORIGIN: 'https://example.com///',
          NODE_ENV: 'development',
        },
      })
    ).toBe('https://example.com');
  });

  it('uses the local Portless infrastructure app in development', () => {
    expect(
      resolveTuturuuuInfrastructureAppUrl({
        env: { NODE_ENV: 'development' },
      })
    ).toBe('https://infra.tuturuuu.localhost');
  });

  it('uses the canonical production infrastructure app when deployed', () => {
    expect(
      resolveTuturuuuInfrastructureAppUrl({
        env: { VERCEL_ENV: 'production' },
      })
    ).toBe('https://infrastructure.tuturuuu.com');
  });

  it('ignores origins registered to another Tuturuuu app', () => {
    expect(
      resolveTuturuuuInfrastructureAppUrl({
        env: {
          INTERNAL_INFRASTRUCTURE_API_ORIGIN: 'https://chat.tuturuuu.com',
          VERCEL_ENV: 'production',
        },
      })
    ).toBe('https://infrastructure.tuturuuu.com');
  });
});

describe('trimTrailingSlashes', () => {
  it('removes only trailing slash characters', () => {
    expect(trimTrailingSlashes('https://example.com/path///')).toBe(
      'https://example.com/path'
    );
  });

  it('excludes opted-in paths from the anti-framing rule', async () => {
    const config = createTuturuuuNextConfig({
      framablePathPatterns: ['embed/[^/]+'],
    });

    const headers = await config.headers?.();
    const source = headers?.[0]?.source ?? '';

    expect(source).toContain('embed/[^/]+(?:/|$)');
    // The platform default must survive an app adding its own patterns.
    expect(source).toContain('external-projects/assets/[^/]+/webgl(?:/|$)');

    // The `source` is a path-to-regexp pattern, so assert the lookahead does
    // what it claims: opted-in paths must not match the deny rule, and
    // everything else still must.
    const lookahead = new RegExp(`^${source.slice('/:path('.length, -1)}$`);
    expect(lookahead.test('embed/abc123')).toBe(false);
    expect(lookahead.test('embed/abc123/preview')).toBe(false);
    expect(lookahead.test('embedded-elsewhere')).toBe(true);
    expect(lookahead.test('f/abc123')).toBe(true);
    expect(lookahead.test('personal/forms')).toBe(true);
  });

  it('does not leak framablePathPatterns into the Next config object', () => {
    const config = createTuturuuuNextConfig({
      framablePathPatterns: ['embed/[^/]+'],
    });

    expect(config).not.toHaveProperty('framablePathPatterns');
  });
});

function webRewriteDestination(
  rewrite: { source: string; destination: string },
  pathname: string
) {
  const params = getPathMatch(rewrite.source)(pathname);
  if (!params) return null;
  return prepareDestination({
    destination: rewrite.destination,
    params,
    query: { mode: 'launcher' },
    appendParamsToQuery: false,
  }).parsedDestination;
}

describe('createTuturuuuWebApiV1Rewrites', () => {
  it('matches workspace list and launcher paths without bypassing local handlers', () => {
    const [rewrite] = createTuturuuuWebApiV1Rewrites('https://tuturuuu.com/', [
      '/api/v1/workspaces/:wsId/ai/credits',
      '/api/v1/workspaces/:wsId/avatar',
      '/api/v1/workspaces/:wsId/avatar/upload-url',
    ]);
    const parsed = tryToParsePath(rewrite!.source);
    expect(parsed.error).toBeUndefined();
    const pattern = new RegExp(parsed.regexStr!);
    expect(rewrite!.destination).toBe('https://tuturuuu.com/api/v1/:path');
    for (const url of [
      '/api/v1/workspaces',
      '/api/v1/workspaces/example/launcher/apps',
      '/api/v1/workspaces/example/settings/permissions',
      '/api/v1/workspaces/example/avatar/history',
      '/api/v1/users/me',
    ]) {
      expect(pattern.test(url), url).toBe(true);
      expect(webRewriteDestination(rewrite!, url)).toMatchObject({
        hostname: 'tuturuuu.com',
        pathname: url,
        query: { mode: 'launcher' },
      });
    }
    for (const url of [
      '/api/v1/workspaces/example/ai/credits',
      '/api/v1/workspaces/example/avatar',
      '/api/v1/workspaces/example/avatar/',
      '/api/v1/workspaces/example/avatar/upload-url',
      '/api/auth/logout',
      '/api/auth/refresh-app-session',
      '/api/build-info',
    ]) {
      expect(pattern.test(url), url).toBe(false);
    }
  });

  it('keeps a multi-segment workspace lookalike on Web', () => {
    const [rewrite] = createTuturuuuWebApiV1Rewrites('https://tuturuuu.com', [
      '/api/v1/workspaces/:wsId/avatar',
    ]);
    const parsed = tryToParsePath(rewrite!.source);
    expect(
      new RegExp(parsed.regexStr!).test('/api/v1/workspaces/a/b/avatar')
    ).toBe(true);
  });

  it('does not match the bare namespace with the no-exclusion rule', () => {
    const [rewrite] = createTuturuuuWebApiV1Rewrites('https://tuturuuu.com');
    const parsed = tryToParsePath(rewrite!.source);
    const pattern = new RegExp(parsed.regexStr!);
    expect(pattern.test('/api/v1')).toBe(false);
    expect(pattern.test('/api/v1/')).toBe(false);
  });

  it('rejects an exclusion segment with matcher syntax', () => {
    expect(() =>
      createTuturuuuWebApiV1Rewrites('https://tuturuuu.com', [
        '/api/v1/workspaces/:wsId/avatar(.*)',
      ])
    ).toThrow(/Unsupported local v1 API segment/);
  });

  it('routes the full v1 namespace when the app has no local v1 endpoints', () => {
    const [rewrite] = createTuturuuuWebApiV1Rewrites('https://tuturuuu.com');
    const parsed = tryToParsePath(rewrite!.source);
    expect(parsed.error).toBeUndefined();
    const pattern = new RegExp(parsed.regexStr!);
    expect(pattern.test('/api/v1/workspaces')).toBe(true);
    expect(pattern.test('/api/v1/workspaces/example/launcher')).toBe(true);
    expect(
      webRewriteDestination(rewrite!, '/api/v1/workspaces/example/launcher')
    ).toMatchObject({
      hostname: 'tuturuuu.com',
      pathname: '/api/v1/workspaces/example/launcher',
      query: { mode: 'launcher' },
    });
    expect(pattern.test('/api/auth/verify-app-token')).toBe(false);
  });
});
