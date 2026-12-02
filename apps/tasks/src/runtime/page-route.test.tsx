import { createMemoryHistory } from '@tanstack/react-router';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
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

afterEach(() => vi.unstubAllGlobals());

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
