// @vitest-environment jsdom
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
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
  RAW_SEARCH_STATE_KEY,
  rawSearchNavigationState,
  rawSearchPreloadState,
} from './page-params';
import {
  createBridgePageRoute,
  matchesPersistedSearch,
  rawLoaderHref,
} from './page-route';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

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

describe('matchesPersistedSearch and rawLoaderHref state-equality guards', () => {
  it('rejects normalization collisions, multiplicity mismatches, bare-question-mark mismatches, and stale state', () => {
    // Normalization collisions (e.g. login ?refresh=1 vs ?refresh=1.0)
    expect(matchesPersistedSearch('?refresh=1.0', '?refresh=1')).toBe(false);
    expect(matchesPersistedSearch('?refresh=1e0', '?refresh=1')).toBe(false);
    expect(matchesPersistedSearch('?refresh=%201%20', '?refresh=1')).toBe(
      false
    );
    // Multiplicity mismatch: repeated key vs JSON-array single param
    expect(matchesPersistedSearch('?a=1&a=3', '?a=%5B1%2C3%5D')).toBe(false);
    // Bare ? vs empty search
    expect(matchesPersistedSearch('?', '')).toBe(false);
    // Stale different query
    expect(matchesPersistedSearch('?a=1', '?a=2')).toBe(false);

    // Exact decoded matches (encoding differences with identical decoded values)
    expect(matchesPersistedSearch('?refresh=1', '?refresh=1')).toBe(true);
    expect(matchesPersistedSearch('?space=a%20b', '?space=a+b')).toBe(true);
    expect(matchesPersistedSearch('', '')).toBe(true);
  });

  it('prefers actual browser bytes on committed loads and rejects colliding persisted state', () => {
    window.history.replaceState(null, '', '/login?refresh=1');
    expect(
      rawLoaderHref(
        {
          href: '/login?refresh=1',
          pathname: '/login',
          searchStr: '?refresh=1',
          state: { [RAW_SEARCH_STATE_KEY]: '?refresh=1.0' },
        },
        'enter'
      )
    ).toBe('/login?refresh=1');

    // Actual browser bytes ?refresh=1.0 win over persisted ?refresh=1
    window.history.replaceState(null, '', '/login?refresh=1.0');
    expect(
      rawLoaderHref(
        {
          href: '/login?refresh=1',
          pathname: '/login',
          searchStr: '?refresh=1',
          state: { [RAW_SEARCH_STATE_KEY]: '?refresh=1' },
        },
        'enter'
      )
    ).toBe('/login?refresh=1.0');

    // Multiplicity collision in persisted state is rejected
    window.history.replaceState(null, '', '/shop?a=%5B1%2C3%5D');
    expect(
      rawLoaderHref(
        {
          href: '/shop?a=%5B1%2C3%5D',
          pathname: '/shop',
          searchStr: '?a=%5B1%2C3%5D',
          state: { [RAW_SEARCH_STATE_KEY]: '?a=1&a=3' },
        },
        'enter'
      )
    ).toBe('/shop?a=%5B1%2C3%5D');

    // Stale persisted state on a different query is rejected
    window.history.replaceState(null, '', '/shop?a=2');
    expect(
      rawLoaderHref(
        {
          href: '/shop?a=2',
          pathname: '/shop',
          searchStr: '?a=2',
          state: { [RAW_SEARCH_STATE_KEY]: '?a=1' },
        },
        'enter'
      )
    ).toBe('/shop?a=2');

    // Exact decoded percent-encoding in persisted state is still accepted
    window.history.replaceState(null, '', '/shop?space=a+b');
    expect(
      rawLoaderHref(
        {
          href: '/shop?space=a+b',
          pathname: '/shop',
          searchStr: '?space=a+b',
          state: { [RAW_SEARCH_STATE_KEY]: '?space=a%20b' },
        },
        'enter'
      )
    ).toBe('/shop?space=a%20b');
  });
});

