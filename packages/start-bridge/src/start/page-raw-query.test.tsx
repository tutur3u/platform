// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NextResponse } from '../next/server';
import { withBridgeRequest } from '../server/request-context';
import { resolvePageLocation } from './page-location';
import { currentPageSearch, rawSearchFromSearchParams } from './page-params';
import { resolveBridgePage } from './page-render';

describe('raw query preservation across resolvePageLocation and resolveBridgePage', () => {
  const rawQuery = '?a=1&b=2&a=3&space=a%20b&q=a%2Fb';

  it('recovers the raw incoming Request query on SSR even when TanStack re-serializes href', async () => {
    let observedFromParams: string | undefined;
    let observedFromContext: string | undefined;
    const pages = [{ file: 'root', pattern: '/' }] as const;
    const modules = {
      root: {
        page: async () => ({
          default: async ({
            searchParams,
          }: {
            searchParams: Promise<Record<string, string | string[]>>;
          }) => {
            observedFromParams = rawSearchFromSearchParams(await searchParams);
            observedFromContext = currentPageSearch();
            return <div>ok</div>;
          },
        }),
        layouts: [],
      },
    };

    for (const expectedSearch of [rawQuery, '?']) {
      observedFromParams = undefined;
      observedFromContext = undefined;
      // Simulate TanStack's mangled location.href while the incoming Request has the raw query.
      const mangledHref = expectedSearch === '?' ? '/' : '/?a=3&b=2&space=a+b';
      await withBridgeRequest(
        {
          request: new Request(
            `https://tuturuuu.com/storefront${expectedSearch}`
          ),
          appBase: '/storefront',
        },
        async () => {
          const located = await resolvePageLocation(mangledHref);
          expect(located).toBe(`/${expectedSearch}`);
          const resolved = await resolveBridgePage({
            href: located,
            pages,
            modules,
          });
          expect(resolved?.status).toBe(200);
        }
      );
      expect(observedFromParams).toBe(expectedSearch);
      expect(observedFromContext).toBe(expectedSearch);
    }
  });

  it('preserves raw interleaved query and bare ? across /_serverFn client navigation through proxy', async () => {
    for (const expectedSearch of [rawQuery, '?']) {
      const seenByProxy: string[] = [];
      const located = await withBridgeRequest(
        {
          request: new Request(
            'https://tuturuuu.com/storefront/_serverFn/loadPage',
            { method: 'POST' }
          ),
          appBase: '/storefront',
        },
        () =>
          resolvePageLocation(`/${expectedSearch}`, {
            serverFnBase: '/_serverFn',
            proxy: async (req) => {
              seenByProxy.push(req.url);
              return NextResponse.rewrite(new URL('/storefront/en', req.url));
            },
          })
      );
      expect(seenByProxy).toEqual([
        `https://tuturuuu.com/storefront/${expectedSearch === '?' ? '' : expectedSearch}`,
      ]);
      expect(located).toBe(`/en${expectedSearch}`);
    }
  });

  it('carries raw query across the render boundary without bridge request context and keeps searchParams keys clean', async () => {
    for (const expectedSearch of [rawQuery, '?']) {
      let observedRaw: string | undefined;
      let observedKeys: string[] = [];
      let observedRecord: Record<string, string | string[]> | undefined;
      const resolved = await resolveBridgePage({
        href: `/${expectedSearch}`,
        pages: [{ file: 'root', pattern: '/' }],
        modules: {
          root: {
            page: async () => ({
              default: async ({
                searchParams,
              }: {
                searchParams: Promise<Record<string, string | string[]>>;
              }) => {
                const params = await searchParams;
                observedRaw = rawSearchFromSearchParams(params);
                observedKeys = Object.keys(params);
                observedRecord = { ...params };
                return <div>ok</div>;
              },
            }),
            layouts: [],
          },
        },
      });
      expect(resolved?.status).toBe(200);
      expect(observedRaw).toBe(expectedSearch);
      if (expectedSearch === '?') {
        expect(observedKeys).toEqual([]);
        expect(observedRecord).toEqual({});
      } else {
        expect(observedKeys).toEqual(['a', 'b', 'space', 'q']);
        expect(observedRecord).toEqual({
          a: ['1', '3'],
          b: '2',
          space: 'a b',
          q: 'a/b',
        });
      }
    }
  });
});
