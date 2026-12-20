// Verifies pending explicit refresh joins, rollback invalidation preservation,
// and intervening repeated-replay detection while a recovery GET is pending.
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

it.each(['done', 'close'] as const)(
  'pending explicit refresh over fresh cache joins GET before %s on divergent server row',
  async (action) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra'],
    });
    client.setQueryData(key, {
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });

    let resolveGet: ((value: OnboardingResult) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveGet = resolve;
        })
    );
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, 'route-one'));
    await screen.findByRole('dialog');
    void client.refetchQueries({ queryKey: key, exact: true });
    await waitFor(() => expect(resolveGet).toBeDefined());

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    await new Promise((r) => setTimeout(r, 25));
    expect(api.update).not.toHaveBeenCalled();

    resolveGet?.(server.read());
    if (action === 'close') {
      await new Promise((r) => setTimeout(r, 30));
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-b',
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    const sent = api.update.mock.calls[0]?.[0];
    expect(sent).toEqual({
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    });
    expect(sent).not.toHaveProperty('replay_app');
    expect(server.read()).toEqual({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    });
  }
);

it.each(['done', 'close'] as const)(
  'pending explicit refresh clears matching A and aborts %s on failed read',
  async (action) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });
    client.setQueryData(key, server.read());

    let resolveGet: ((value: OnboardingResult) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveGet = resolve;
        })
    );
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    const view = render(tree(client, 'match-one'));
    await screen.findByRole('dialog');
    void client.refetchQueries({ queryKey: key, exact: true });
    await waitFor(() => expect(resolveGet).toBeDefined());

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    await new Promise((r) => setTimeout(r, 25));
    expect(api.update).not.toHaveBeenCalled();

    resolveGet?.(server.read());
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(server.read().replay_app).toBeNull();

    // Failed pending refresh over fresh cache must abort with zero writes.
    view.unmount();
    const failClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const failServer = createStatefulServer({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra'],
    });
    failClient.setQueryData(key, {
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });
    api.get.mockReset();
    api.update.mockReset();
    let rejectGet: ((err: Error) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise<OnboardingResult>((_resolve, reject) => {
          rejectGet = reject;
        })
    );
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(failServer.apply(payload))
    );

    render(tree(failClient, 'fail-one'));
    await screen.findByRole('dialog');
    const pendingRefresh = failClient.refetchQueries({
      queryKey: key,
      exact: true,
    });
    void pendingRefresh.catch(() => undefined);
    await waitFor(() => expect(rejectGet).toBeDefined());

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    rejectGet?.(new Error('refresh failed'));
    await new Promise((r) => setTimeout(r, 30));

    expect(api.update).not.toHaveBeenCalled();
    expect(failServer.read()).toEqual({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra'],
    });
  }
);

it('rollback preserves invalidation received during in-flight Close so Done recovers immediately', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 25 * 60_000 }
  );

  let getCount = 0;
  api.get.mockImplementation(() => {
    getCount += 1;
    return Promise.resolve(server.read());
  });
  let rejectClose: ((err: Error) => void) | undefined;
  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.update
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((_resolve, reject) => {
          rejectClose = reject;
        })
    )
    .mockImplementation((payload: ConnectedOnboardingUpdate) => {
      patchPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

  render(tree(client, 'route-one'));
  await screen.findByRole('dialog');

  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(rejectClose).toBeDefined());

  // Invalidate without refetch while Close PATCH is still in flight.
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  rejectClose?.(new Error('close failed'));

  await waitFor(() =>
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-a',
      completed_missions: ['prior'],
    })
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);

  // Without advancing the clock, Done must immediately recover via GET.
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));

  await waitFor(() => expect(patchPayloads).toHaveLength(1));
  expect(getCount).toBe(1);
  expect(patchPayloads[0]).toEqual({
    completed_missions: ['prior', 'extra', 'app-a:complete'],
    replay_app: null,
  });
});

it('intervening repeated A written while recovery GET is pending is preserved while matching A clears', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const laterReplay: OnboardingResult = {
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  };
  let resolveRecoveryGet: ((value: OnboardingResult) => void) | undefined;
  api.get
    .mockResolvedValueOnce({
      replay_app: 'app-a',
      completed_missions: ['base'],
    })
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveRecoveryGet = resolve;
        })
    )
    .mockResolvedValue(laterReplay);
  api.update.mockResolvedValue({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });

  const view = render(tree(client, 'guide-1'));
  await screen.findByRole('dialog');

  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolveRecoveryGet).toBeDefined());

  // Intervening repeated A lands in cache while recovery GET is pending.
  client.setQueryData(key, laterReplay);
  resolveRecoveryGet?.(laterReplay);
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());

  const sentPayload = api.update.mock.calls[0]?.[0];
  expect(sentPayload).toEqual({
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });
  expect(sentPayload).not.toHaveProperty('replay_app');

  // Matching stale A with no intervening write still clears replay_app.
  view.unmount();
  const clearClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  api.get.mockReset();
  api.update.mockReset();
  clearClient.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['base'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );
  api.get.mockResolvedValue({
    replay_app: 'app-a',
    completed_missions: ['base', 'extra'],
  });
  api.update.mockResolvedValue({
    replay_app: null,
    completed_missions: ['base', 'extra', 'app-a:complete'],
  });

  render(tree(clearClient, 'clear-1'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(api.update).toHaveBeenCalledWith({
    completed_missions: ['base', 'extra', 'app-a:complete'],
    replay_app: null,
  });
});