describe('createBridgePageRoute location-bound raw query through real TanStack Router', () => {
  it.each(['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '?'])(
    'forwards raw browser query %j on initial load even after TanStack re-serializes location.href',
    async (rawQuery) => {
      window.history.replaceState(null, '', `/shop${rawQuery}`);
      const receivedHrefs: string[] = [];
      const router = makeRouter(async (href) => {
        receivedHrefs.push(href);
        return pageData(href);
      });

      render(<RouterProvider router={router} />);
      expect(await screen.findByText(`/shop${rawQuery}`)).toBeTruthy();

      expect(router.state.location.href).not.toBe(`/shop${rawQuery}`);
      expect(receivedHrefs).toEqual([`/shop${rawQuery}`]);
    }
  );

  it('handles same-path navigation to different queries, interleaved params, and dropped queries', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    await act(async () => {
      await router.navigate({ href: '/shop?a=2' });
    });
    expect(await screen.findByText('/shop?a=2')).toBeTruthy();

    const interleaved = '/shop?a=1&b=2&a=3&space=a%20b';
    await act(async () => {
      await router.navigate({
        href: interleaved,
        state: rawSearchNavigationState(interleaved) as never,
      });
    });
    expect(await screen.findByText(interleaved)).toBeTruthy();

    await act(async () => {
      await router.navigate({
        href: '/shop',
        state: rawSearchNavigationState('/shop') as never,
      });
    });
    expect(await screen.findByText('/shop')).toBeTruthy();

    expect(receivedHrefs).toEqual([
      '/shop?a=1',
      '/shop?a=2',
      interleaved,
      '/shop',
    ]);
  });

  it('does not reuse cached same-path match when preloading different or colliding raw queries', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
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

    // Preload different query on same path: loaderDeps separates cache keys
    await act(async () => {
      await router.preloadRoute({
        href: '/shop?a=2',
        state: rawSearchPreloadState('/shop?a=2'),
      } as never);
    });
    expect(receivedHrefs).toEqual(['/shop?a=1', '/shop?a=2']);

    // Navigating to /shop?a=2 renders the preloaded result for ?a=2
    await act(async () => {
      await router.navigate({
        href: '/shop?a=2',
        state: rawSearchNavigationState('/shop?a=2') as never,
      });
    });
    expect(await screen.findByText('/shop?a=2')).toBeTruthy();

    // Preload dropped query and bare ? (both normalize to empty search {})
    await act(async () => {
      await router.preloadRoute({ href: '/shop' } as never);
    });
    expect(receivedHrefs).toContain('/shop');
    await act(async () => {
      await router.preloadRoute({
        href: '/shop?',
        state: rawSearchPreloadState('/shop?'),
      } as never);
    });
    expect(receivedHrefs[receivedHrefs.length - 1]).toBe('/shop?');

    await act(async () => {
      await router.navigate({
        href: '/shop?',
        state: rawSearchNavigationState('/shop?') as never,
      });
    });
    expect(await screen.findByText('/shop?')).toBeTruthy();
  });

  it('reloads on same-normalized-search preload (?refresh=1 -> ?refresh=1.0) and rejects inherited state:true', async () => {
    window.history.replaceState(
      { [RAW_SEARCH_STATE_KEY]: '?refresh=1.0' },
      '',
      '/login?refresh=1'
    );
    const receivedHrefs: string[] = [];
    const router = makeRouter(
      async (href) => {
        receivedHrefs.push(href);
        return pageData(href);
      },
      { defaultStaleTime: 30_000, defaultPreloadStaleTime: 30_000 }
    );

    render(<RouterProvider router={router} />);
    // Stale persisted ?refresh=1.0 MUST be rejected on committed /login?refresh=1
    expect(await screen.findByText('/login?refresh=1')).toBeTruthy();
    expect(receivedHrefs).toEqual(['/login?refresh=1']);

    // Trusted preload for /login?refresh=1.0 shares normalized { refresh: 1 },
    // yet shouldReload detects raw href mismatch and invokes the loader.
    await act(async () => {
      await router.preloadRoute({
        href: '/login?refresh=1.0',
        state: rawSearchPreloadState('/login?refresh=1.0'),
      } as never);
    });
    expect(receivedHrefs).toEqual(['/login?refresh=1', '/login?refresh=1.0']);

    // Navigating via trusted bridge intent commits and renders /login?refresh=1.0
    await act(async () => {
      await router.navigate({
        href: '/login?refresh=1.0',
        state: rawSearchNavigationState('/login?refresh=1.0') as never,
      });
    });
    expect(await screen.findByText('/login?refresh=1.0')).toBeTruthy();

    // Revalidating committed /login?refresh=1.0 keeps browser bytes (SSR parity)
    expect(window.location.search).toBe('?refresh=1.0');
    await act(async () => {
      await router.invalidate();
    });
    expect(receivedHrefs[receivedHrefs.length - 1]).toBe('/login?refresh=1.0');

    // Non-bridge navigation inheriting previous state (including consumed intent
    // + ?refresh=1.0) onto /login?refresh=1 MUST NOT reuse ?refresh=1.0
    await act(async () => {
      await router.navigate({
        to: '/$',
        params: { _splat: 'login' },
        search: { refresh: 1 } as never,
        state: ((prev: Record<string, unknown>) => ({
          ...prev,
          source: 'non-bridge-recheck',
        })) as never,
      });
    });
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe(
        '/login?refresh=1'
      )
    );
    expect(receivedHrefs[receivedHrefs.length - 1]).toBe('/login?refresh=1');
  });

  it('exercises public bridge Link and useRouter().prefetch adapters directly', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];

    function NavControls() {
      const bridgeRouter = useBridgeRouter();
      return (
        <div>
          <Link href="/shop?a=2">Link a2</Link>
          <Link href="/shop?a=1&b=2&a=3&space=a%20b">Link interleaved</Link>
          <Link href="/login?refresh=1.0">Link refresh10</Link>
          <button
            type="button"
            onClick={() => bridgeRouter.prefetch('/shop?a=3')}
          >
            Prefetch a3
          </button>
          <button
            type="button"
            onClick={() => bridgeRouter.prefetch('/shop?a=1.0')}
          >
            Prefetch a10
          </button>
          <button type="button" onClick={() => bridgeRouter.push('/shop?a=3')}>
            Push a3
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
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    // 1. Public <Link> touchStart preload for /shop?a=2
    fireEvent.touchStart(screen.getByText('Link a2'));
    await waitFor(() => expect(receivedHrefs).toContain('/shop?a=2'));

    // 2. Public <Link> touchStart preload for interleaved duplicate params
    fireEvent.touchStart(screen.getByText('Link interleaved'));
    await waitFor(() =>
      expect(receivedHrefs).toContain('/shop?a=1&b=2&a=3&space=a%20b')
    );

    // 3. Public useRouter().prefetch() for same-normalized-search collision (?a=1 -> ?a=1.0)
    fireEvent.click(screen.getByText('Prefetch a10'));
    await waitFor(() => expect(receivedHrefs).toContain('/shop?a=1.0'));

    // 4. Public useRouter().prefetch() + push() for /shop?a=3
    fireEvent.click(screen.getByText('Prefetch a3'));
    await waitFor(() => expect(receivedHrefs).toContain('/shop?a=3'));
    fireEvent.click(screen.getByText('Push a3'));
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe('/shop?a=3')
    );

    // 5. Clicking public <Link> for interleaved query renders exact raw query
    fireEvent.click(screen.getByText('Link interleaved'));
    await waitFor(() =>
      expect(screen.getByTestId('loaded-href').textContent).toBe(
        '/shop?a=1&b=2&a=3&space=a%20b'
      )
    );
  });

  it('never leaks a cancelled navigation query into a subsequent navigation on the same path', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];
    let releaseCancelled!: () => void;
    let markA2Started!: () => void;
    const a2Started = new Promise<void>((resolve) => {
      markA2Started = resolve;
    });
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      if (href === '/shop?a=2') {
        markA2Started();
        await new Promise<void>((resolve) => {
          releaseCancelled = resolve;
        });
      }
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    await act(async () => {
      const pending = router.navigate({
        href: '/shop?a=2',
        state: rawSearchNavigationState('/shop?a=2') as never,
      });
      await a2Started;
      await router.navigate({
        href: '/shop?a=3',
        state: rawSearchNavigationState('/shop?a=3') as never,
      });
      releaseCancelled?.();
      await pending.catch(() => {});
    });

    expect(await screen.findByText('/shop?a=3')).toBeTruthy();
    expect(receivedHrefs).toEqual(['/shop?a=1', '/shop?a=2', '/shop?a=3']);
  });

  it('preserves raw interleaved queries across browser history back and forward', async () => {
    const first = '/shop?a=1&b=2&a=3&space=a%20b';
    const second = '/shop?x=9&x=10&label=c%20d';
    window.history.replaceState(null, '', first);
    const receivedHrefs: string[] = [];
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText(first)).toBeTruthy();

    await act(async () => {
      await router.navigate({
        href: second,
        state: rawSearchNavigationState(second) as never,
      });
    });
    expect(await screen.findByText(second)).toBeTruthy();

    await act(async () => {
      router.history.back();
    });
    expect(await screen.findByText(first)).toBeTruthy();

    await act(async () => {
      router.history.forward();
    });
    expect(await screen.findByText(second)).toBeTruthy();

    expect(receivedHrefs).toEqual([first, second, first, second]);
  });
});
