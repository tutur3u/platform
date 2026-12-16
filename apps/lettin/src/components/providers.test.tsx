// @vitest-environment jsdom

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { parseAsString, useQueryState } from 'nuqs';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import viMessages from '../../messages/vi.json';
import { Providers } from './providers';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/satellite/client-providers', () => ({
  ClientProviders: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
function ShellQueryProbe() {
  const [settings] = useQueryState('settings', parseAsString);
  return <output>{settings}</output>;
}
it('provides the TanStack Router Nuqs adapter to shared shell query-state consumers', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const rootRoute = createRootRoute({
    component: () => (
      <Providers>
        <Outlet />
      </Providers>
    ),
  });
  const wikiRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workspace/wiki',
    component: ShellQueryProbe,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([wikiRoute]),
    history: createMemoryHistory({
      initialEntries: ['/workspace/wiki?settings=profile'],
    }),
  });
  await router.load();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<RouterProvider router={router} />);
    });
    expect(container.querySelector('output')?.textContent).toBe('profile');
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

it('ships both shared shell message namespaces in English and Vietnamese', () => {
  for (const messages of [en, viMessages]) {
    expect(messages.notifications['no-notifications']).toBeTruthy();
    expect(messages.notifications.notifications).toBeTruthy();
    expect(messages['nav-upgrade-dialog'].rollout_notice).toBeTruthy();
    expect(messages['nav-upgrade-dialog'].contact_support).toBeTruthy();
  }
});
