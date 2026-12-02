import { createMemoryHistory } from '@tanstack/react-router';
import { getNormalizedURL } from '@tanstack/react-router/ssr/server';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { afterEach, expect, it, vi } from 'vitest';

const { loadTasksPage } = vi.hoisted(() => ({
  loadTasksPage: vi.fn(async () => ({ locale: 'vi', params: {} })),
}));

vi.mock('./page-loader', () => ({
  loadTasksLocale: async () => 'vi',
  loadTasksPage,
}));
vi.mock('./app-base', () => ({}));
vi.mock('./app-providers', () => ({ AppProviders: () => null }));
vi.mock('./page-view', () => ({ PageView: () => null }));
vi.mock('./page-transition', () => ({
  PageTransition: () => null,
  TasksPageLoading: () => null,
}));
vi.mock('./router-shell', () => ({
  Document: () => null,
  TasksError: () => null,
  TasksNotFound: () => null,
}));

import { getRouter } from '../router';

afterEach(() => {
  loadTasksPage.mockClear();
  vi.unstubAllGlobals();
});

it('sends the raw Tasks entry URL to the board loader through the router', async () => {
  vi.stubGlobal(APP_BASE_GLOBAL, '/tasks');
  const query = '?ref=a%2fb&ref=a+b&ref=a%20b';
  const router = getRouter();
  router.update({
    history: createMemoryHistory({ initialEntries: [`/tasks/vi${query}`] }),
  });

  await router.load();

  expect(router.state.location.searchStr).toBe(query);
  expect(loadTasksPage).toHaveBeenCalledExactlyOnceWith({
    data: { path: `/vi${query}`, preload: false },
  });
});

it('passes the original document query to the board loader after Start normalizes history', async () => {
  const query = '?ref=a%2fb&ref=a+b&ref=a%20b';
  const request = new Request(`https://tuturuuu.com/tasks/vi${query}`);
  const { url } = getNormalizedURL(request.url);
  expect(url.search).toBe('?ref=a%2Fb&ref=a+b&ref=a+b');

  await withBridgeRequest({ request, appBase: '/tasks' }, async () => {
    const router = getRouter();
    router.update({
      history: createMemoryHistory({
        initialEntries: [url.pathname + url.search],
      }),
    });
    await router.load();

    expect(router.state.location.searchStr).toBe(url.search);
    expect(loadTasksPage).toHaveBeenCalledExactlyOnceWith({
      data: { path: `/vi${query}`, preload: false },
    });
  });
});
