// Verifies AppGuideOverlay reads and writes the same actor-scoped cache key
// so close() persists across remounts, complete() preserves prior missions,
// stale callbacks abort before sending, delayed responses cannot overwrite a
// new actor, and logout leaves no unscoped onboarding cache entry behind.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { type ReactNode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppGuideOverlay } from './app-guide-overlay';

const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
const captured = vi.hoisted(() => ({
  close: null as (() => void) | null,
  done: null as (() => void) | null,
}));

vi.mock('@tuturuuu/internal-api/onboarding', () => ({
  getConnectedOnboardingProgress: api.get,
  updateConnectedOnboardingProgress: api.update,
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi
    .fn()
    .mockResolvedValue({ hiddenWorkspaceIds: [] }),
  updateCurrentUserHiddenWorkspace: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/use-after-first-paint', () => ({
  useAfterFirstPaint: () => true,
}));
vi.mock('@tuturuuu/utils/launchable-apps', () => ({
  getLaunchableApp: (slug: string) => ({ slug, title: `App ${slug}` }),
  getLaunchableAppByHostname: () => ({ slug: 'synthetic-app' }),
}));
vi.mock('@tuturuuu/utils/onboarding', () => ({
  getOnboardingMission: () => ({ safety: 'none' }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    onClick,
    type = 'button',
  }: {
    children?: ReactNode;
    onClick?: () => void;
    type?: 'button' | 'submit' | 'reset';
  }) => {
    if (Array.isArray(children) && onClick) {
      if (children.includes('done')) captured.done = onClick;
      if (children.includes('close')) captured.close = onClick;
    }
    return (
      <button type={type} onClick={onClick}>
        {children}
      </button>
    );
  },
}));
vi.mock('@tuturuuu/ui/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  captured.close = null;
  captured.done = null;
});
afterEach(cleanup);

