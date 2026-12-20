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
import { rememberPendingNavigationHref } from './page-params';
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

describe('createBridgePageRoute raw query capture through real TanStack Router', () => {
  it.each(['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '?'])(
    'forwards raw browser query %j even after TanStack parses and re-serializes location.href',
    async (rawQuery) => {
      window.history.replaceState(null, '', `/shop${rawQuery}`);
      const receivedHrefs: string[] = [];
      const root = createRootRoute({ component: Outlet });
      const page = createRoute({
        getParentRoute: () => root,
        path: '$',
        ...createBridgePageRoute({
          load: async (href) => {
            receivedHrefs.push(href);
            return {
              pattern: '/[page]',
              head: { meta: [], links: [] },
              html: {},
              body: {},
              content: renderable(<p>Loaded</p>),
            };
          },
        }),
      });
      const router = createRouter({
        routeTree: root.addChildren([page]),
        history: createBrowserHistory(),
      });

      render(<RouterProvider router={router} />);
      expect(await screen.findByText('Loaded')).toBeTruthy();

      // Confirm TanStack's own parsed location.href actually dropped/normalized the query.
      expect(router.state.location.href).not.toBe(`/shop${rawQuery}`);
      // Confirm the bridge loader still passed the exact raw browser query to options.load.
      expect(receivedHrefs).toEqual([`/shop${rawQuery}`]);
    }
  );

  it('forwards raw query on client navigation before window.location updates', async () => {
    window.history.replaceState(null, '', '/orders');
    const receivedHrefs: string[] = [];
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({
      getParentRoute: () => root,
      path: '$',
      ...createBridgePageRoute({
        load: async (href) => {
          receivedHrefs.push(href);
          return {
            pattern: '/[page]',
            head: { meta: [], links: [] },
            html: {},
            body: {},
            content: renderable(<p>{href}</p>),
          };
        },
      }),
    });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createBrowserHistory(),
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('/orders')).toBeTruthy();

    const targetHref = '/shop?a=1&b=2&a=3&space=a%20b';
    await act(async () => {
      rememberPendingNavigationHref(targetHref);
      await router.navigate({ href: targetHref });
    });

    expect(receivedHrefs).toEqual(['/orders', targetHref]);
  });
});
