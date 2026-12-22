// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider, routeLocale } from '../i18n';
import { type NavScope, Shell } from './shell';

vi.mock('@tuturuuu/ui/custom/structure', () => ({
  Structure: ({
    children,
    sidebarContent,
  }: {
    children: ReactNode;
    sidebarContent: ReactNode;
  }) => (
    <>
      {sidebarContent}
      {children}
    </>
  ),
}));

async function open(path: string, scope?: NavScope) {
  const root = createRootRoute();
  const locale = createRoute({
    getParentRoute: () => root,
    path: '{-$locale}',
  });
  const page = (child: string) =>
    createRoute({
      getParentRoute: () => locale,
      path: child,
      component: function Page() {
        const params = locale.useParams() as { locale?: string };
        return (
          <I18nProvider locale={routeLocale(params.locale)}>
            <Shell scope={scope} footer={null}>
              <input aria-label="Note" />
            </Shell>
          </I18nProvider>
        );
      },
    });
  const router = createRouter({
    routeTree: root.addChildren([
      locale.addChildren(
        ['/', 'projects', 'ship', 'fleet-access'].map((child) => page(child))
      ),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByLabelText('Note');
  return () => {
    const { hash, pathname } = router.state.location;
    return { hash, pathname };
  };
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['/', '/'],
  ['/projects', '/'],
  ['/ship', '/'],
  ['/vi/ship', '/vi'],
])('takes an owner from %s to Settings', async (path, home) => {
  const location = await open(path);

  // The shared hook cancels the browser's own handling once it takes the key.
  expect(fireEvent.keyDown(window, { key: ',', metaKey: true })).toBe(false);

  await waitFor(() =>
    expect(location()).toEqual({ hash: 'settings', pathname: home })
  );
});

it('does nothing for a fleet grantee, who has no Settings', async () => {
  const location = await open('/fleet-access', 'fleet');

  expect(fireEvent.keyDown(window, { key: ',', ctrlKey: true })).toBe(true);
  expect(location()).toEqual({ hash: '', pathname: '/fleet-access' });
});

it('leaves the key alone while typing', async () => {
  const location = await open('/ship');

  expect(
    fireEvent.keyDown(screen.getByLabelText('Note'), {
      key: ',',
      ctrlKey: true,
    })
  ).toBe(true);
  expect(location()).toEqual({ hash: '', pathname: '/ship' });
});
