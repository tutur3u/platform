// Verifies recovery revalidates after intervening cache writes, default
// cancelQueries reverts, and mid-flight invalidations without losing missions
// or clearing a newer repeated replay.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ConnectedOnboardingUpdate } from '@tuturuuu/internal-api/onboarding';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readOnboardingFetchTracker } from './app-guide-fetch-tracker';
import { AppGuideOverlay } from './app-guide-overlay';

const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
const hostApp = vi.hoisted(() => ({ slug: 'app-a' }));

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
  getLaunchableAppByHostname: () => ({ slug: hostApp.slug }),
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
  }) => (
    <button type={type} onClick={onClick}>
      {children}
    </button>
  ),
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

interface OnboardingResult {
  replay_app: string | null;
  completed_missions: string[];
}

function createStatefulServer(initial: OnboardingResult) {
  let row: OnboardingResult = {
    replay_app: initial.replay_app,
    completed_missions: [...initial.completed_missions],
  };
  return {
    read(): OnboardingResult {
      return {
        replay_app: row.replay_app,
        completed_missions: [...row.completed_missions],
      };
    },
    replace(next: OnboardingResult) {
      row = {
        replay_app: next.replay_app,
        completed_missions: [...next.completed_missions],
      };
    },
    apply(payload: ConnectedOnboardingUpdate): OnboardingResult {
      let nextReplay = row.replay_app;
      if ('replay_app' in payload) {
        nextReplay = payload.replay_app ?? null;
      }
      row = {
        replay_app: nextReplay,
        completed_missions: payload.completed_missions
          ? [...payload.completed_missions]
          : [...row.completed_missions],
      };
      return this.read();
    },
  };
}

function tree(client: QueryClient, key: string) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        <AppGuideOverlay key={key} />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  hostApp.slug = 'app-a';
});
afterEach(cleanup);

it.each(['app-a', null] as const)(
  'older recovery snapshot (replay=%s) revalidates missions and preserves later A',
  async (olderReplayApp) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });
    const olderSnapshot: OnboardingResult = {
      replay_app: olderReplayApp,
      completed_missions: ['base'],
    };

    let resolveFirstRecovery: ((value: OnboardingResult) => void) | undefined;
    let revalidationReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
          })
      )
      .mockImplementation(() => {
        revalidationReads += 1;
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, 'guide-older'));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolveFirstRecovery).toBeDefined());

    // Server and cache advance to a newer row before the older GET settles.
    server.replace({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    client.setQueryData(key, server.read());
    resolveFirstRecovery?.(olderSnapshot);

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(revalidationReads).toBe(1);
    const sent = api.update.mock.calls[0]?.[0];
    expect(sent).toEqual({
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
    expect(sent).not.toHaveProperty('replay_app');
    expect(server.read()).toEqual({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
  }
);

it.each(['app-a', null] as const)(
  'failed revalidation after older snapshot (replay=%s) aborts with zero PATCH',
  async (olderReplayApp) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });
    const olderSnapshot: OnboardingResult = {
      replay_app: olderReplayApp,
      completed_missions: ['base'],
    };

    let resolveFirstRecovery: ((value: OnboardingResult) => void) | undefined;
    let rejectRevalidation: ((err: Error) => void) | undefined;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((_resolve, reject) => {
            rejectRevalidation = reject;
          })
      );
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, 'guide-fail-reval'));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolveFirstRecovery).toBeDefined());

    server.replace({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    client.setQueryData(key, server.read());
    resolveFirstRecovery?.(olderSnapshot);

    await waitFor(() => expect(rejectRevalidation).toBeDefined());
    expect(api.update).not.toHaveBeenCalled();

    rejectRevalidation?.(new Error('revalidation failed'));
    await new Promise((r) => setTimeout(r, 30));

    expect(api.update).not.toHaveBeenCalled();
    expect(server.read()).toEqual({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  }
);

it('default cancelQueries revert after manual later-A write revalidates and preserves A', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });

  let recoveryStarted = false;
  let revalidationReads = 0;
  api.get
    .mockResolvedValueOnce(server.read())
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>(() => {
          recoveryStarted = true;
        })
    )
    .mockImplementation(() => {
      revalidationReads += 1;
      return Promise.resolve(server.read());
    });
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(server.apply(payload))
  );

  const view = render(tree(client, 'guide-cancel-revert'));
  await screen.findByRole('dialog');

  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(recoveryStarted).toBe(true));

  // Manual later-A write becomes the revert state before default cancelQueries.
  client.setQueryData(key, {
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
  server.replace({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext', 'post-cancel'],
  });
  await client.cancelQueries({ queryKey: key, exact: true });

  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(revalidationReads).toBe(1);
  const sent = api.update.mock.calls[0]?.[0];
  expect(sent).toEqual({
    completed_missions: ['base', 'ext', 'post-cancel', 'app-a:complete'],
  });
  expect(sent).not.toHaveProperty('replay_app');
  expect(server.read()).toEqual({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext', 'post-cancel', 'app-a:complete'],
  });

  // If revalidation after default cancelQueries fails, abort with zero PATCH.
  view.unmount();
  const failClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const failServer = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });
  api.get.mockReset();
  api.update.mockReset();
  let failRecoveryStarted = false;
  let rejectFollowup: ((err: Error) => void) | undefined;
  api.get
    .mockResolvedValueOnce(failServer.read())
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>(() => {
          failRecoveryStarted = true;
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((_resolve, reject) => {
          rejectFollowup = reject;
        })
    );
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(failServer.apply(payload))
  );

  render(tree(failClient, 'guide-cancel-fail'));
  await screen.findByRole('dialog');
  await failClient.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(failRecoveryStarted).toBe(true));

  failServer.replace({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
  failClient.setQueryData(key, failServer.read());
  await failClient.cancelQueries({ queryKey: key, exact: true });

  await waitFor(() => expect(rejectFollowup).toBeDefined());
  rejectFollowup?.(new Error('followup failed'));
  await new Promise((r) => setTimeout(r, 30));

  expect(api.update).not.toHaveBeenCalled();
  expect(failServer.read()).toEqual({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
});

it('mid-recovery invalidation triggers fresh revalidation before Done writes', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['base'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

  let resolveFirstRecovery: ((value: OnboardingResult) => void) | undefined;
  let revalidationReads = 0;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveFirstRecovery = resolve;
        })
    )
    .mockImplementation(() => {
      revalidationReads += 1;
      return Promise.resolve(server.read());
    });
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(server.apply(payload))
  );

  render(tree(client, 'guide-mid-invalidate'));
  await screen.findByRole('dialog');
  await waitFor(() => expect(resolveFirstRecovery).toBeDefined());
  expect(client.getQueryState(key)?.isInvalidated).toBe(false);

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 20));
  expect(api.update).not.toHaveBeenCalled();

  // Server advances and invalidates while the older recovery GET is in flight.
  server.replace({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  resolveFirstRecovery?.({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });

  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(revalidationReads).toBe(1);
  expect(api.update).toHaveBeenCalledWith({
    completed_missions: ['base', 'ext', 'app-a:complete'],
    replay_app: null,
  });
  expect(server.read()).toEqual({
    replay_app: null,
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });
});

