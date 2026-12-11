// @vitest-environment node
import { createMemoryHistory } from '@tanstack/react-router';
import {
  createRequestHandler,
  getNormalizedURL,
  getSsrStatus,
} from '@tanstack/react-router/ssr/server';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { createBasePath } from '@tuturuuu/start-bridge/base-path';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import createIntlMiddleware from 'next-intl/middleware';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withTasksDocumentUrl } from './document-start.server';

const { loadTasksPage, TasksPageLoading, workspaceModel } = vi.hoisted(() => ({
  TasksPageLoading: () => null,
  loadTasksPage: vi.fn(
    async (_input: { data: { path: string; preload?: boolean } }) => ({
      locale: 'vi',
      params: {},
    })
  ),
  workspaceModel: vi.fn(async (_wsId: string) => ({
    kind: 'workspace',
    slug: 'personal',
    workspace: { id: 'fixture-workspace' },
  })),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/internal-api', () => ({
  withForwardedInternalApiAuth: () => ({}),
}));
vi.mock('../lib/tasks/task-board-entrypoint', () => ({
  resolveTaskBoardEntrypoint: async () => 'fixture-board',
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
  TasksPageLoading,
  useRetainedShellPending: () => {},
}));
vi.mock('./router-shell', () => ({
  Document: () => null,
  TasksError: () => null,
  TasksNotFound: () => null,
}));
vi.mock('./board-snapshot.server', () => ({}));
vi.mock('./public-page-model.server', () => ({}));
vi.mock('./root-page-model.server', () => ({}));
vi.mock('./workspace-model.server', () => ({ workspaceModel }));
vi.mock('./workspace-page-model.server', () => ({}));

import { getRouter } from '../router';
import { loadPageModel } from './page-model.server';

afterEach(() => {
  loadTasksPage.mockReset();
  workspaceModel.mockClear();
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

  const load = withTasksDocumentUrl(async () => {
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
  await withBridgeRequest({ request, appBase: '/tasks' }, () => load(request));
});

describe('workspace entry redirects through the locale middleware and router', () => {
  const query = '?ref=a%2fb&ref=a+b&ref=a%20b';
  const destination = '/tasks/personal/boards/fixture-board';

  function documentHandler() {
    loadTasksPage.mockImplementation(({ data }) =>
      loadPageModel(data.path, data.preload)
    );
    const localeMiddleware = createIntlMiddleware({
      locales: ['en', 'vi'],
      defaultLocale: 'en',
      localeDetection: false,
      localePrefix: 'as-needed',
    });
    return createBridgeHandler({
      basePath: createBasePath({ app: 'tasks', basePath: '/tasks' }),
      assets: () => undefined,
      centralApiOrigin: () => 'https://tuturuuu.com',
      proxy: async (request) => localeMiddleware(request),
      start: {
        fetch: withTasksDocumentUrl((request) => {
          expect(
            new URL(maybeBridgeRequest()?.request.url ?? '').pathname
          ).toMatch(/^\/tasks\/(?:en|vi)\//u);
          return createRequestHandler({ createRouter: getRouter, request })(
            ({ router }) => new Response(null, { status: getSsrStatus(router) })
          );
        }),
      },
    });
  }

  function navigate(
    handle: ReturnType<typeof documentHandler>,
    path: string,
    search = query
  ) {
    return handle(
      new Request(`https://tuturuuu.com/tasks/${path}${search}`),
      {},
      { waitUntil: () => undefined }
    );
  }

  it.each([
    ['personal/boards', 'personal'],
    ['personal/boards/', 'personal'],
    ['%70ersonal/boards', 'personal'],
    ['%2570ersonal/boards', '%70ersonal'],
    ['PersonAL/boards', 'PersonAL'],
    ['personal/unused/%2e%2e/boards', 'personal'],
  ])('preserves the raw query on %s', async (path, wsId) => {
    const response = await navigate(documentHandler(), path);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(destination + query);
    expect(workspaceModel).toHaveBeenCalledExactlyOnceWith(wsId);
  });

  it('keeps static route segments case-sensitive', async () => {
    const response = await navigate(documentHandler(), 'personal/BOARDS');

    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(workspaceModel).not.toHaveBeenCalled();
  });

  it('keeps each navigation’s query spelling across repeated requests', async () => {
    const handle = documentHandler();
    const otherQuery = '?ref=a%2Fb&ref=a%20b&ref=a+b';
    const [first, second] = await Promise.all([
      navigate(handle, 'personal/boards/', query),
      navigate(handle, 'personal/boards/', otherQuery),
    ]);

    expect(first.status).toBe(307);
    expect(second.status).toBe(307);
    expect(first.headers.get('location')).toBe(destination + query);
    expect(second.headers.get('location')).toBe(destination + otherQuery);
  });
});

it('shows the full-page placeholder at once while the catch-all route loads', () => {
  const options = getRouter().routesById['/$'].options;
  expect(options.pendingComponent).toBe(TasksPageLoading);
  expect(options.pendingMs).toBe(0);
  expect(options.pendingMinMs).toBe(0);
});
