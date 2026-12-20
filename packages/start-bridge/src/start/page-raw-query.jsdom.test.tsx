// @vitest-environment jsdom
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { hydrate } from '@tanstack/router-core/ssr/client';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import Link from '../next/link';
import { useRouter as useBridgeRouter } from '../next/navigation';
import {
  createBridgePageRoute,
  parseBridgeSearch,
  stringifyBridgeSearch,
} from './page-route';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { $_TSR?: unknown }).$_TSR;
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function Tree({ tree }: { tree: ReactNode }) {
  return tree;
}

function renderable(tree: ReactNode) {
  const element = createElement(Tree, { tree });
  return new Proxy(element, {
    get: (target, key) => {
      if (key === Symbol.for('tanstack.rsc.getTree')) return () => tree;
      return Reflect.get(target, key);
    },
  });
}

function makeRouter(
  load: (href: string) => Promise<{
    pattern: string;
    head: { meta: never[]; links: never[] };
    html: Record<string, never>;
    body: Record<string, never>;
    content: unknown;
  }>,
  options?: {
    basepath?: string;
    defaultPreload?: 'intent' | false;
    defaultStaleTime?: number;
    defaultPreloadStaleTime?: number;
    rootComponent?: () => ReactNode;
  }
) {
  const root = createRootRoute({
    component: options?.rootComponent ?? Outlet,
  });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...createBridgePageRoute({ load }),
  });
  return createRouter({
    routeTree: root.addChildren([page]),
    history: createBrowserHistory(),
    basepath: options?.basepath,
    parseSearch: parseBridgeSearch,
    stringifySearch: stringifyBridgeSearch,
    defaultPreload: options?.defaultPreload ?? 'intent',
    defaultStaleTime: options?.defaultStaleTime,
    defaultPreloadStaleTime: options?.defaultPreloadStaleTime ?? 30_000,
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

describe('parseBridgeSearch / stringifyBridgeSearch encoding table and invariants', () => {
  const collidingPairs: ReadonlyArray<[string, string, string]> = [
    ['invalid UTF-8 vs U+FFFD', '?a=%FF', '?a=%EF%BF%BD'],
    ['valueless key vs empty value', '?refresh', '?refresh='],
    ['empty ampersand segment', '?a=1&&b=2', '?a=1&b=2'],
    ['integer-key reordering', '?2=b&1=a', '?1=a&2=b'],
    ['percent-encoded ASCII digit', '?a=%31', '?a=1'],
    ['percent-20 vs plus space', '?space=a%20b', '?space=a+b'],
    ['hex-case variant', '?x=%2f', '?x=%2F'],
    ['numeric float vs integer', '?refresh=1.0', '?refresh=1'],
    ['repeated keys vs JSON array', '?a=1&a=3', '?a=%5B1%2C3%5D'],
    [
      'interleaved duplicate keys',
      '?a=1&b=2&a=3&space=a%20b',
      '?a=%5B1%2C3%5D&b=2&space=a+b',
    ],
    ['bare question mark vs empty', '?', ''],
  ];

  it.each(collidingPairs)(
    'round-trips and separates %s (%j vs %j) byte-for-byte with distinct router matchIds',
    (_label, rawA, rawB) => {
      const router = makeRouter(async (href) => pageData(href));
      const locA = router.buildLocation({ href: `/shop${rawA}` } as never);
      const locB = router.buildLocation({ href: `/shop${rawB}` } as never);

      expect(locA.searchStr).toBe(rawA);
      expect(locB.searchStr).toBe(rawB);
      expect(locA.href).toBe(`/shop${rawA}`);
      expect(locB.href).toBe(`/shop${rawB}`);

      const matchesA = router.matchRoutes(locA);
      const matchesB = router.matchRoutes(locB);
      const leafA = matchesA[matchesA.length - 1];
      const leafB = matchesB[matchesB.length - 1];
      expect(leafA?.loaderDeps).toEqual({ raw: rawA });
      expect(leafB?.loaderDeps).toEqual({ raw: rawB });
      expect(leafA?.id).not.toBe(leafB?.id);
    }
  );

  it('always normalizes a missing leading question mark so pathname concatenation cannot corrupt the path', () => {
    const parsed = parseBridgeSearch('refresh=1.0');
    expect(stringifyBridgeSearch(parsed)).toBe('?refresh=1.0');
    expect(stringifyBridgeSearch(parseBridgeSearch(''))).toBe('');
    expect(stringifyBridgeSearch(parseBridgeSearch('?'))).toBe('?');
  });

  it('preserves bare ? on unmounted navigation and mounted basepath preload even when URL serialization drops it', async () => {
    window.history.replaceState(null, '', '/shop');
    const unmountedHrefs: string[] = [];
    const unmounted = makeRouter(async (href) => {
      unmountedHrefs.push(href);
      return pageData(href);
    });
    render(<RouterProvider router={unmounted} />);
    expect(await screen.findByText('/shop')).toBeTruthy();
    await act(async () => {
      await unmounted.navigate({ href: '/shop?' });
    });
    expect(await screen.findByText('/shop?')).toBeTruthy();
    expect(unmountedHrefs).toEqual(['/shop', '/shop?']);
    cleanup();

    window.history.replaceState(null, '', '/storefront/other');
    const mountedHrefs: string[] = [];
    const mounted = makeRouter(
      async (href) => {
        mountedHrefs.push(href);
        return pageData(href);
      },
      { basepath: '/storefront' }
    );
    render(<RouterProvider router={mounted} />);
    expect(await screen.findByText('/other')).toBeTruthy();
    await act(async () => {
      await mounted.preloadRoute({ href: '/storefront/shop?' } as never);
    });
    expect(mountedHrefs).toEqual(['/other', '/storefront/shop?']);
  });
});

describe('createBridgePageRoute structural raw-query behavior in TanStack Router', () => {
  it('isolates in-flight donor flights between colliding preloads and navigations (both directions)', async () => {
    window.history.replaceState(null, '', '/shop');
    const receivedHrefs: string[] = [];
    const p10Started = deferred();
    const p10Gate = deferred();
    const p1Started = deferred();
    const p1Gate = deferred();
    let holdRefresh1 = false;

    const router = makeRouter(
      async (href) => {
        receivedHrefs.push(href);
        const query = href.includes('?') ? href.slice(href.indexOf('?')) : '';
        const refresh = new URLSearchParams(query).get('refresh');
        const decision =
          refresh === '1' ? 'redirect:cross-app-refresh' : 'redirect:demo';
        if (href === '/login?refresh=1.0') {
          p10Started.resolve();
          await p10Gate.promise;
        }
        if (href === '/auth?refresh=1' && holdRefresh1) {
          p1Started.resolve();
          await p1Gate.promise;
        }
        return pageData(`${decision}|${href}`);
      },
      { defaultStaleTime: 30_000, defaultPreloadStaleTime: 30_000 }
    );

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('redirect:demo|/shop')).toBeTruthy();

    // Direction 1: slow preload /login?refresh=1.0, navigate /login?refresh=1 before it settles
    const slow10 = router.preloadRoute({ href: '/login?refresh=1.0' } as never);
    await p10Started.promise;

    await act(async () => {
      await router.navigate({ href: '/login?refresh=1' });
    });
    expect(screen.getByTestId('loaded-href').textContent).toBe(
      'redirect:cross-app-refresh|/login?refresh=1'
    );
    expect(window.location.search).toBe('?refresh=1');

    await act(async () => {
      p10Gate.resolve();
      await slow10;
    });
    expect(screen.getByTestId('loaded-href').textContent).toBe(
      'redirect:cross-app-refresh|/login?refresh=1'
    );

    // Direction 2 (fresh path /auth): slow preload /auth?refresh=1, navigate /auth?refresh=1.0 before it settles
    holdRefresh1 = true;
    const slow1 = router.preloadRoute({ href: '/auth?refresh=1' } as never);
    await p1Started.promise;

    await act(async () => {
      await router.navigate({ href: '/auth?refresh=1.0' });
    });
    expect(screen.getByTestId('loaded-href').textContent).toBe(
      'redirect:demo|/auth?refresh=1.0'
    );
    expect(window.location.search).toBe('?refresh=1.0');

    await act(async () => {
      p1Gate.resolve();
      await slow1;
    });
    expect(screen.getByTestId('loaded-href').textContent).toBe(
      'redirect:demo|/auth?refresh=1.0'
    );
    expect(receivedHrefs).toContain('/login?refresh=1');
    expect(receivedHrefs).toContain('/auth?refresh=1.0');
  });

  it('never flashes or commits a preload-without-commit match when navigating to a colliding query', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const seenRendered: string[] = [];
    const receivedHrefs: string[] = [];

    const router = makeRouter(
      async (href) => {
        receivedHrefs.push(href);
        return pageData(href);
      },
      { defaultStaleTime: 30_000, defaultPreloadStaleTime: 30_000 }
    );

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    // Complete preload for /login?refresh=1.0 into _cache without committing it
    await act(async () => {
      await router.preloadRoute({ href: '/login?refresh=1.0' } as never);
    });
    expect(receivedHrefs).toEqual(['/shop?a=1', '/login?refresh=1.0']);

    // Navigate to colliding /login?refresh=1: must load /login?refresh=1 directly, never /login?refresh=1.0
    await act(async () => {
      await router.navigate({ href: '/login?refresh=1' });
      seenRendered.push(screen.getByTestId('loaded-href').textContent ?? '');
    });
    expect(seenRendered).toEqual(['/login?refresh=1']);
    expect(receivedHrefs).toEqual([
      '/shop?a=1',
      '/login?refresh=1.0',
      '/login?refresh=1',
    ]);
  });

  it('hydrates SSR raw-query match without refetching and does not reuse it for a colliding prefetch', async () => {
    window.history.replaceState(null, '', '/login?refresh=1.0');
    const receivedHrefs: string[] = [];

    const root = createRootRoute({ component: Outlet });
    const page = createRoute({
      getParentRoute: () => root,
      path: '$',
      ...createBridgePageRoute({
        load: async (href) => {
          receivedHrefs.push(href);
          return pageData(`client:${href}`);
        },
      }),
    });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createBrowserHistory(),
      parseSearch: parseBridgeSearch,
      stringifySearch: stringifyBridgeSearch,
      defaultStaleTime: 30_000,
      defaultPreloadStaleTime: 30_000,
    });

    // Build exact SSR match ids for /login?refresh=1.0 and inject bootstrap $_TSR
    const ssrLoc = router.buildLocation({
      href: '/login?refresh=1.0',
    } as never);
    const ssrMatches = router.matchRoutes(ssrLoc);
    const leafMatch = ssrMatches[ssrMatches.length - 1]!;
    (window as unknown as { $_TSR: unknown }).$_TSR = {
      buffer: [],
      initialized: false,
      router: {
        manifest: { routes: {} },
        matches: [
          {
            i: ssrMatches[0]!.id.replaceAll('/', '#'),
            u: Date.now(),
            s: 'success',
            ssr: true,
          },
          {
            i: leafMatch.id.replaceAll('/', '#'),
            u: Date.now(),
            s: 'success',
            ssr: true,
            l: pageData('ssr:/login?refresh=1.0'),
          },
        ],
      },
    };

    await hydrate(router);
    render(<RouterProvider router={router} />);
    expect(await screen.findByText('ssr:/login?refresh=1.0')).toBeTruthy();
    expect(receivedHrefs).toEqual([]);

    // Prefetch colliding /login?refresh=1 -> must invoke client loader, NOT reuse SSR cache
    await act(async () => {
      await router.preloadRoute({ href: '/login?refresh=1' } as never);
    });
    expect(receivedHrefs).toEqual(['/login?refresh=1']);

    await act(async () => {
      await router.navigate({ href: '/login?refresh=1' });
    });
    expect(await screen.findByText('client:/login?refresh=1')).toBeTruthy();
  });

  it('preserves raw bytes on same-URL re-navigation and drops stale raw on navigate({ search }) edits', async () => {
    window.history.replaceState(null, '', '/login?refresh=1.0');
    const receivedHrefs: string[] = [];
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/login?refresh=1.0')).toBeTruthy();

    // Same-URL re-navigation must keep ?refresh=1.0 (never rewrite to ?refresh=1)
    await act(async () => {
      await router.navigate({ href: '/login?refresh=1.0' });
    });
    expect(window.location.search).toBe('?refresh=1.0');
    expect(screen.getByTestId('loaded-href').textContent).toBe(
      '/login?refresh=1.0'
    );

    // Search updater edits parsed search -> stringifyBridgeSearch emits edited search, not stale raw
    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: ((prev: Record<string, unknown>) => ({
          ...prev,
          tab: '2',
        })) as never,
      });
    });
    expect(await screen.findByText(/tab=/u)).toBeTruthy();
    expect(window.location.search).toContain('tab=');

    // Structured navigate({ search: { refresh: 1 } }) sends /login?refresh=1
    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: { refresh: 1 } as never,
      });
    });
    expect(await screen.findByText('/login?refresh=1')).toBeTruthy();
    expect(window.location.search).toBe('?refresh=1');
  });

  it('preserves colliding raw queries across history back/forward and trailing-slash links', async () => {
    const first = '/login?refresh=1';
    const second = '/login?refresh=1.0';
    const third = '/shop?a=1&b=2&a=3&space=a%20b';
    window.history.replaceState(null, '', first);
    const receivedHrefs: string[] = [];

    function NavControls() {
      const bridgeRouter = useBridgeRouter();
      return (
        <div>
          <Link href="/shop/?a=1.0">Trailing slash link</Link>
          <Link href={third}>Interleaved link</Link>
          <button
            type="button"
            onClick={() => bridgeRouter.prefetch('/login?refresh=1.0')}
          >
            Prefetch 1.0
          </button>
          <button type="button" onClick={() => bridgeRouter.push(second)}>
            Push 1.0
          </button>
          <Outlet />
        </div>
      );
    }

    const router = makeRouter(
      async (href) => {
        receivedHrefs.push(href);
        return pageData(href);
      },
      {
        defaultPreload: 'intent',
        defaultPreloadStaleTime: 30_000,
        rootComponent: NavControls,
      }
    );

    render(<RouterProvider router={router} />);
    expect(await screen.findByText(first)).toBeTruthy();

    // Public useRouter().prefetch() for colliding ?refresh=1.0
    fireEvent.click(screen.getByText('Prefetch 1.0'));
    await waitFor(() => expect(receivedHrefs).toContain(second));

    // Push ?refresh=1.0, then click interleaved <Link>
    fireEvent.click(screen.getByText('Push 1.0'));
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe(second)
    );
    expect(window.location.search).toBe('?refresh=1.0');

    fireEvent.click(screen.getByText('Interleaved link'));
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe(third)
    );
    expect(window.location.search).toBe('?a=1&b=2&a=3&space=a%20b');

    // History back -> ?refresh=1.0 -> back -> ?refresh=1 -> forward -> ?refresh=1.0 -> forward -> third
    await act(async () => {
      router.history.back();
    });
    expect(await screen.findByText(second)).toBeTruthy();
    expect(window.location.search).toBe('?refresh=1.0');

    await act(async () => {
      router.history.back();
    });
    expect(await screen.findByText(first)).toBeTruthy();
    expect(window.location.search).toBe('?refresh=1');

    await act(async () => {
      router.history.forward();
    });
    expect(await screen.findByText(second)).toBeTruthy();
    expect(window.location.search).toBe('?refresh=1.0');

    await act(async () => {
      router.history.forward();
    });
    expect(await screen.findByText(third)).toBeTruthy();
    expect(window.location.search).toBe('?a=1&b=2&a=3&space=a%20b');

    // Trailing-slash <Link href="/shop/?a=1.0"> preload + click preserves ?a=1.0
    fireEvent.touchStart(screen.getByText('Trailing slash link'));
    await waitFor(() => expect(receivedHrefs).toContain('/shop?a=1.0'));
    fireEvent.click(screen.getByText('Trailing slash link'));
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe('/shop?a=1.0')
    );
    expect(window.location.search).toBe('?a=1.0');
  });
});
