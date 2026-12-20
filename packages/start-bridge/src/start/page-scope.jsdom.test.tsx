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

async function mount() {
  const frames: string[] = [];
  const state = {
    session: 'one',
    workspace: 'alpha',
    value: 'draft',
    wait: Promise.resolve(),
  };
  function Shell({ label, value }: { label: string; value: string }) {
    // A provider may retain the first identity in local state.
    const [owner] = useState(label);
    frames.push(owner + '/' + value);
    return (
      <main>
        {owner}/{value}
      </main>
    );
  }
  const root = createRootRoute({ component: Outlet });
  const load = vi.fn(async () => {
    const { session, workspace, value, wait } = state;
    await wait;
    return {
      pattern: '/[wsId]/timer',
      scope: { session, workspace },
      head: { meta: [], links: [] },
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
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ['/alpha/timer'] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText('one/alpha/draft');
  frames.length = 0;
  return { router, frames, state, load, options };
}

describe('private page lifetime', () => {
  it('purges on sign-out before any further render, including a late preload', async () => {
    const { router, frames, state, options } = await mount();
    const clear = vi.spyOn(router, 'clearCache');
    const slow = barrier();
    state.wait = slow.wait;
    const pending = options.loader.handler({
      location: { href: '/alpha/timer', pathname: '/alpha/timer' },
      cause: 'preload',
    });
    await act(async () => announceSessionEnding());
    expect(screen.queryByRole('main')).toBeNull();
    expect(clear).toHaveBeenCalled();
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
      generation: 0,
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

  it.each(['mutation', 'permissions'] as const)(
    'invalidates a %s before revalidation settles',
    async (reason) => {
      const { state, frames, load } = await mount();
      const slow = barrier();
      state.wait = slow.wait;
      state.value = 'fresh';
      await act(async () => {
        if (reason === 'permissions') invalidateBridgePages('permissions');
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
});
