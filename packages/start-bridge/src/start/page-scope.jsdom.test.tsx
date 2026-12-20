// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, render, screen } from '@testing-library/react';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { useRouter as useNavigation } from '../next/navigation';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgePageRoute, invalidateBridgePages } from './page-route';
import { installServerActionCallback } from './server-actions';

let callAction: (id: string, args: unknown[]) => Promise<unknown>;
vi.mock('@vitejs/plugin-rsc/browser', () => ({
  encodeReply: JSON.stringify,
  setServerCallback: (fn: typeof callAction) => {
    callAction = fn;
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function mount(path = '/alpha/timer', workspace = 'alpha') {
  let refresh!: () => void;
  const frames: string[] = [];
  const state = {
    session: 'one',
    workspace,
    value: 'draft',
    wait: Promise.resolve(),
  };
  function Shell({ label, value }: { label: string; value: string }) {
    // A provider may retain the first identity in local state.
    refresh = useNavigation().refresh;
    const [owner] = useState(label);
    frames.push(owner + '/' + value);
    return (
      <main>
        {owner}/{value}
      </main>
    );
  }
  const root = createRootRoute({ component: Outlet });
  const load = vi.fn(async (_href: string) => {
    const { session, workspace, value, wait } = state;
    await wait;
    return {
      pattern: '/[wsId]/timer',
      scope: { session, workspace },
      head: { meta: [{ title: value }], links: [] },
      html: {},
      body: {},
      content: <Shell label={session + '/' + workspace} value={value} />,
    };
  });
  const options = createBridgePageRoute({ load });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...options,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      page,
      createRoute({
        getParentRoute: () => root,
        path: '/',
        ...createBridgePageRoute({ load }),
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText('one/' + workspace + '/draft');
  frames.length = 0;
  return { router, frames, state, load, options, refresh };
}

describe('private page lifetime', () => {
  it('purges on sign-out before any further render, including a late preload', async () => {
    const { router, frames, state, options } = await mount();

    const slow = barrier();
    state.wait = slow.wait;
    const pending = options.loader.handler({
      location: { href: '/alpha/timer', pathname: '/alpha/timer' },
      cause: 'preload',
    });
    await act(async () => announceSessionEnding());
    expect(screen.queryByRole('main')).toBeNull();

    expect(router.state.matches.at(-1)?.loaderData).toMatchObject({
      content: null,
    });
    slow.release();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    state.session = 'guest';
    state.value = 'public';
    await act(() => router.invalidate());
    await screen.findByText('guest/alpha/public');
    expect(frames).toEqual(['guest/alpha/public']);
  });

  it.each([
    ['session', 'two', 'two/alpha'],
    ['workspace', 'beta', 'one/beta'],
  ] as const)(
    'isolates a changed %s on the same visible route',
    async (field, replacement, owner) => {
      const { router, frames, state, options } = await mount();
      const key = options.loaderDeps();
      state[field] = replacement;
      state.value = 'updated';
      await act(() => router.invalidate());
      expect(frames).toEqual([owner + '/updated']);
      expect(options.loaderDeps()).not.toEqual(key);
      expect(screen.getByText(owner + '/updated')).toBeTruthy();
    }
  );

  it('drops the old workspace while its replacement is pending and on back', async () => {
    const { router, frames, state } = await mount();
    const slow = barrier();
    state.workspace = 'beta';
    state.wait = slow.wait;
    let navigation!: Promise<void>;
    await act(async () => {
      navigation = router.navigate({ to: '/beta/timer' });
    });
    expect(screen.queryByRole('main')).toBeNull();
    slow.release();
    await act(() => navigation);
    await screen.findByText('one/beta/draft');
    expect(frames).toEqual(['one/beta/draft']);
    frames.length = 0;
    state.workspace = 'alpha';
    state.value = 'fresh';
    await act(async () => router.history.back());
    await screen.findByText('one/alpha/fresh');
    expect(frames).toEqual(['one/alpha/fresh']);
  });

  it('keeps private trees and head data out of speculative matches', async () => {
    const { options, state, frames } = await mount();
    state.workspace = 'beta';
    const result = await options.loader.handler({
      location: { href: '/beta/timer', pathname: '/beta/timer' },
      cause: 'preload',
    });
    expect(result).toEqual({
      generation: expect.any(Number),
      pattern: '',
      head: { meta: [], links: [] },
      html: {},
      body: {},
      content: null,
    });
    expect(frames).toEqual([]);
  });

  it('does not adopt an account preload after the sign-out signal', async () => {
    const { router, frames, state } = await mount();
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    await act(async () => {
      await router.preloadRoute(target);
    });
    await act(async () => announceSessionEnding());
    state.session = 'two';
    await act(() => router.navigate(target));
    await screen.findByText('two/alpha/draft');
    expect(frames).toEqual(['two/alpha/draft']);
  });

  it.each(['mutation', 'permissions', 'refresh'] as const)(
    'invalidates a %s before revalidation settles',
    async (reason) => {
      const { state, frames, load, refresh } = await mount();
      const slow = barrier();
      state.wait = slow.wait;
      state.value = 'fresh';
      await act(async () => {
        if (reason === 'refresh') refresh();
        else if (reason === 'permissions') invalidateBridgePages('permissions');
        else {
          await installServerActionCallback(async () => ({ value: 'saved' }));
          expect(await callAction('timer#save', [])).toBe('saved');
        }
      });
      expect(screen.queryByRole('main')).toBeNull();
      expect(load).toHaveBeenCalledTimes(2);
      slow.release();
      await screen.findByText('one/alpha/fresh');
      expect(frames).toEqual(['one/alpha/fresh']);
    }
  );

  it('clears real preloads on pagehide and refreshes after bfcache restore', async () => {
    const { router, state, options } = await mount();
    const loaded = router.state.matches.at(-1)?.loaderData;
    expect(options.head({ loaderData: loaded })).toEqual({
      meta: [{ title: 'draft' }],
      links: [],
    });
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    await act(async () => {
      await router.preloadRoute(target);
    });
    function hasPreload() {
      const paths: string[] = [];
      router.clearCache({
        filter: (match) => {
          paths.push(match.pathname);
          return false;
        },
      });
      return paths.includes('/alpha/history');
    }
    expect(hasPreload()).toBe(true);
    await act(async () => {
      window.dispatchEvent(
        new PageTransitionEvent('pagehide', { persisted: true })
      );
    });
    expect(hasPreload()).toBe(false);
    expect(options.head({ loaderData: loaded })).toEqual({});
    expect(screen.queryByRole('main')).toBeNull();
    state.value = 'fresh';
    await act(async () => {
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
    });
    expect(screen.queryByText('one/alpha/fresh')).not.toBeNull();
  });

  it('does not fetch outgoing credentials during two overlapping retires', async () => {
    const { router, load, options } = await mount();
    const first = barrier();
    const second = barrier();
    const invalidate = vi
      .spyOn(router, 'invalidate')
      .mockReturnValueOnce(first.wait)
      .mockReturnValueOnce(second.wait);
    await act(async () => {
      announceSessionEnding();
      announceSessionEnding();
      first.release();
    });
    expect(invalidate).toHaveBeenCalledTimes(2);
    const response = await options.loader.handler({
      location: { href: '/alpha/timer', pathname: '/alpha/timer' },
    });
    second.release();
    expect(response.content).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it('replaces a pending index to splat transition on session end', async () => {
    const { router, state, load, frames } = await mount('/');
    const slow = barrier();
    state.wait = slow.wait;
    let navigation!: Promise<void>;
    await act(async () => {
      navigation = router.navigate({ to: '/alpha/timer' });
    });
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => {
      announceSessionEnding();
    });
    expect(screen.queryByRole('main')).toBeNull();
    slow.release();
    await act(() => navigation);
    expect(load).toHaveBeenCalledTimes(2);
    expect(frames).toEqual([]);
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('shares the same generation across index and splat before mounting either view', () => {
    const index = createBridgePageRoute({ load: async () => null });
    const splat = createBridgePageRoute({ load: async () => null });
    const before = index.loaderDeps();
    invalidateBridgePages('permissions');
    expect(splat.loaderDeps()).not.toEqual(before);
    expect(index.loaderDeps()).toEqual(splat.loaderDeps());
  });

  it('rejects a stale first load without a mounted view', async () => {
    const slow = barrier();
    const options = createBridgePageRoute({
      load: async () => {
        await slow.wait;
        return null;
      },
    });
    const result = options.loader.handler({
      location: { href: '/', pathname: '/' },
    });
    announceSessionEnding();
    slow.release();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('never commits an empty result when joining an in-flight preload', async () => {
    const { router, state, load } = await mount();
    const slow = barrier();
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    state.wait = slow.wait;
    let preload!: Promise<unknown>;
    await act(async () => {
      preload = router.preloadRoute(target).catch(() => undefined);
    });
    expect(load).toHaveBeenCalledTimes(2);
    state.value = 'fresh';
    state.wait = Promise.resolve();
    await act(async () => {
      const visiting = router.navigate(target);
      slow.release();
      await Promise.all([preload, visiting]);
    });
    await screen.findByText('one/alpha/fresh');
  });

  it('keeps a confirmed personal alias and canonical workspace mounted while pending', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const { router, state } = await mount('/personal/timer', id);
    const initial = screen.getByRole('main');
    for (const href of [
      '/personal/history',
      '/' + id + '/timer',
      '/personal/timer',
    ]) {
      const slow = barrier();
      state.wait = slow.wait;
      let navigation!: Promise<void>;
      await act(async () => {
        navigation = router.navigate({ href });
      });
      expect(screen.queryByRole('main')).toBe(initial);
      slow.release();
      await act(() => navigation);
      expect(screen.getByRole('main')).toBe(initial);
    }
  });

  it.each([
    ['/missing/timer', '/missing/history'],
    ['/missing/timer', '/alpha/history'],
    ['/alpha/timer?token=first', '/alpha/timer?token=second'],
    ['/vi/alpha/timer', '/en/alpha/timer'],
    ['/alpha/timer', '/personal/timer'],
  ])(
    'purges ambiguous or changed prefixes from %s to %s',
    async (from, href) => {
      const { router, state } = await mount(from);
      const slow = barrier();
      state.wait = slow.wait;
      let navigation!: Promise<void>;
      await act(async () => {
        navigation = router.navigate({ href });
      });
      expect(screen.queryByRole('main')).toBeNull();
      slow.release();
      await act(() => navigation);
    }
  );

  it('preserves the draft when an action receives a marked session refusal', async () => {
    const { load } = await mount();
    const initial = screen.getByRole('main');
    await installServerActionCallback(async () => ({
      error: 'Unauthorized',
      __tuturuuuSessionExpired: true,
    }));
    await act(async () => {
      await callAction('timer#save', []);
    });
    expect(screen.queryByRole('main')).toBe(initial);
    expect(load).toHaveBeenCalledOnce();
  });

  it('disables retention and background refresh even with router defaults', () => {
    const route = createBridgePageRoute({ load: async () => null });
    expect(route).toMatchObject({
      gcTime: 0,
      preloadGcTime: 0,
      preloadStaleTime: 0,
      shouldReload: true,
      loader: { staleReloadMode: 'blocking' },
    });
  });
});
