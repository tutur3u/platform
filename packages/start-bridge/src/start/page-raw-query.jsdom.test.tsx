// @vitest-environment jsdom
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { rawSearchFromHref, rawSearchState } from './page-params';
import { createBridgePageRoute } from './page-route';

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
  }>
) {
  const root = createRootRoute({ component: Outlet });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...createBridgePageRoute({ load }),
  });
  return createRouter({
    routeTree: root.addChildren([page]),
    history: createBrowserHistory(),
  });
}

function pageData(label: string) {
  return {
    pattern: '/[page]',
    head: { meta: [], links: [] },
    html: {},
    body: {},
    content: renderable(<p>{label}</p>),
  };
}

describe('createBridgePageRoute location-bound raw query through real TanStack Router', () => {
  it.each(['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '?'])(
    'forwards raw browser query %j on initial load even after TanStack re-serializes location.href',
    async (rawQuery) => {
      window.history.replaceState(null, '', `/shop${rawQuery}`);
      const receivedHrefs: string[] = [];
      const router = makeRouter(async (href) => {
        receivedHrefs.push(href);
        return pageData('Loaded');
      });

      render(<RouterProvider router={router} />);
      expect(await screen.findByText('Loaded')).toBeTruthy();

      expect(router.state.location.href).not.toBe(`/shop${rawQuery}`);
      expect(receivedHrefs).toEqual([`/shop${rawQuery}`]);
    }
  );

  it('handles same-path navigation to a different query and dropping the query without leaking window.location', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    // Same-path navigation without state (different query)
    await act(async () => {
      await router.navigate({ href: '/shop?a=2' });
    });
    expect(await screen.findByText('/shop?a=2')).toBeTruthy();

    // Same-path navigation with raw interleaved query bound in location.state
    const interleaved = '/shop?a=1&b=2&a=3&space=a%20b';
    await act(async () => {
      await router.navigate({
        href: interleaved,
        state: rawSearchState(interleaved) as never,
      });
    });
    expect(await screen.findByText(interleaved)).toBeTruthy();

    // Same-path navigation dropping the query completely
    await act(async () => {
      await router.navigate({
        href: '/shop',
        state: rawSearchState('/shop') as never,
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

  it('preloads same-path targets with their own query (including interleaved and dropped query) instead of window.location', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    const targets = [
      '/shop?a=2',
      '/shop?a=1&b=2&a=3&space=a%20b',
      '/shop',
    ] as const;
    for (const target of targets) {
      const opts = rawSearchFromHref(target)
        ? { href: target, state: rawSearchState(target) }
        : { href: target };
      await act(async () => {
        await router.preloadRoute(opts as never);
      });
    }

    expect(receivedHrefs).toEqual([
      '/shop?a=1',
      '/shop?a=2',
      '/shop?a=1&b=2&a=3&space=a%20b',
      '/shop',
    ]);
  });

  it('never leaks a cancelled navigation query into a subsequent navigation on the same path', async () => {
    window.history.replaceState(null, '', '/shop?a=1');
    const receivedHrefs: string[] = [];
    let releaseCancelled!: () => void;
    const router = makeRouter(async (href) => {
      receivedHrefs.push(href);
      if (href === '/shop?a=2') {
        await new Promise<void>((resolve) => {
          releaseCancelled = resolve;
        });
      }
      return pageData(href);
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/shop?a=1')).toBeTruthy();

    // Start navigation to /shop?a=2, then supersede/cancel it with /shop?a=3.
    await act(async () => {
      const pending = router.navigate({
        href: '/shop?a=2',
        state: rawSearchState('/shop?a=2') as never,
      });
      await router.navigate({
        href: '/shop?a=3',
        state: rawSearchState('/shop?a=3') as never,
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
        state: rawSearchState(second) as never,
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
