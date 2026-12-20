// @vitest-environment jsdom
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { hydrate } from '@tanstack/router-core/ssr/client';
import { getNormalizedURL } from '@tanstack/router-core/ssr/server';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridgePageRoute } from './page-route';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { $_TSR?: unknown }).$_TSR;
  delete (globalThis as Record<string, unknown>).__tuturuuuAppBase;
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function Tree({ tree }: { tree: ReactNode }) {
  return tree;
}

function renderable(tree: ReactNode) {
  const element = createElement(Tree, { tree });
  return new Proxy(element, {
    get: (target, key) =>
      key === Symbol.for('tanstack.rsc.getTree')
        ? () => tree
        : Reflect.get(target, key),
  });
}

function pageData(label: string) {
  return {
    pattern: '/[page]',
    head: { meta: [], links: [] },
    html: {},
    body: {},
    content: renderable(<p data-testid="loaded-href">{label}</p>),
  };
}

type Load = (href: string) => Promise<ReturnType<typeof pageData>>;

interface RouterOptions {
  basepath?: string;
  history?: ReturnType<typeof createMemoryHistory>;
  rootValidateSearch?: (
    search: Record<string, unknown>
  ) => Record<string, unknown>;
}

function makeRouter(load: Load, opts: RouterOptions = {}) {
  const root = createRootRoute({
    component: Outlet,
    ...(opts.rootValidateSearch
      ? { validateSearch: opts.rootValidateSearch }
      : {}),
  });
  const base = createBridgePageRoute({ load });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...base,
  } as never);
  return createRouter({
    routeTree: root.addChildren([page]),
    history: opts.history ?? createBrowserHistory(),
    basepath: opts.basepath,
    defaultPreload: 'intent',
    defaultStaleTime: 30_000,
    defaultPreloadStaleTime: 30_000,
  });
}

const shown = () => screen.getByTestId('loaded-href').textContent;

const leafMatch = (router: ReturnType<typeof makeRouter>, href: string) => {
  const matches = router.matchRoutes(router.buildLocation({ href } as never));
  const last = matches.at(-1);
  if (!last) throw new Error(`No leaf match for ${href}`);
  return last;
};

describe('createBridgePageRoute SSR hydration parity (TanStack defaults)', () => {
  const cases = [
    '/login?refresh=1.0',
    '/login?next=/demo',
    '/p?x=%31',
    '/p?space=a%20b',
    '/p?refresh',
    '/p?a=1&&b=2',
    '/p?q=hello(world)',
  ] as const;

  it.each(cases)(
    'hydrates %s from Start getNormalizedURL with zero client loader calls',
    async (raw) => {
      const normalized = getNormalizedURL(
        new URL(raw, 'http://storefront.invalid')
      ).url;
      const serverPath =
        normalized.pathname + normalized.search + normalized.hash;
      const serverRouter = makeRouter(async (href) => pageData(href), {
        history: createMemoryHistory({ initialEntries: [serverPath] }),
      });
      const serverMatches = serverRouter.matchRoutes(
        serverRouter.state.location
      );
      const serverRoot = serverMatches[0];
      const serverLeaf = serverMatches.at(-1);
      if (!serverRoot || !serverLeaf) {
        throw new Error(`Missing server matches for ${raw}`);
      }

      window.history.replaceState(null, '', raw);
      const clientFetches: string[] = [];
      const router = makeRouter(async (href) => {
        clientFetches.push(href);
        return pageData(`client:${href}`);
      });

      (window as unknown as { $_TSR: unknown }).$_TSR = {
        buffer: [],
        initialized: false,
        router: {
          manifest: { routes: {} },
          matches: [
            {
              i: serverRoot.id.replaceAll('/', '#'),
              u: Date.now(),
              s: 'success',
              ssr: true,
            },
            {
              i: serverLeaf.id.replaceAll('/', '#'),
              u: Date.now(),
              s: 'success',
              ssr: true,
              l: pageData(`ssr:${raw}`),
            },
          ],
        },
      };

      await hydrate(router);
      render(<RouterProvider router={router} />);
      await new Promise((resolve) => setTimeout(resolve, 30));

      const clientLeaf = router.matchRoutes(router.state.location).at(-1);
      expect(clientLeaf?.id).toBe(serverLeaf.id);
      expect(clientFetches).toEqual([]);
      expect(shown()).toBe(`ssr:${raw}`);
    }
  );
});

