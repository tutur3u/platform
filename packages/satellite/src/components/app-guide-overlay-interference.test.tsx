// Verifies pre-join manual writes during pending refreshes, repeated
// invalidations from already-invalidated queries, mid-PATCH invalidations on
// delayed ACK, and unfetched future-timestamp baselines.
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

function dispatchReplay(appSlug: string) {
  window.dispatchEvent(
    new CustomEvent('tuturuuu:onboarding-replay', {
      detail: { appSlug, persisted: true },
    })
  );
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

it('manual write before joining pending refresh forces follow-up revalidation and aborts on failure', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  client.setQueryData(key, server.read());

  let resolveOldRefresh: ((value: OnboardingResult) => void) | undefined;
  let followupReads = 0;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveOldRefresh = resolve;
        })
    )
    .mockImplementation(() => {
      followupReads += 1;
      return Promise.resolve(server.read());
    });
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(server.apply(payload))
  );

  const view = render(tree(client, 'prejoin-ok'));
  await screen.findByRole('dialog');
  void client.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() => expect(resolveOldRefresh).toBeDefined());

  // Advance server and cache BEFORE Done joins the older in-flight refresh.
  server.replace({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(key, server.read());

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 20));
  expect(api.update).not.toHaveBeenCalled();

  resolveOldRefresh?.({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });

  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(followupReads).toBe(1);
  const sent = api.update.mock.calls[0]?.[0];
  expect(sent).toEqual({
    completed_missions: ['prior', 'extra', 'app-a:complete'],
  });
  expect(sent).not.toHaveProperty('replay_app');
  expect(server.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra', 'app-a:complete'],
  });

  // If the follow-up revalidation fails, abort with zero PATCH.
  view.unmount();
  const failClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const failServer = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  failClient.setQueryData(key, failServer.read());
  api.get.mockReset();
  api.update.mockReset();
  let resolveFailOld: ((value: OnboardingResult) => void) | undefined;
  let rejectFollowup: ((err: Error) => void) | undefined;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveFailOld = resolve;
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

  render(tree(failClient, 'prejoin-fail'));
  await screen.findByRole('dialog');
  void failClient.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() => expect(resolveFailOld).toBeDefined());

  failServer.replace({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
  failClient.setQueryData(key, failServer.read());

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 20));
  resolveFailOld?.({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });

  await waitFor(() => expect(rejectFollowup).toBeDefined());
  rejectFollowup?.(new Error('followup failed'));
  await new Promise((r) => setTimeout(r, 30));

  expect(api.update).not.toHaveBeenCalled();
  expect(failServer.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
});

it('repeated invalidation during recovery from already-invalidated idle query revalidates', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });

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

  render(tree(client, 'already-invalidated'));
  await screen.findByRole('dialog');

  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolveFirstRecovery).toBeDefined());

  // Second invalidation arrives while recovery GET #1 is already in flight.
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

it('delayed PATCH success ACK preserves mid-PATCH invalidation so queued Done 2 recovers ext', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });

  let recoveryReads = 0;
  api.get.mockResolvedValueOnce(server.read()).mockImplementation(() => {
    recoveryReads += 1;
    return Promise.resolve(server.read());
  });

  let resolvePatch1: ((value: OnboardingResult) => void) | undefined;
  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.update
    .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
      patchPayloads.push(payload);
      server.apply(payload);
      return new Promise<OnboardingResult>((resolve) => {
        resolvePatch1 = resolve;
      });
    })
    .mockImplementation((payload: ConnectedOnboardingUpdate) => {
      patchPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

  const view = render(tree(client, 'guide-1'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolvePatch1).toBeDefined());

  // Queue Done 2 while PATCH 1 ACK is delayed.
  hostApp.slug = 'app-b';
  view.rerender(tree(client, 'guide-2'));
  dispatchReplay('app-b');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(patchPayloads).toHaveLength(1);

  // Server adds ext and invalidates without refetch while PATCH 1 ACK waits.
  server.replace({
    replay_app: 'app-b',
    completed_missions: ['base', 'app-a:complete', 'ext'],
  });
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });

  resolvePatch1?.({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete'],
  });

  await waitFor(() => expect(patchPayloads).toHaveLength(2));
  expect(recoveryReads).toBe(1);
  expect(patchPayloads[1]).toEqual({
    completed_missions: ['base', 'app-a:complete', 'ext', 'app-b:complete'],
    replay_app: null,
  });
  expect(server.read()).toEqual({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete', 'ext', 'app-b:complete'],
  });
});

it('invalidated baseline with future updatedAt never trusts an unfetched cache entry', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['base'] },
    { updatedAt: Date.now() + 60_000 }
  );

  api.get.mockImplementation(() => Promise.resolve(server.read()));
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(server.apply(payload))
  );

  render(tree(client, 'future-updated-at'));
  await screen.findByRole('dialog');
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 40));

  expect(api.get).not.toHaveBeenCalled();
  expect(api.update).not.toHaveBeenCalled();
  expect(server.read()).toEqual({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  });
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});

it('mid-PATCH invalidation after cold-close cancelQueries still triggers recovery on queued Done', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });

  let recoveryReads = 0;
  let initialGetStarted = false;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>(() => {
          initialGetStarted = true;
        })
    )
    .mockImplementation(() => {
      recoveryReads += 1;
      return Promise.resolve(server.read());
    });

  let resolveClosePatch: ((value: OnboardingResult) => void) | undefined;
  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.update
    .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
      patchPayloads.push(payload);
      server.apply(payload);
      return new Promise<OnboardingResult>((resolve) => {
        resolveClosePatch = resolve;
      });
    })
    .mockImplementation((payload: ConnectedOnboardingUpdate) => {
      patchPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

  const view = render(tree(client, 'cold-close-1'));
  await waitFor(() => expect(initialGetStarted).toBe(true));
  dispatchReplay('app-a');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(resolveClosePatch).toBeDefined());

  // Queue Done while cold-close PATCH is in flight.
  hostApp.slug = 'app-b';
  view.rerender(tree(client, 'cold-close-2'));
  dispatchReplay('app-b');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(patchPayloads).toHaveLength(1);

  // Real invalidation arrives mid-PATCH even though cancelQueries set
  // isInvalidated before PATCH.
  server.replace({
    replay_app: null,
    completed_missions: ['base', 'ext'],
  });
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });

  resolveClosePatch?.({
    replay_app: null,
    completed_missions: ['base'],
  });

  await waitFor(() => expect(patchPayloads).toHaveLength(2));
  expect(recoveryReads).toBeGreaterThanOrEqual(1);
  expect(patchPayloads[1]).toEqual({
    completed_missions: ['base', 'ext', 'app-b:complete'],
    replay_app: null,
  });
  expect(server.read()).toEqual({
    replay_app: null,
    completed_missions: ['base', 'ext', 'app-b:complete'],
  });
});