function tree(client: QueryClient, key: string, actorId = 'actor-a') {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId={actorId}>
        <AppGuideOverlay key={key} />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

it('close() clears replay_app in the cache the overlay reads, so a remount does not reopen it', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const view = render(tree(client, 'route-a'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await new Promise((r) => setTimeout(r, 10));

  view.rerender(tree(client, 'route-b'));
  await new Promise((r) => setTimeout(r, 25));
  expect(api.get).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a second completion keeps the first mission', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update
    .mockResolvedValueOnce({
      replay_app: null,
      completed_missions: ['synthetic-app:complete'],
    })
    .mockResolvedValue({ replay_app: null, completed_missions: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  render(tree(client, 'r'));
  await screen.findByRole('dialog');
  for (let i = 0; i < 3; i++)
    fireEvent.click(screen.getByText(i < 2 ? 'next' : 'done'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await new Promise((r) => setTimeout(r, 10));
  expect(
    client.getQueryData(['connected-onboarding', 'actor-a'])
  ).toMatchObject({
    completed_missions: ['synthetic-app:complete'],
  });
});

it('leaves no unscoped onboarding entry behind after logout', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: ['x'] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(tree(client, 'r'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await new Promise((r) => setTimeout(r, 10));
  view.unmount();
  expect(client.getQueryData(['connected-onboarding'])).toBeUndefined();
});

it('an obsolete completion callback does not submit old progress after actor switch', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  api.get
    .mockResolvedValueOnce({
      replay_app: 'synthetic-app',
      completed_missions: ['a'],
    })
    .mockResolvedValue({ replay_app: null, completed_missions: ['b'] });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: ['a'] });
  const view = render(tree(client, 'r'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  const done = captured.done;
  expect(done).toBeTypeOf('function');

  view.rerender(
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-b">
        <AppGuideOverlay />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
  await waitFor(() =>
    expect(
      client.getQueryData(['connected-onboarding', 'actor-b'])
    ).toMatchObject({ completed_missions: ['b'] })
  );

  done?.();
  expect(api.update).not.toHaveBeenCalled();
});

it('an obsolete close callback does not submit a replay clear after actor switch', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  api.get
    .mockResolvedValueOnce({
      replay_app: 'synthetic-app',
      completed_missions: ['a'],
    })
    .mockResolvedValue({ replay_app: null, completed_missions: ['b'] });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: ['a'] });
  const view = render(tree(client, 'r'));
  await screen.findByRole('dialog');
  const close = captured.close;
  expect(close).toBeTypeOf('function');

  view.rerender(
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-b">
        <AppGuideOverlay />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
  await waitFor(() =>
    expect(
      client.getQueryData(['connected-onboarding', 'actor-b'])
    ).toMatchObject({ completed_missions: ['b'] })
  );

  close?.();
  expect(api.update).not.toHaveBeenCalled();
});

it.each(['switch', 'relogin'] as const)(
  'rejects delayed close response after %s',
  async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let finish:
      | ((value: {
          replay_app: string | null;
          completed_missions: string[];
        }) => void)
      | undefined;
    api.get
      .mockResolvedValueOnce({
        replay_app: 'synthetic-app',
        completed_missions: ['a'],
      })
      .mockResolvedValue({ replay_app: null, completed_missions: ['new'] });
    api.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const view = render(tree(client, 'r'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('close'));
    await waitFor(() => expect(finish).toBeDefined());

    if (mode === 'switch') {
      view.rerender(
        <QueryClientProvider client={client}>
          <WorkspaceVisibilityProvider actorId="actor-b">
            <AppGuideOverlay />
          </WorkspaceVisibilityProvider>
        </QueryClientProvider>
      );
    } else {
      view.unmount();
      render(tree(client, 'r'));
    }

    const key = [
      'connected-onboarding',
      mode === 'switch' ? 'actor-b' : 'actor-a',
    ];
    await waitFor(() =>
      expect(client.getQueryData(key)).toMatchObject({
        completed_missions: ['new'],
      })
    );
    finish?.({ replay_app: 'synthetic-app', completed_missions: ['a'] });
    await new Promise((r) => setTimeout(r, 40));
    expect(client.getQueryData(key)).toMatchObject({
      completed_missions: ['new'],
    });
    if (mode === 'switch') {
      expect(
        client.getQueryData(['connected-onboarding', 'actor-a'])
      ).toBeUndefined();
    }
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);

it.each(['aba', 'logout', 'route', 'pending-aba', 'pending-route'] as const)(
  'guards retained callbacks across %s',
  async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const fresh = { replay_app: null, completed_missions: ['fresh'] };
    api.get
      .mockResolvedValueOnce({
        replay_app: 'synthetic-app',
        completed_missions: ['old'],
      })
      .mockResolvedValue(fresh);
    let finish:
      | ((value: {
          replay_app: string | null;
          completed_missions: string[];
        }) => void)
      | undefined;
    api.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const view = render(tree(client, 'one'));
    await screen.findByRole('dialog');
    const close = captured.close;
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    const done = captured.done;
    expect(done).toBeTypeOf('function');
    expect(close).toBeTypeOf('function');
    if (!done || !close) throw new Error('expected captured callbacks');

    if (mode.startsWith('pending')) done();
    if (mode.endsWith('aba')) {
      view.rerender(tree(client, 'one', 'actor-b'));
      await waitFor(() =>
        expect(
          client.getQueryData(['connected-onboarding', 'actor-b'])
        ).toEqual(fresh)
      );
      view.rerender(tree(client, 'one'));
    } else if (mode === 'logout') {
      view.unmount();
    } else {
      view.rerender(tree(client, 'two'));
      client.setQueryData(key, fresh);
    }

    if (mode !== 'logout') {
      await waitFor(() => expect(client.getQueryData(key)).toEqual(fresh));
    }

    if (mode.startsWith('pending')) {
      finish?.({
        replay_app: null,
        completed_missions: ['old', 'synthetic-app:complete'],
      });
      await new Promise((r) => setTimeout(r, 40));
      expect(client.getQueryData(key)).toEqual(fresh);
      expect(api.update).toHaveBeenCalledOnce();
    } else {
      done();
      close();
      expect(api.update).not.toHaveBeenCalled();
    }
  }
);

it('logout layout effect cannot submit a retained completion', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: ['old'],
  });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: [] });
  const view = render(tree(client, 'r'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  const done = captured.done;
  expect(done).toBeTypeOf('function');
  if (!done) throw new Error('expected captured done callback');
  const retainedDone = done;

  function SignedOut() {
    useLayoutEffect(() => {
      retainedDone();
    }, []);
    return null;
  }

  view.rerender(
    <QueryClientProvider client={client}>
      <SignedOut />
    </QueryClientProvider>
  );
  expect(api.update).not.toHaveBeenCalled();
});

it('deferred close settles into surviving actor cache when overlay unmounts before response', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: ['prior'],
  });
  let finish:
    | ((value: {
        replay_app: string | null;
        completed_missions: string[];
      }) => void)
    | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );

  const view = render(tree(client, 'route-one'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(finish).toBeDefined());

  // Unmount only the overlay while keeping QueryClient and WorkspaceVisibilityProvider mounted.
  view.rerender(
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        {null}
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );

  finish?.({ replay_app: null, completed_missions: ['prior', 'settled'] });
  await new Promise((r) => setTimeout(r, 40));

  // Mount a fresh overlay within the 30-minute stale window with no manual cache refresh.
  view.rerender(tree(client, 'route-two'));
  await new Promise((r) => setTimeout(r, 25));

  expect(api.get).toHaveBeenCalledOnce();
  expect(api.update).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['prior', 'settled'],
  });
});