it.each(['ok', 'fail'] as const)(
  'synchronous manual write inside recovery success notification forces second read (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    let resolveFirstRecovery: ((value: OnboardingResult) => void) | undefined;
    let secondReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
          })
      )
      .mockImplementation(() => {
        secondReads += 1;
        if (outcome === 'fail') {
          return Promise.reject(new Error('second read failed'));
        }
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `sync-manual-recovery-${outcome}`));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });

    // Subscribed after tracker installation so tracker sees an idle manual
    // write while recovery's local listener still catches observedManualWrite.
    let armed = true;
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        armed &&
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        !event.action.manual
      ) {
        armed = false;
        unsubscribe();
        server.replace({
          replay_app: 'app-a',
          completed_missions: ['base', 'ext'],
        });
        client.setQueryData(key, {
          replay_app: 'app-a',
          completed_missions: ['base'],
        });
      }
    });

    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolveFirstRecovery).toBeDefined());
    resolveFirstRecovery?.({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(secondReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(secondReads).toBe(1);
    const sent = api.update.mock.calls[0]?.[0];
    expect(sent).toEqual({
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
    expect(sent).not.toHaveProperty('replay_app');
    const expected = {
      replay_app: 'app-a',
      completed_missions: ['base', 'ext', 'app-a:complete'],
    };
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  '[isolated: persistent tracker suspicion held neutral] recovery listener rejects mid-flight invalidation (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    let resolveFirstRecovery: ((value: OnboardingResult) => void) | undefined;
    let secondReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
          })
      )
      .mockImplementation(() => {
        secondReads += 1;
        if (outcome === 'fail') {
          return Promise.reject(new Error('second read failed'));
        }
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `isolated-inval-listener-${outcome}`));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });

    // Subscribed after tracker installation to hold only the persistent
    // tracker suspicion neutral for both control and mutant while keeping real
    // QueryCache notifications intact for the temporary recovery listener.
    let armed = true;
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        armed &&
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        !event.action.manual
      ) {
        armed = false;
        unsubscribe();
        const tracker = readOnboardingFetchTracker(client, key);
        if (tracker) tracker.settledSuspect = false;
      }
    });

    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolveFirstRecovery).toBeDefined());

    server.replace({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    resolveFirstRecovery?.({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(secondReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(secondReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    };
    expect(api.update).toHaveBeenCalledWith(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);
