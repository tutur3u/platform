// Verifies post-settlement fetch interference recovery, mid-PATCH error
// staleness preservation, and Settings ACK fencing against newer manual writes.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ConnectedOnboardingUpdate } from '@tuturuuu/internal-api/onboarding';
import { OnboardingSettingsPanel } from '@tuturuuu/ui/custom/onboarding-settings-panel';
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
  resolveLaunchableAppUrl: () => 'https://tuturuuu.com/onboarding',
}));
vi.mock('@tuturuuu/utils/onboarding', () => ({
  getOnboardingMission: () => ({ safety: 'none' }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    disabled,
    onClick,
    type = 'button',
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
    type?: 'button' | 'submit' | 'reset';
  }) => (
    <button disabled={disabled} type={type} onClick={onClick}>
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

function tree(client: QueryClient, key: string, withSettings = false) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        {withSettings ? <OnboardingSettingsPanel /> : null}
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

it('older refresh settling after manual write forces follow-up recovery and aborts on failure', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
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

  const view = render(tree(client, 'settled-ok'));
  await screen.findByRole('dialog');
  const refetch = client.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() => expect(resolveOldRefresh).toBeDefined());

  // Advance server and cache, then let the older refresh settle idle BEFORE Done.
  server.replace({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(key, server.read());

  resolveOldRefresh?.({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  await refetch;
  expect(client.getQueryState(key)?.fetchStatus).toBe('idle');
  await screen.findByRole('dialog');

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));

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

  // Same-replay variant (replay_app stays app-a, extra mission added) also recovers.
  view.unmount();
  const sameClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const sameServer = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  sameClient.setQueryData(key, sameServer.read());
  api.get.mockReset();
  api.update.mockReset();
  let resolveSameOld: ((value: OnboardingResult) => void) | undefined;
  let sameFollowups = 0;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveSameOld = resolve;
        })
    )
    .mockImplementation(() => {
      sameFollowups += 1;
      return Promise.resolve(sameServer.read());
    });
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(sameServer.apply(payload))
  );

  const sameView = render(tree(sameClient, 'settled-same'));
  await screen.findByRole('dialog');
  const sameRefetch = sameClient.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() => expect(resolveSameOld).toBeDefined());

  sameServer.replace({
    replay_app: 'app-a',
    completed_missions: ['prior', 'extra'],
  });
  sameClient.setQueryData(key, sameServer.read());
  resolveSameOld?.({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  await sameRefetch;
  expect(sameClient.getQueryState(key)?.fetchStatus).toBe('idle');

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));

  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(sameFollowups).toBe(1);
  expect(sameServer.read()).toEqual({
    replay_app: 'app-a',
    completed_missions: ['prior', 'extra', 'app-a:complete'],
  });

  // Failing follow-up after settled interfered refresh must abort with zero PATCH.
  sameView.unmount();
  const failClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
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

  render(tree(failClient, 'settled-fail'));
  await screen.findByRole('dialog');
  const failRefetch = failClient.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() => expect(resolveFailOld).toBeDefined());

  failServer.replace({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
  failClient.setQueryData(key, failServer.read());
  resolveFailOld?.({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  await failRefetch;
  expect(failClient.getQueryState(key)?.fetchStatus).toBe('idle');

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(rejectFollowup).toBeDefined());
  rejectFollowup?.(new Error('followup failed'));
  await new Promise((r) => setTimeout(r, 30));

  expect(api.update).not.toHaveBeenCalled();
  expect(failServer.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
});

it('mid-PATCH non-reverting cancel error cannot mask a subsequent invalidation before ACK', async () => {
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

  const view = render(tree(client, 'err-mask-1'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolvePatch1).toBeDefined());

  // Queue Done 2 while PATCH 1 ACK is delayed.
  hostApp.slug = 'app-b';
  view.rerender(tree(client, 'err-mask-2'));
  dispatchReplay('app-b');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(patchPayloads).toHaveLength(1);

  // Start exact refetch paused on pendingSettlement, then cancel with revert: false.
  void client.refetchQueries({ queryKey: key, exact: true });
  await waitFor(() =>
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching')
  );
  await client.cancelQueries({ queryKey: key, exact: true }, { revert: false });
  await waitFor(() =>
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle')
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);

  // Server adds ext and invalidates (no-op event because error already set isInvalidated).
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
  expect(recoveryReads).toBeGreaterThanOrEqual(1);
  expect(patchPayloads[1]).toEqual({
    completed_missions: ['base', 'app-a:complete', 'ext', 'app-b:complete'],
    replay_app: null,
  });
  expect(server.read()).toEqual({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete', 'ext', 'app-b:complete'],
  });
});

it('delayed Settings replay ACK does not overwrite a newer manual cache write before Done', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: null,
    completed_missions: ['prior'],
  });

  let recoveryReads = 0;
  api.get.mockResolvedValueOnce(server.read()).mockImplementation(() => {
    recoveryReads += 1;
    return Promise.resolve(server.read());
  });

  let deliverSettingsAck: (() => void) | undefined;
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    const applied = server.apply(payload);
    if (payload.dismissed_at === null) {
      return new Promise<OnboardingResult>((resolve) => {
        deliverSettingsAck = () => resolve(applied);
      });
    }
    return Promise.resolve(applied);
  });

  render(tree(client, 'settings-fence', true));
  await waitFor(() => expect(api.get).toHaveBeenCalledOnce());
  expect(client.getQueryState(key)?.fetchStatus).toBe('idle');

  fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
  await waitFor(() => expect(deliverSettingsAck).toBeDefined());

  // Advance server and cache manually while Settings replay ACK is delayed.
  server.replace({
    replay_app: 'app-a',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(key, server.read());
  expect(client.getQueryState(key)?.fetchStatus).toBe('idle');

  deliverSettingsAck?.();
  await screen.findByRole('dialog');
  expect(client.getQueryData(key)).toEqual({
    replay_app: 'app-a',
    completed_missions: ['prior', 'extra'],
  });
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));

  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
  expect(recoveryReads).toBe(1);
  expect(api.update.mock.calls[1]?.[0]).toEqual({
    completed_missions: ['prior', 'extra', 'app-a:complete'],
    replay_app: null,
  });
  const expectedFinal = {
    replay_app: null,
    completed_missions: ['prior', 'extra', 'app-a:complete'],
  };
  expect(server.read()).toEqual(expectedFinal);
  await waitFor(() => expect(client.getQueryData(key)).toEqual(expectedFinal));
});