it('deferred completion settles into surviving actor cache and preserves missions when overlay unmounts before response', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: ['prior'],
  });
  let finish:
    | ((value: {
        replay_app: string | null;
        completed_missions: string[];
      }) => void)
    | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );

  const view = render(tree(client, 'route-one'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(finish).toBeDefined());

  // Unmount only the overlay while keeping QueryClient and WorkspaceVisibilityProvider mounted.
  view.rerender(
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        {null}
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );

  finish?.({
    replay_app: null,
    completed_missions: ['prior', 'synthetic-app:complete', 'server-ack'],
  });
  await new Promise((r) => setTimeout(r, 40));

  // Mount a fresh overlay within the 30-minute stale window with no manual cache refresh.
  view.rerender(tree(client, 'route-two'));
  await new Promise((r) => setTimeout(r, 25));

  expect(api.get).toHaveBeenCalledOnce();
  expect(api.update).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['prior', 'synthetic-app:complete', 'server-ack'],
  });
});

it('rolls back optimistic update on PATCH failure only when actor is active and cache is unchanged', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const initial = {
    replay_app: 'synthetic-app',
    completed_missions: ['prior'],
  };
  api.get.mockResolvedValue(initial);
  let rejectUpdate: ((err: Error) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectUpdate = reject;
      })
  );

  const view = render(tree(client, 'route-one'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(rejectUpdate).toBeDefined());
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['prior'],
  });

  rejectUpdate?.(new Error('network down'));
  await waitFor(() => expect(client.getQueryData(key)).toEqual(initial));

  // If fresher data arrived before failure, rollback must not overwrite it.
  let rejectSecond: ((err: Error) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectSecond = reject;
      })
  );
  view.rerender(tree(client, 'route-two'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(rejectSecond).toBeDefined());
  const fresher = { replay_app: null, completed_missions: ['fresh'] };
  client.setQueryData(key, fresher);
  rejectSecond?.(new Error('network down'));
  await new Promise((r) => setTimeout(r, 30));
  expect(client.getQueryData(key)).toEqual(fresher);

  // If actor logged out before failure, rollback must not resurrect evicted cache.
  let rejectThird: ((err: Error) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectThird = reject;
      })
  );
  client.setQueryData(key, initial);
  view.rerender(tree(client, 'route-three'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(rejectThird).toBeDefined());
  view.unmount();
  rejectThird?.(new Error('network down'));
  await new Promise((r) => setTimeout(r, 30));
  expect(client.getQueryData(key)).toBeUndefined();
});
