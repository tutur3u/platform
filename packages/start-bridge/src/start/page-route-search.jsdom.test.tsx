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
import {
  attachRouterServerSsrUtils,
  getNormalizedURL,
} from '@tanstack/router-core/ssr/server';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridgePageRoute, invalidateBridgePages } from './page-route';

const injectedScripts: HTMLScriptElement[] = [];

afterEach(() => {
  cleanup();
  while (injectedScripts.length > 0) {
    injectedScripts.pop()?.remove();
  }
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { $_TSR?: unknown }).$_TSR;
  delete (window as unknown as { $R?: unknown }).$R;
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

/** Plain seroval-serializable payload for real server router dehydration. */
function serializablePageData(label: string) {
  return {
    pattern: '/[page]',
    head: { meta: [], links: [] },
    html: {},
    body: {},
    content: label,
  };
}

type Load = (
  href: string
) => Promise<
  ReturnType<typeof pageData> | ReturnType<typeof serializablePageData>
>;

interface RouterOptions {
  basepath?: string;
  history?: ReturnType<typeof createMemoryHistory>;
  isServer?: boolean;
  rootValidateSearch?: (
    search: Record<string, unknown>
  ) => Record<string, unknown>;
}

function makeRouter(load: Load, opts: RouterOptions = {}) {
  const root = createRootRoute({
    component: () => (
      <div data-testid="route-shell">
        <Outlet />
      </div>
    ),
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
    isServer: opts.isServer,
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

describe('createBridgePageRoute real SSR dehydrate->hydrate parity (TanStack defaults)', () => {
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
    'dehydrates %s through real Start server SSR and hydrates with zero client loader calls',
    async (raw) => {
      // Server router runs BEFORE browser history moves to `raw`, matching
      // real SSR where the server router has no browser window.location.
      const normalized = getNormalizedURL(
        new URL(raw, 'http://storefront.invalid')
      ).url;
      const serverPath =
        normalized.pathname + normalized.search + normalized.hash;
      const serverFetches: string[] = [];
      const serverRouter = makeRouter(
        async (href) => {
          serverFetches.push(href);
          return serializablePageData(`ssr:${href}`);
        },
        {
          history: createMemoryHistory({ initialEntries: [serverPath] }),
          isServer: true,
        }
      );

      attachRouterServerSsrUtils({
        router: serverRouter,
        manifest: undefined,
      });

      let scriptSources: string[] = [];
      try {
        await serverRouter.load();
        await serverRouter.serverSsr?.dehydrate();
        const tags = serverRouter.serverSsr?.takeInitialHydrationScriptTags();
        scriptSources = (tags?.before ?? [])
          .map((tag) => tag.children)
          .filter(
            (src): src is string => typeof src === 'string' && src.length > 0
          );
      } finally {
        serverRouter.serverSsr?.cleanup();
      }

      expect(serverFetches).toHaveLength(1);
      expect(scriptSources.length).toBeGreaterThan(0);

      // Execute the real server-emitted hydration scripts in jsdom with
      // document.currentScript bound so TanStack's inline bootstrap runs verbatim.
      window.history.replaceState(null, '', raw);
      for (const source of scriptSources) {
        const script = document.createElement('script');
        script.setAttribute('data-tsr-stream-part', '');
        document.head.appendChild(script);
        injectedScripts.push(script);
        Object.defineProperty(document, 'currentScript', {
          configurable: true,
          value: script,
        });
        try {
          new Function(source)();
        } finally {
          delete (document as unknown as { currentScript?: unknown })
            .currentScript;
        }
      }

      const clientFetches: string[] = [];
      const clientRouter = makeRouter(async (href) => {
        clientFetches.push(href);
        return serializablePageData(`client:${href}`);
      });

      await hydrate(clientRouter);
      render(<RouterProvider router={clientRouter} />);
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(clientFetches).toEqual([]);
      expect(screen.getByTestId('route-shell').textContent).toBe(
        `ssr:${serverFetches[0]}`
      );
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
    'keeps speculation empty and loads each distinct search on visit ($app)',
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
        expect(loaded).toHaveLength(1);
        await router.navigate({ href: `${prefix}/shop?a=1` });
      });
      expect(shown()).toContain('/shop?a=1');
      await act(async () => {
        await router.navigate({ href: `${prefix}/shop?a=2` });
      });

      expect(loaded).toHaveLength(3);
      expect(loaded[1]).toContain('/shop?a=1');
      expect(loaded[2]).toContain('/shop?a=2');
      expect(shown()).toContain('/shop?a=2');
    }
  );

  it('does not join a simultaneous preload for another search', async () => {
    window.history.replaceState(null, '', '/home');
    const loaded: string[] = [];
    const router = makeRouter(async (href) => {
      loaded.push(href);
      return pageData(href);
    });
    render(<RouterProvider router={router} />);
    await screen.findByText('/home');
    await act(async () => {
      const preload = router.preloadRoute({ href: '/shop?a=1' } as never);
      await router.navigate({ href: '/shop?a=2' });
      await preload;
    });
    expect(shown()).toBe('/shop?a=2');
    expect(loaded).toEqual(['/home', '/shop?a=2']);
  });

  it('keeps a late search response from replacing a newer visit', async () => {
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

    let pending!: Promise<void>;
    await act(async () => {
      pending = router.navigate({ href: '/shop?a=1' });
    });
    await waitFor(() => expect(loaded).toContain('/shop?a=1'));
    await act(async () => {
      await router.navigate({ href: '/shop?a=2' });
    });
    expect(shown()).toBe('/shop?a=2');

    await act(async () => {
      gate.resolve();
      await pending;
    });
    expect(shown()).toBe('/shop?a=2');
    expect(loaded).toEqual(['/home', '/shop?a=1', '/shop?a=2']);
  });

  it('shares match identity across equivalent validated defaults without wrong-data reuse', async () => {
    const addsDefault = (search: Record<string, unknown>) => ({
      ...search,
      page: search.page ?? 1,
    });
    window.history.replaceState(null, '', '/home');
    const loaded: string[] = [];
    const router = makeRouter(
      async (href) => {
        loaded.push(href);
        const page =
          new URL(href, 'http://storefront.invalid').searchParams.get('page') ??
          '1';
        return pageData(`page:${page}`);
      },
      { rootValidateSearch: addsDefault }
    );

    render(<RouterProvider router={router} />);
    await waitFor(() => expect(loaded.length).toBe(1));

    const bareShop = leafMatch(router, '/shop');
    const explicitPage1 = leafMatch(router, '/shop?page=1');
    const page2 = leafMatch(router, '/shop?page=2');

    // Equivalent validated search shares one cache key and valid data.
    expect(bareShop.search).toEqual({ page: 1 });
    expect(explicitPage1.search).toEqual({ page: 1 });
    expect(bareShop.loaderDeps).toEqual(explicitPage1.loaderDeps);
    expect(bareShop.id).toBe(explicitPage1.id);
    expect(page2.search).toEqual({ page: 2 });
    expect(page2.loaderDeps).not.toEqual(explicitPage1.loaderDeps);
    expect(page2.id).not.toBe(explicitPage1.id);

    await act(async () => {
      await router.preloadRoute({ href: '/shop?page=1' } as never);
      expect(loaded).toHaveLength(1);
      await router.navigate({ href: '/shop' });
    });
    expect(loaded).toHaveLength(2);
    expect(shown()).toBe('page:1');

    // Distinct validated search must never reuse the page:1 entry.
    await act(async () => {
      await router.navigate({ href: '/shop?page=2' });
    });
    expect(loaded).toHaveLength(3);
    expect(shown()).toBe('page:2');

    // Distinct refresh values remain isolated under the same root validateSearch.
    const refreshOn = leafMatch(router, '/login?refresh=1');
    const refreshOff = leafMatch(router, '/login?refresh=0');
    expect(refreshOn.id).not.toBe(refreshOff.id);

    await act(async () => {
      await router.preloadRoute({ href: '/login?refresh=1' } as never);
      expect(loaded).toHaveLength(3);
      await router.navigate({ href: '/login?refresh=1' });
      await router.navigate({ href: '/login?refresh=0' });
    });
    expect(loaded).toHaveLength(5);
    expect(loaded[3]).toContain('refresh=1');
    expect(loaded[4]).toContain('refresh=0');
  });

  it('partitions canonical search by committed scope and permission generation', async () => {
    window.history.replaceState(null, '', '/shop');
    let scope = { session: 'first', workspace: 'alpha', capability: 'one' };
    let label = 'initial';
    const router = makeRouter(async () => ({ ...pageData(label), scope }), {
      rootValidateSearch: (search) => ({ ...search, page: search.page ?? 1 }),
    });
    render(<RouterProvider router={router} />);
    await screen.findByText(label);

    function identities() {
      const first = leafMatch(router, '/shop').id;
      const second = leafMatch(router, '/shop?page=2').id;
      expect(leafMatch(router, '/shop?page=1').id).toBe(first);
      expect(second).not.toBe(first);
      return { first, second };
    }
    let previous = identities();
    for (const field of ['session', 'workspace', 'capability'] as const) {
      scope = { ...scope, [field]: 'replacement' };
      label = field;
      await act(() => router.invalidate());
      await screen.findByText(label);
      const current = identities();
      expect(current.first).not.toBe(previous.first);
      expect(current.second).not.toBe(previous.second);
      previous = current;
    }

    label = 'revalidated';
    await act(async () => {
      invalidateBridgePages('permissions');
    });
    await screen.findByText(label);
    const current = identities();
    expect(current.first).not.toBe(previous.first);
    expect(current.second).not.toBe(previous.second);
  });

  it('distinguishes query grants without copying them into match IDs', () => {
    const router = makeRouter(async (href) => pageData(href));
    const first = leafMatch(router, '/shop?token=example-grant-a');
    const second = leafMatch(router, '/shop?token=example-grant-b');
    expect(first.id).not.toBe(second.id);
    for (const match of [first, second]) {
      expect(match.id).not.toContain('example-grant');
      expect(JSON.stringify(match.loaderDeps)).not.toContain('example-grant');
    }
  });

  it('keeps browser URL ?refresh=1.0 on equal-value no-op edit while canonical router search is { refresh: 1 }', async () => {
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
    expect(window.location.search).toBe('?refresh=1.0');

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
