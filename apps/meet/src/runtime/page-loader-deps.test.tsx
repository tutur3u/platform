// @vitest-environment jsdom
import {
  createMemoryHistory,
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
import { parseAsString, useQueryState } from 'nuqs';
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let untrackPageLoads: (() => void) | undefined;

const loadMeetPage = vi.hoisted(() => vi.fn());
vi.mock('./page-loader', () => ({ loadMeetPage }));

import {
  meetLoaderDeps,
  meetPageLoader,
  trackMeetPageLoads,
} from './page-loader-deps';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  let count = 0;
  loadMeetPage.mockImplementation(async () => ({ load: ++count }));
});

afterEach(() => {
  cleanup();
  untrackPageLoads?.();
  untrackPageLoads = undefined;
  vi.restoreAllMocks();
  loadMeetPage.mockReset();
});

/** Mirrors the activities dialog, which clears its tab whenever it closes. */
function CloseActivities() {
  const [, setTab] = useQueryState(
    'activitiesTab',
    parseAsString.withOptions({ history: 'replace', shallow: true })
  );
  return (
    <button type="button" onClick={() => void setTab(null)}>
      close activities
    </button>
  );
}

function mountPageRouter(initial: string, track = true) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    loaderDeps: meetPageLoader.loaderDeps,
    shouldReload: meetPageLoader.shouldReload,
    loader: meetPageLoader.load,
    component: function Page() {
      const data = page.useLoaderData() as { load: number };
      return (
        <NuqsAdapter>
          <p>load {data.load}</p>
          <CloseActivities />
        </NuqsAdapter>
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [initial] }),
    defaultStaleTime: 0,
    defaultPendingMinMs: 0,
  });
  if (track) untrackPageLoads = trackMeetPageLoads(router);
  render(<RouterProvider router={router} />);
  return router;
}

async function go(
  router: ReturnType<typeof mountPageRouter>,
  href: string,
  replace = false
) {
  await act(() => router.navigate({ href, replace }));
}

describe('meetLoaderDeps', () => {
  it('keeps only the params the page model reads', () => {
    expect(
      meetLoaderDeps({
        activitiesTab: 'games',
        page: 2,
        search: 'standup',
        settingsDialog: 'open',
        settingsTab: 'mira',
      })
    ).toEqual({ page: '2', search: 'standup' });
    expect(meetLoaderDeps({ settingsTab: 'mira' })).toEqual({});
  });
});

describe('Meet page loader', () => {
  it('keeps a live room on its loaded model while UI tabs change the URL', async () => {
    const router = mountPageRouter('/r/abc');
    expect(await screen.findByText('load 1')).toBeTruthy();

    await go(router, '/r/abc?activitiesTab=games', true);
    await go(router, '/r/abc?activitiesTab=games&settingsTab=mira', true);
    await go(router, '/r/abc?settingsDialog=open&settingsTab=you', true);
    await go(router, '/r/abc', true);

    expect(screen.getByText('load 1')).toBeTruthy();
    expect(loadMeetPage).toHaveBeenCalledTimes(1);
  });

  it('keeps the loaded model when a query writer lands on the same URL', async () => {
    const router = mountPageRouter('/r/abc');
    expect(await screen.findByText('load 1')).toBeTruthy();

    await go(router, '/r/abc', true);
    await go(router, '/r/abc');

    expect(loadMeetPage).toHaveBeenCalledTimes(1);
  });

  it('keeps a live room when closing activities clears an absent tab', async () => {
    const router = mountPageRouter('/r/abc');
    expect(await screen.findByText('load 1')).toBeTruthy();
    const load = vi.spyOn(router, 'load');

    fireEvent.click(screen.getByRole('button', { name: 'close activities' }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    const [navigation] = load.mock.results;
    expect(navigation?.type).toBe('return');
    await act(async () => {
      await navigation?.value;
    });
    expect(router.state.location.href).toBe('/r/abc');
    expect(loadMeetPage).toHaveBeenCalledTimes(1);
  });

  it('keeps the resolved page when tracking starts after the first load', async () => {
    const router = mountPageRouter('/r/abc', false);
    expect(await screen.findByText('load 1')).toBeTruthy();
    expect(router.state.resolvedLocation?.href).toBe('/r/abc');

    // Hydration supplies the resolved location without another onResolved event.
    untrackPageLoads = trackMeetPageLoads(router);
    await go(router, '/r/abc', true);

    expect(loadMeetPage).toHaveBeenCalledTimes(1);
  });

  it('loads again for model params, other pages and explicit invalidation', async () => {
    const router = mountPageRouter('/ws/meetings');
    expect(await screen.findByText('load 1')).toBeTruthy();

    await go(router, '/ws/meetings?page=2');
    expect(await screen.findByText('load 2')).toBeTruthy();
    expect(loadMeetPage).toHaveBeenLastCalledWith({
      data: { path: '/ws/meetings?page=2' },
    });

    await go(router, '/ws/plans');
    expect(await screen.findByText('load 3')).toBeTruthy();

    await go(router, '/ws/meetings?page=2');
    expect(await screen.findByText('load 4')).toBeTruthy();

    await act(() => router.invalidate());
    expect(await screen.findByText('load 5')).toBeTruthy();
  });

  it('passes UI params through to the model when they arrive with the page', async () => {
    mountPageRouter('/ws/settings?settingsTab=mira');
    expect(await screen.findByText('load 1')).toBeTruthy();
    expect(loadMeetPage).toHaveBeenCalledWith({
      data: { path: '/ws/settings?settingsTab=mira' },
    });
  });
});
