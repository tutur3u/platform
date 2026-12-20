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
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { useRouter as useNavigation } from '../next/navigation';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgePageRoute, invalidateBridgePages } from './page-route';
import { PAGE_MUTATED } from './page-events';
import * as expiry from './session-expired';
import { SESSION_EXPIRED_EVENT } from './session-expired';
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

let visitId = 0;
async function mount(
  path = '/alpha/timer',
  workspace = 'alpha',
  nativeIndex = false,
  onMount?: () => void
) {
  const visit = ++visitId;
  let refresh!: () => void;
  const frames: string[] = [];
  const state = {
    session: 'one',
    capability: 'first',
    workspace,
    value: 'draft',
    wait: Promise.resolve(),
  };
  function Shell({ label, value }: { label: string; value: string }) {
    // A provider may retain the first identity in local state.
    refresh = useNavigation().refresh;
    const [owner] = useState(label);
    useEffect(() => {
      onMount?.();
    }, [onMount]);
    frames.push(owner + '/' + value);
    return (
      <main>
        {owner}/{value}
        <input aria-label="draft" />
      </main>
    );
  }
  const root = createRootRoute({ component: Outlet });
  const load = vi.fn(async (_href: string) => {
    const { session, workspace, value, wait } = state;
    await wait;
    return {
      pattern: '/[wsId]/timer',
      scope: {
        session: visit + '/' + session,
        workspace,
        capability: state.capability,
      },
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
      nativeIndex
        ? createRoute({
            getParentRoute: () => root,
            path: '/',
            component: () => <b>native home</b>,
          })
        : createRoute({
            getParentRoute: () => root,
            path: '/',
            ...createBridgePageRoute({ load }),
          }),
      createRoute({
        getParentRoute: () => root,
        path: 'warm',
        loader: async () => 'public',
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText(
    nativeIndex ? 'native home' : 'one/' + workspace + '/draft'
  );
  frames.length = 0;
  return { router, frames, state, load, options, refresh };
}

describe('private page lifetime', () => {
  it('purges on sign-out before any further render, including a late load', async () => {
    const { router, frames, state, options } = await mount();

    const slow = barrier();
    state.wait = slow.wait;
    const pending = options.loader.handler({
      location: { href: '/alpha/timer', pathname: '/alpha/timer' },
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

  it('isolates a changed capability on the same workspace and route', async () => {
    const { state, router, options } = await mount();
    const input = screen.getByLabelText('draft');
    const key = options.loaderDeps();
    state.capability = 'second';
    await act(() => router.invalidate());
    expect(screen.queryByLabelText('draft')).not.toBe(input);
    expect(options.loaderDeps()).not.toEqual(key);
  });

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
    const { router, load, frames } = await mount();
    await act(async () => {
      await router.preloadRoute({ to: '/beta/timer' });
    });
    expect(load).toHaveBeenCalledOnce();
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
      const mutated = vi.fn();
      if (reason !== 'permissions')
        window.addEventListener(PAGE_MUTATED, mutated, { once: true });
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
      if (reason !== 'permissions') expect(mutated).toHaveBeenCalledOnce();
      if (reason === 'permissions')
        expect(screen.queryByRole('main')).toBeNull();
      else expect(screen.queryByText('one/alpha/draft')).not.toBeNull();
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
    const target = { to: '/warm' } as const;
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
      return paths.includes('/warm');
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

  it('loads only on a real visit after a preload starts', async () => {
    const { router, state, load } = await mount();
    const slow = barrier();
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    state.wait = slow.wait;
    let preload!: Promise<unknown>;
    await act(async () => {
      preload = router.preloadRoute(target).catch(() => undefined);
    });
    expect(load).toHaveBeenCalledOnce();
    state.value = 'fresh';
    state.wait = Promise.resolve();
    await act(async () => {
      const visiting = router.navigate(target);
      slow.release();
      await Promise.all([preload, visiting]);
    });
    await screen.findByText('one/alpha/fresh');
  });

  it('renders when navigation and preload start in the same tick', async () => {
    const { router, state, load } = await mount();
    const slow = barrier();
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    state.wait = slow.wait;
    state.value = 'target';
    await act(async () => {
      const visit = router.navigate(target);
      const preload = router.preloadRoute(target);
      await Promise.resolve();
      slow.release();
      await Promise.all([visit, preload]);
    });
    expect(screen.queryByText('one/alpha/target')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('renders a preloaded destination from a native index before any bridge view mounts', async () => {
    const { router, state, load } = await mount('/', 'alpha', true);
    const slow = barrier();
    const target = { to: '/$', params: { _splat: 'alpha/history' } } as const;
    state.wait = slow.wait;
    let preload!: Promise<unknown>;
    await act(async () => {
      preload = router.preloadRoute(target);
    });
    state.value = 'fresh';
    state.wait = Promise.resolve();
    await act(async () => {
      const visit = router.navigate(target);
      slow.release();
      await Promise.all([visit, preload]);
    });
    expect(screen.queryByText('one/alpha/fresh')).not.toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it.each(['immediate', 'after navigation', 'marked refusal'])(
    'ignores a retired action completion %s',
    async (kind) => {
      const { state, router, load, frames } = await mount();
      const started = barrier();
      const finish = barrier();
      const notice = vi.fn();
      const mutation = vi.fn();
      window.addEventListener(PAGE_MUTATED, mutation);
      window.addEventListener(SESSION_EXPIRED_EVENT, notice);
      try {
        await installServerActionCallback(async () => {
          started.release();
          await finish.wait;
          return kind === 'marked refusal'
            ? { __tuturuuuSessionExpired: true }
            : { value: 'saved' };
        });
        const action = callAction('timer#save', []);
        await started.wait;
        await act(async () => announceSessionEnding());
        expect(notice).toHaveBeenCalledOnce();
        notice.mockClear();
        expect(screen.queryByRole('main')).toBeNull();
        state.value = 'outgoing';
        if (kind !== 'immediate') {
          state.session = 'two';
          state.value = 'new';
          await act(() => router.navigate({ to: '/alpha/history' }));
          expect(screen.queryByText('two/alpha/new')).not.toBeNull();
        }
        const calls = load.mock.calls.length;
        frames.length = 0;
        await act(async () => {
          finish.release();
          await action;
        });
        expect(mutation).not.toHaveBeenCalled();
        expect(load).toHaveBeenCalledTimes(calls);
        expect(notice).not.toHaveBeenCalled();
        expect(frames).toEqual([]);
        if (kind === 'immediate') expect(screen.queryByRole('main')).toBeNull();
      } finally {
        window.removeEventListener(PAGE_MUTATED, mutation);
        window.removeEventListener(SESSION_EXPIRED_EVENT, notice);
      }
    }
  );

  it('blocks background events after session end until a fresh visit', async () => {
    const { state, router, load } = await mount();
    await act(async () => announceSessionEnding());
    await act(async () => {
      invalidateBridgePages();
      invalidateBridgePages('permissions');
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
    });
    expect(load).toHaveBeenCalledOnce();
    expect(screen.queryByRole('main')).toBeNull();
    state.session = 'two';
    await act(() => router.navigate({ to: '/alpha/history' }));
    expect(screen.queryByText('two/alpha/draft')).not.toBeNull();
    state.value = 'new';
    await act(async () => {
      invalidateBridgePages('permissions');
    });
    expect(screen.queryByText('two/alpha/new')).not.toBeNull();
  });

  it('reloads the document for an explicit refresh after retirement', async () => {
    const { load, refresh } = await mount();
    const reload = vi
      .spyOn(expiry, 'reloadForSignIn')
      .mockImplementation(() => {});
    await act(async () => announceSessionEnding());
    await act(async () => {
      refresh();
    });
    expect(reload).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('revalidates a save that settled after a permission refresh', async () => {
    const { state, load } = await mount();
    const started = barrier();
    const finish = barrier();
    await installServerActionCallback(async () => {
      started.release();
      await finish.wait;
      return { value: 'saved' };
    });
    const action = callAction('timer#save', []);
    await started.wait;
    await act(async () => {
      invalidateBridgePages('permissions');
    });
    expect(load).toHaveBeenCalledTimes(2);
    state.value = 'saved';
    await act(async () => {
      finish.release();
      await action;
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.queryByText('one/alpha/saved')).not.toBeNull();
  });

  it('purges at the bare mount even if the workspace has the mount name', async () => {
    vi.stubGlobal('__tuturuuuAppBase', '/track');
    try {
      const { router, state } = await mount('/track/track/timer', 'track');
      const slow = barrier();
      state.wait = slow.wait;
      let visit!: Promise<void>;
      await act(async () => {
        visit = router.navigate({ href: '/track' });
      });
      const shown = screen.queryByRole('main');
      slow.release();
      await act(() => visit);
      expect(shown).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['', '/alpha/history', '/alpha/history'],
    ['/track', '/alpha/history', '/track/alpha/history'],
    ['/track', '/track/alpha/history', '/track/alpha/history'],
  ] as const)(
    'suppresses an outgoing session and reloads the exact document at %j for %j',
    async (base, destination, expected) => {
      vi.stubGlobal('__tuturuuuAppBase', base);
      try {
        const { state, router, frames } = await mount();
        await act(async () => announceSessionEnding());
        state.value = 'outgoing';
        state.capability = 'second';
        const documentLoad = vi.fn();
        const navigate = router.navigate;
        router.navigate = (async (options) => {
          if (!options.reloadDocument) return navigate(options);
          documentLoad(options.href, options.reloadDocument);
        }) as typeof navigate;
        await act(async () => {
          void router.navigate({ to: destination });
          await vi.waitFor(() => expect(documentLoad).toHaveBeenCalledOnce());
        });
        expect(screen.queryByRole('main')).toBeNull();
        expect(frames).toEqual([]);
        expect(documentLoad).toHaveBeenCalledOnce();
        const [href, reloadDocument] = documentLoad.mock.calls[0] ?? [];
        expect(reloadDocument).toBe(true);
        // TanStack strips the origin from same-origin document redirects.
        const origin = window.location.origin;
        expect(href.startsWith('/') || href.startsWith(origin)).toBe(true);
        expect(new URL(href, origin).href).toBe(origin + expected);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it.each(['action', 'refresh'])(
    'preserves typed input across a successful %s',
    async (kind) => {
      const { state, load, refresh } = await mount();
      const input = screen.getByLabelText('draft') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'unsaved note' } });
      state.value = 'saved';
      await installServerActionCallback(async () => ({ value: 'ok' }));
      await act(async () => {
        if (kind === 'action') await callAction('timer#save', []);
        else refresh();
      });
      expect(load).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('one/alpha/saved')).not.toBeNull();
      expect(screen.queryByLabelText('draft')).toBe(input);
      expect(input.value).toBe('unsaved note');
    }
  );

  it('bounds a successful action on mount to one revalidation', async () => {
    let mounts = 0;
    await installServerActionCallback(async () => ({ value: 'ok' }));
    const { load } = await mount('/alpha/timer', 'alpha', false, () => {
      // Cap the failing path so a remount regression cannot exhaust the worker.
      if (++mounts <= 4) void callAction('inbox#markRead', []);
    });
    await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(1));
    await act(async () => {});
    expect(mounts).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('ignores even marked action replies while retired', async () => {
    await mount();
    await act(async () => announceSessionEnding());
    const notice = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, notice);
    try {
      await installServerActionCallback(async () => ({
        __tuturuuuSessionExpired: true,
      }));
      await act(async () => {
        await callAction('timer#save', []);
      });
      expect(notice).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, notice);
    }
  });

  it('forgets a personal alias on a change of account', async () => {
    const { router, state } = await mount('/personal/timer', 'alpha');
    await act(() => router.navigate({ href: '/alpha/history' }));
    state.session = 'two';
    await act(() => router.invalidate());
    expect(screen.queryByText('two/alpha/draft')).not.toBeNull();
    const slow = barrier();
    state.wait = slow.wait;
    let visit!: Promise<void>;
    await act(async () => {
      visit = router.navigate({ href: '/personal/timer' });
    });
    const shown = screen.queryByRole('main');
    slow.release();
    await act(() => visit);
    expect(shown).toBeNull();
  });

  it.each(['', '/vi'])(
    'keeps a confirmed personal alias and canonical workspace mounted under %s',
    async (prefix) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const { router, state } = await mount(prefix + '/personal/timer', id);
      const initial = screen.getByRole('main');
      for (const href of [
        prefix + '/personal/history',
        prefix + '/' + id + '/timer',
        prefix + '/personal/timer',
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
    }
  );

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
    const notice = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, notice, { once: true });
    await installServerActionCallback(async () => ({
      error: 'Unauthorized',
      __tuturuuuSessionExpired: true,
    }));
    await act(async () => {
      await callAction('timer#save', []);
    });
    expect(screen.queryByRole('main')).toBe(initial);
    expect(load).toHaveBeenCalledOnce();
    expect(notice).toHaveBeenCalledOnce();
  });

  it('disables retention and background refresh even with router defaults', () => {
    const route = createBridgePageRoute({ load: async () => null });
    expect(route).toMatchObject({
      preload: false,
      gcTime: 0,
      preloadGcTime: 0,
      preloadStaleTime: 0,
      shouldReload: true,
      loader: { staleReloadMode: 'blocking' },
    });
  });
});
