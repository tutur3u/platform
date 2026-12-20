// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import viteConfig, {
  mergeStorefrontDevExternal,
  mergeStorefrontDevRscNoExternal,
  STOREFRONT_DEV_EXTERNAL,
  storefrontLocalDevPlugin,
  stripRscDevVersionQuery,
} from '../vite.config.mts';

interface TestResolveEnv {
  resolve: {
    noExternal: true | string | RegExp | Array<string | RegExp>;
    external: true | string[];
  };
  optimizeDeps?: {
    exclude?: string[];
  };
}

interface TestResolvedConfig {
  environments: {
    rsc: TestResolveEnv;
    ssr: TestResolveEnv;
  };
}

function matchesNoExternal(
  entries: ReadonlyArray<string | RegExp>,
  specifier: string
): boolean {
  return entries.some((entry) =>
    typeof entry === 'string' ? entry === specifier : entry.test(specifier)
  );
}

describe('storefrontLocalDevPlugin', () => {
  it('registers only for non-preview serve with apply set to serve', () => {
    const plugin = storefrontLocalDevPlugin('/tmp/storefront-fixture');
    expect(plugin.apply).toBe('serve');
    expect(plugin.enforce).toBe('post');

    const resolvePlugins = (command: 'serve' | 'build', isPreview: boolean) => {
      const cfg =
        typeof viteConfig === 'function'
          ? viteConfig({
              command,
              mode: command === 'build' ? 'production' : 'development',
              isSsrBuild: false,
              isPreview,
            })
          : viteConfig;
      return ((cfg as { plugins?: unknown[] }).plugins ?? [])
        .flat(Infinity)
        .filter(
          (item): item is { name?: string } =>
            typeof item === 'object' && item !== null && 'name' in item
        )
        .map((item) => item.name);
    };

    expect(resolvePlugins('serve', false)).toContain(
      'storefront-local-dev-worker'
    );
    expect(resolvePlugins('serve', true)).not.toContain(
      'storefront-local-dev-worker'
    );
    expect(resolvePlugins('build', false)).not.toContain(
      'storefront-local-dev-worker'
    );
  });

  it('narrows true noExternal while inheriting plugin-rsc entries', () => {
    const merged = mergeStorefrontDevRscNoExternal(true, [
      'react',
      'react-dom',
      '@vitejs/plugin-rsc',
      'lucide-react',
      '@tuturuuu/internal-api',
      '@tuturuuu/internal-api/client',
      '@tuturuuu/types',
    ]);

    expect(Array.isArray(merged)).toBe(true);
    expect(merged).toContain('lucide-react');
    expect(matchesNoExternal(merged, '@vitejs/plugin-rsc')).toBe(true);
    expect(matchesNoExternal(merged, '@vitejs/plugin-rsc/rsc')).toBe(true);
    expect(matchesNoExternal(merged, '@tanstack/react-start')).toBe(true);
    expect(matchesNoExternal(merged, 'react')).toBe(true);
    expect(matchesNoExternal(merged, 'server-only')).toBe(true);
    expect(
      matchesNoExternal(merged, '@tuturuuu/start-bridge/start/page-route')
    ).toBe(true);
    expect(matchesNoExternal(merged, '@tuturuuu/internal-api')).toBe(false);
    expect(matchesNoExternal(merged, '@tuturuuu/internal-api/client')).toBe(
      false
    );
    expect(matchesNoExternal(merged, '@tuturuuu/types')).toBe(false);
    expect(matchesNoExternal(merged, '@tuturuuu/devbox')).toBe(false);
  });

  it('merges string, RegExp, array, and undefined inputs cleanly', () => {
    const fromUndefined = mergeStorefrontDevRscNoExternal(undefined);
    const fromString = mergeStorefrontDevRscNoExternal('custom-rsc-dep');
    const fromRegex = mergeStorefrontDevRscNoExternal(/^@radix-ui\//u);
    const fromArray = mergeStorefrontDevRscNoExternal([
      'react',
      '@vitejs/plugin-rsc',
      /^next-intl/u,
      '@tuturuuu/devbox',
      'sonner',
    ]);

    expect(matchesNoExternal(fromUndefined, '@vitejs/plugin-rsc')).toBe(true);
    expect(fromString).toContain('custom-rsc-dep');
    expect(matchesNoExternal(fromRegex, '@radix-ui/react-dialog')).toBe(true);
    expect(fromArray).toContain('sonner');
    expect(fromArray).not.toContain('@tuturuuu/devbox');
    expect(fromArray.filter((entry) => entry === 'react')).toHaveLength(1);
    expect(
      fromArray.filter(
        (entry) =>
          entry instanceof RegExp &&
          entry.source === '^next-intl' &&
          entry.flags === 'u'
      )
    ).toHaveLength(1);
  });

  it('merges external entries without clobbering existing values', () => {
    expect(mergeStorefrontDevExternal(true)).toBe(true);
    expect(mergeStorefrontDevExternal(undefined)).toEqual([
      ...STOREFRONT_DEV_EXTERNAL,
    ]);
    expect(
      mergeStorefrontDevExternal(['custom-ext', '@tuturuuu/types'])
    ).toEqual([
      'custom-ext',
      '@tuturuuu/types',
      '@tuturuuu/internal-api',
      '@tuturuuu/devbox',
    ]);
  });

  it('preserves rsc entries and leaves ssr and client untouched', () => {
    const plugin = storefrontLocalDevPlugin('/tmp/storefront-fixture');
    const hook = plugin.configEnvironment;
    expect(typeof hook).toBe('function');

    const rscEnv: TestResolveEnv = {
      resolve: {
        noExternal: ['@vitejs/plugin-rsc', 'custom-pkg', '@tuturuuu/types'],
        external: ['prior-ext'],
      },
      optimizeDeps: {
        exclude: ['next', 'next-themes', '@tuturuuu/types'],
      },
    };
    const ssrNoExternal = ['react', '@vitejs/plugin-rsc', 'lucide-react'];
    const ssrEnv: TestResolveEnv = {
      resolve: {
        noExternal: [...ssrNoExternal],
        external: ['prior-ssr'],
      },
    };
    const clientEnv: TestResolveEnv = {
      resolve: {
        noExternal: ['client-only-marker'],
        external: ['client-ext'],
      },
    };

    if (typeof hook === 'function') {
      hook.call({} as never, 'rsc', rscEnv as never, {} as never);
      hook.call({} as never, 'ssr', ssrEnv as never, {} as never);
      hook.call({} as never, 'client', clientEnv as never, {} as never);
    }

    const rscNoExternal = rscEnv.resolve.noExternal as Array<string | RegExp>;
    expect(rscNoExternal).toContain('custom-pkg');
    expect(rscNoExternal).toContain('next-themes');
    expect(matchesNoExternal(rscNoExternal, '@vitejs/plugin-rsc')).toBe(true);
    expect(matchesNoExternal(rscNoExternal, 'next/font/google')).toBe(true);
    expect(matchesNoExternal(rscNoExternal, '@tuturuuu/types')).toBe(false);
    expect(rscEnv.resolve.external).toEqual([
      'prior-ext',
      ...STOREFRONT_DEV_EXTERNAL,
    ]);
    expect(ssrEnv.resolve.noExternal).toEqual(ssrNoExternal);
    expect(ssrEnv.resolve.external).toEqual([
      'prior-ssr',
      ...STOREFRONT_DEV_EXTERNAL,
    ]);
    expect(clientEnv.resolve.noExternal).toEqual(['client-only-marker']);
    expect(clientEnv.resolve.external).toEqual(['client-ext']);
  });

  it('inherits ssr and rsc optimizeDeps.exclude in configResolved', () => {
    const plugin = storefrontLocalDevPlugin('/tmp/storefront-fixture');
    const hook = plugin.configResolved;
    expect(typeof hook).toBe('function');

    const rscExclude = [
      '@vitejs/plugin-rsc',
      'next',
      'next-themes',
      'sonner',
      '@radix-ui/react-dialog',
      '@tuturuuu/types',
      '@tuturuuu/internal-api',
      '@tuturuuu/internal-api/client',
    ];
    const resolved: TestResolvedConfig = {
      environments: {
        rsc: {
          resolve: {
            noExternal: true,
            external: ['prior-rsc'],
          },
          optimizeDeps: {
            exclude: [...rscExclude],
          },
        },
        ssr: {
          resolve: {
            noExternal: true,
            external: ['prior-ssr'],
          },
        },
      },
    };

    if (typeof hook === 'function') {
      hook.call({} as never, resolved as never);
    }

    const rscNoExternal = resolved.environments.rsc.resolve.noExternal as Array<
      string | RegExp
    >;
    expect(Array.isArray(rscNoExternal)).toBe(true);
    expect(rscNoExternal).toContain('next-themes');
    expect(rscNoExternal).toContain('sonner');
    expect(rscNoExternal).toContain('@radix-ui/react-dialog');
    expect(matchesNoExternal(rscNoExternal, '@vitejs/plugin-rsc')).toBe(true);
    expect(matchesNoExternal(rscNoExternal, 'next/font/google')).toBe(true);
    expect(matchesNoExternal(rscNoExternal, '@tuturuuu/types')).toBe(false);
    expect(matchesNoExternal(rscNoExternal, '@tuturuuu/internal-api')).toBe(
      false
    );
    expect(
      matchesNoExternal(rscNoExternal, '@tuturuuu/internal-api/client')
    ).toBe(false);
    expect(resolved.environments.ssr.resolve.noExternal).toBe(true);
    expect(resolved.environments.rsc.optimizeDeps?.exclude).toEqual(rscExclude);
    expect(resolved.environments.rsc.resolve.external).toEqual([
      'prior-rsc',
      ...STOREFRONT_DEV_EXTERNAL,
    ]);
    expect(resolved.environments.ssr.resolve.external).toEqual([
      'prior-ssr',
      ...STOREFRONT_DEV_EXTERNAL,
    ]);
  });

  it('matches next and next/font/google without matching next-other', () => {
    const merged = mergeStorefrontDevRscNoExternal(undefined, undefined, [
      'next',
      'sonner',
      '',
      '@tuturuuu/types',
      '@tuturuuu/devbox/subpath',
    ]);

    expect(matchesNoExternal(merged, 'next')).toBe(true);
    expect(matchesNoExternal(merged, 'next/font/google')).toBe(true);
    expect(matchesNoExternal(merged, 'next/font/local')).toBe(true);
    expect(matchesNoExternal(merged, 'next/navigation')).toBe(true);
    expect(matchesNoExternal(merged, 'next-other')).toBe(false);
    expect(merged).toContain('sonner');
    expect(merged).not.toContain('');
    expect(matchesNoExternal(merged, '@tuturuuu/types')).toBe(false);
    expect(matchesNoExternal(merged, '@tuturuuu/devbox/subpath')).toBe(false);
  });

  it('includes RSC virtual packages and excludes workspace externals', () => {
    const merged = mergeStorefrontDevRscNoExternal(undefined, [
      '@vitejs/plugin-rsc',
    ]);

    for (const included of [
      'react',
      'react-dom',
      'server-only',
      'client-only',
      '@vitejs/plugin-rsc',
      '@vitejs/plugin-rsc/rsc',
      '@tanstack/react-start',
      '@tanstack/react-router',
      '@tuturuuu/start-bridge/start/page-route',
      'next',
      'next/font/google',
      'next-intl/server',
      'nuqs/adapters/next/app',
    ]) {
      expect(matchesNoExternal(merged, included)).toBe(true);
    }

    for (const excluded of [
      'next-other',
      '@tuturuuu/internal-api',
      '@tuturuuu/internal-api/dist/client.js',
      '@tuturuuu/types',
      '@tuturuuu/types/primitives',
      '@tuturuuu/devbox',
    ]) {
      expect(matchesNoExternal(merged, excluded)).toBe(false);
    }
  });

  it('strips standalone ?v=<hex> only from raw node_modules paths', () => {
    const rawIconPath =
      '/wt/node_modules/.bun/lucide-react@1.61.0/lucide-react.mjs';
    expect(stripRscDevVersionQuery(`${rawIconPath}?v=1794596e`)).toBe(
      rawIconPath
    );

    for (const preserved of [
      '/wt/node_modules/.vite/deps_rsc/react.js?v=1794596e',
      '\0virtual:vite-rsc/css?v=1794596e',
      '/wt/apps/storefront/src/app/page.tsx?v=1794596e',
      '/wt/apps/storefront/src/app/page.tsx?from=/node_modules/x?v=1794596e',
      `${rawIconPath}?V=1794596e`,
      `${rawIconPath}?v=1794596E`,
      `${rawIconPath}?url=icon?v=1794596e`,
      `${rawIconPath}?v=1794596e#hash`,
      `${rawIconPath}#frag?v=1794596e`,
      `${rawIconPath}?v=1794596e&raw=1`,
    ]) {
      expect(stripRscDevVersionQuery(preserved)).toBe(preserved);
    }
  });

  it('strips raw node_modules ?v queries in rsc pre-hook', async () => {
    const plugin = storefrontLocalDevPlugin('/tmp/storefront-fixture');
    const hook = plugin.resolveId;
    expect(typeof hook).toBe('object');
    if (typeof hook !== 'object' || !hook) return;
    expect(hook.order).toBe('pre');

    const rawId = '/wt/node_modules/.bun/lucide-react@1.61.0/lucide-react.mjs';
    const resolveMock = vi.fn(async (source: string) => {
      if (source === 'lucide-react') {
        return { id: `${rawId}?v=1794596e`, external: false };
      }
      if (source === 'react') {
        return {
          id: '/wt/node_modules/.vite/deps_rsc/react.js?v=1794596e',
          external: false,
        };
      }
      if (source === '@tuturuuu/internal-api') {
        return { id: `${rawId}?v=1794596e`, external: true };
      }
      return null;
    });

    const rscCtx = { environment: { name: 'rsc' }, resolve: resolveMock };
    const ssrCtx = { environment: { name: 'ssr' }, resolve: resolveMock };
    const clientCtx = { environment: { name: 'client' }, resolve: resolveMock };

    const stripped = await hook.handler.call(
      rscCtx as never,
      'lucide-react',
      '/wt/packages/icons/src/index.ts',
      { attributes: {}, isEntry: false } as never
    );
    expect(stripped).toEqual({ id: rawId, external: false });
    expect(resolveMock).toHaveBeenCalledWith(
      'lucide-react',
      '/wt/packages/icons/src/index.ts',
      { attributes: {}, isEntry: false, skipSelf: true }
    );

    const optimized = await hook.handler.call(
      rscCtx as never,
      'react',
      '/wt/apps/storefront/src/app/layout.tsx',
      { attributes: {}, isEntry: false } as never
    );
    expect(optimized).toEqual({
      id: '/wt/node_modules/.vite/deps_rsc/react.js?v=1794596e',
      external: false,
    });

    const externalRes = await hook.handler.call(
      rscCtx as never,
      '@tuturuuu/internal-api',
      '/wt/apps/storefront/src/app/page.tsx',
      { attributes: {}, isEntry: false } as never
    );
    expect(externalRes).toEqual({
      id: `${rawId}?v=1794596e`,
      external: true,
    });

    const unresolved = await hook.handler.call(
      rscCtx as never,
      'missing-pkg',
      '/wt/apps/storefront/src/app/page.tsx',
      { attributes: {}, isEntry: false } as never
    );
    expect(unresolved).toBeNull();

    resolveMock.mockClear();
    expect(
      await hook.handler.call(
        ssrCtx as never,
        'lucide-react',
        '/wt/packages/icons/src/index.ts',
        { attributes: {}, isEntry: false } as never
      )
    ).toBeNull();
    expect(
      await hook.handler.call(
        clientCtx as never,
        'lucide-react',
        '/wt/packages/icons/src/index.ts',
        { attributes: {}, isEntry: false } as never
      )
    ).toBeNull();
    expect(
      await hook.handler.call(
        rscCtx as never,
        'virtual:vite-rsc/assets-manifest',
        '/wt/apps/storefront/src/app/layout.tsx',
        { attributes: {}, isEntry: false } as never
      )
    ).toBeNull();
    expect(
      await hook.handler.call(
        rscCtx as never,
        '\0virtual:vite-rsc/css',
        '/wt/apps/storefront/src/app/layout.tsx',
        { attributes: {}, isEntry: false } as never
      )
    ).toBeNull();
    expect(
      await hook.handler.call(
        rscCtx as never,
        'lucide-react',
        '/wt/packages/icons/src/index.ts',
        { attributes: {}, isEntry: false, scan: true } as never
      )
    ).toBeNull();
    expect(resolveMock).not.toHaveBeenCalled();
  });
});