describe('createBridgePageRoute search-keyed cache isolation across bridge apps', () => {
  it.each([
    { app: 'root-mounted app', basepath: undefined, prefix: '' },
    { app: 'storefront', basepath: '/storefront', prefix: '/storefront' },
    { app: 'admin', basepath: '/admin', prefix: '/admin' },
    { app: 'workspace', basepath: '/workspace', prefix: '/workspace' },
  ])(
    'never reuses cached preload data for distinct search params ($app)',
    async ({ basepath, prefix }) => {
      if (basepath) {
        (globalThis as Record<string, unknown>).__tuturuuuAppBase = basepath;
      }
      window.history.replaceState(null, '', `${prefix}/home`);
      const loaded: string[] = [];
      const router = makeRouter(
        async (href) => {
          loaded.push(href);
          return pageData(href);
        },
        { basepath }
      );

      render(<RouterProvider router={router} />);
      await waitFor(() => expect(loaded.length).toBe(1));

      expect(leafMatch(router, `${prefix}/shop?a=1`).id).not.toBe(
        leafMatch(router, `${prefix}/shop?a=2`).id
      );

      await act(async () => {
        await router.preloadRoute({ href: `${prefix}/shop?a=1` } as never);
        await router.navigate({ href: `${prefix}/shop?a=2` });
      });

      expect(loaded).toHaveLength(3);
      expect(loaded[1]).toContain('/shop?a=1');
      expect(loaded[2]).toContain('/shop?a=2');
      expect(shown()).toContain('/shop?a=2');
    }
  );

  it('keeps in-flight preload isolated from navigation to a different search value', async () => {
    window.history.replaceState(null, '', '/home');
    const gate = deferred();
    const loaded: string[] = [];
    const router = makeRouter(async (href) => {
      loaded.push(href);
      if (href === '/shop?a=1') await gate.promise;
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/home')).toBeTruthy();

    const pendingPreload = router.preloadRoute({ href: '/shop?a=1' } as never);
    await act(async () => {
      await router.navigate({ href: '/shop?a=2' });
    });
    expect(shown()).toBe('/shop?a=2');

    await act(async () => {
      gate.resolve();
      await pendingPreload;
    });
    expect(shown()).toBe('/shop?a=2');
    expect(loaded).toEqual(['/home', '/shop?a=1', '/shop?a=2']);
  });

  it('prevents wrong-data reuse when a root validateSearch injects a default', async () => {
    const addsDefault = (search: Record<string, unknown>) => ({
      ...search,
      page: search.page ?? 1,
    });
    window.history.replaceState(null, '', '/home');
    const loaded: string[] = [];
    const router = makeRouter(
      async (href) => {
        loaded.push(href);
        return pageData(href);
      },
      { rootValidateSearch: addsDefault }
    );

    render(<RouterProvider router={router} />);
    await waitFor(() => expect(loaded.length).toBe(1));

    const refreshOn = leafMatch(router, '/login?refresh=1');
    const refreshOff = leafMatch(router, '/login?refresh=0');
    expect(refreshOn.id).not.toBe(refreshOff.id);

    await act(async () => {
      await router.preloadRoute({ href: '/login?refresh=1' } as never);
      await router.navigate({ href: '/login?refresh=0' });
    });

    expect(loaded).toHaveLength(3);
    expect(loaded[1]).toContain('refresh=1');
    expect(loaded[2]).toContain('refresh=0');
    expect(shown()).toContain('refresh=0');
  });

  it('canonicalizes numeric search state so equal-value edits agree with router state', async () => {
    window.history.replaceState(null, '', '/login?refresh=1.0');
    const router = makeRouter(async (href) => pageData(href));

    render(<RouterProvider router={router} />);
    await waitFor(() => expect(shown()).toBeTruthy());

    expect(router.state.location.search).toEqual({ refresh: 1 });

    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: ((prev: Record<string, unknown>) => ({
          ...prev,
          refresh: 1,
        })) as never,
      });
    });
    expect(router.state.location.search).toEqual({ refresh: 1 });

    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: ((prev: Record<string, unknown>) => ({
          ...prev,
          refresh: 0,
        })) as never,
      });
    });
    expect(window.location.search).toBe('?refresh=0');

    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: ((prev: Record<string, unknown>) => ({
          ...prev,
          refresh: 1,
        })) as never,
      });
    });
    expect(window.location.search).toBe('?refresh=1');
  });
});
