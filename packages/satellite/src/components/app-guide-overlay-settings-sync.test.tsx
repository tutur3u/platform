// Verifies OnboardingSettingsPanel and AppGuideOverlay coordinate replay
// occurrences, actor-scoped cache reconciliation, cold-cache baselines, and
// remount reads through PATCH settlement.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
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
const hostApp = vi.hoisted(() => ({ slug: 'synthetic-app' }));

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

function dispatchReplay(appSlug: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent('tuturuuu:onboarding-replay', { detail: { appSlug } })
    );
  });
}

function tree(client: QueryClient, overlayKey: string, withSettings = true) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        {withSettings ? <OnboardingSettingsPanel /> : null}
        <AppGuideOverlay key={overlayKey} />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  hostApp.slug = 'synthetic-app';
});
afterEach(cleanup);

it.each(['close', 'done'] as const)(
  'Settings replay on app A reconciles older cached replay B so %s clears A without reopening',
  async (action) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    hostApp.slug = 'app-a';
    client.setQueryData(key, {
      replay_app: 'app-b',
      completed_missions: ['prior'],
    });

    const overlayCalls: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation(
      async (payload: ConnectedOnboardingUpdate) => {
        if (payload.dismissed_at === null) {
          return {
            replay_app: payload.replay_app ?? null,
            completed_missions: ['prior'],
          };
        }
        overlayCalls.push(payload);
        return {
          replay_app:
            'replay_app' in payload ? (payload.replay_app ?? null) : 'app-a',
          completed_missions: payload.completed_missions ?? ['prior'],
        };
      }
    );

    const view = render(tree(client, 'route-one'));
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await screen.findByRole('dialog');

    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }

    await waitFor(() => expect(overlayCalls).toHaveLength(1));
    const expectedMissions =
      action === 'done' ? ['prior', 'app-a:complete'] : ['prior'];
    expect(overlayCalls[0]).toEqual(
      action === 'done'
        ? { completed_missions: expectedMissions, replay_app: null }
        : { replay_app: null }
    );

    await new Promise((r) => setTimeout(r, 25));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.getQueryData(key)).toEqual({
      replay_app: null,
      completed_missions: expectedMissions,
    });

    view.rerender(tree(client, 'route-two'));
    await new Promise((r) => setTimeout(r, 25));
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);

it.each([
  ['close', 'later-c'],
  ['done', 'later-c'],
  ['close', 'repeated-a'],
  ['done', 'repeated-a'],
] as const)(
  'queued %s preserves newer replay occurrence (%s) before drain',
  async (action, replayKind) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    hostApp.slug = 'app-a';
    let serverRow: OnboardingResult = {
      replay_app: 'app-a',
      completed_missions: ['base'],
    };
    api.get.mockImplementation(() => Promise.resolve(serverRow));

    const overlayResolvers: Array<(value: OnboardingResult) => void> = [];
    const overlayPayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        return Promise.resolve({
          replay_app: payload.replay_app ?? null,
          completed_missions: ['base', 'ext'],
        });
      }
      overlayPayloads.push(payload);
      return new Promise<OnboardingResult>((resolve) => {
        overlayResolvers.push(resolve);
      });
    });

    const view = render(tree(client, 'guide-1'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(overlayResolvers).toHaveLength(1));

    // Reopen app-a while first PATCH is pending and enqueue a second action.
    view.rerender(tree(client, 'guide-2'));
    dispatchReplay('app-a');
    await screen.findByRole('dialog');
    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    expect(overlayResolvers).toHaveLength(1);

    const expectedReplayApp = replayKind === 'later-c' ? 'app-c' : 'app-a';
    serverRow = {
      replay_app: expectedReplayApp,
      completed_missions: ['base', 'ext'],
    };
    client.setQueryData(key, serverRow);

    overlayResolvers[0]?.({
      replay_app: null,
      completed_missions: ['base', 'app-a:complete'],
    });

    if (action === 'close') {
      await new Promise((r) => setTimeout(r, 30));
      expect(overlayPayloads).toHaveLength(1);
      expect(client.getQueryData(key)).toEqual({
        replay_app: expectedReplayApp,
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(overlayResolvers).toHaveLength(2));
    expect(overlayPayloads[1]).toEqual({
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
    expect(overlayPayloads[1]).not.toHaveProperty('replay_app');
    expect(client.getQueryData(key)).toEqual({
      replay_app: expectedReplayApp,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });

    overlayResolvers[1]?.({
      replay_app: expectedReplayApp,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
    await new Promise((r) => setTimeout(r, 25));
    expect(client.getQueryData(key)).toEqual({
      replay_app: expectedReplayApp,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    });
  }
);

it.each(['before-patch', 'after-patch'] as const)(
  'cold Settings replay preserves existing missions and survives remount before PATCH ack (GET arrives %s)',
  async (getArrival) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];

    let resolveInitialGet: ((value: OnboardingResult) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveInitialGet = resolve;
        })
    );

    let resolveDonePatch: ((value: OnboardingResult) => void) | undefined;
    const donePayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        return Promise.resolve({
          replay_app: 'synthetic-app',
          completed_missions: ['existing-mission'],
        });
      }
      donePayloads.push(payload);
      return new Promise<OnboardingResult>((resolve) => {
        resolveDonePatch = resolve;
      });
    });

    const view = render(tree(client, 'route-one'));
    await waitFor(() => expect(resolveInitialGet).toBeDefined());
    expect(client.getQueryData(key)).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolveDonePatch).toBeDefined());

    expect(donePayloads).toEqual([
      {
        completed_missions: ['existing-mission', 'synthetic-app:complete'],
        replay_app: null,
      },
    ]);

    // Remount before PATCH acknowledgement.
    view.rerender(tree(client, 'route-two'));

    const staleInitial: OnboardingResult = {
      replay_app: 'synthetic-app',
      completed_missions: ['existing-mission'],
    };
    const settled: OnboardingResult = {
      replay_app: null,
      completed_missions: ['existing-mission', 'synthetic-app:complete'],
    };

    if (getArrival === 'before-patch') {
      resolveInitialGet?.(staleInitial);
      await new Promise((r) => setTimeout(r, 25));
      resolveDonePatch?.(settled);
      await new Promise((r) => setTimeout(r, 25));
    } else {
      resolveDonePatch?.(settled);
      await new Promise((r) => setTimeout(r, 25));
      resolveInitialGet?.(staleInitial);
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(api.get).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.getQueryData(key)).toEqual(settled);
  }
);

it('cold direct replay awaits baseline before Done and coordinates cold Close remount reads through settlement', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];

  let resolveInitialGet: ((value: OnboardingResult) => void) | undefined;
  api.get.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolveInitialGet = resolve;
      })
  );
  let resolvePatch: ((value: OnboardingResult) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolvePatch = resolve;
      })
  );

  const view = render(tree(client, 'route-one', false));
  await waitFor(() => expect(resolveInitialGet).toBeDefined());

  // Direct replay without Settings reconciling cache: Done must await baseline first.
  dispatchReplay('synthetic-app');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 25));
  expect(api.update).not.toHaveBeenCalled();

  resolveInitialGet?.({
    replay_app: 'synthetic-app',
    completed_missions: ['existing-mission'],
  });
  await waitFor(() => expect(resolvePatch).toBeDefined());
  expect(api.update).toHaveBeenCalledWith({
    completed_missions: ['existing-mission', 'synthetic-app:complete'],
    replay_app: null,
  });

  resolvePatch?.({
    replay_app: null,
    completed_missions: ['existing-mission', 'synthetic-app:complete'],
  });
  await new Promise((r) => setTimeout(r, 25));
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['existing-mission', 'synthetic-app:complete'],
  });

  // Cold Close with no cached baseline + remount during PATCH must not lose settlement to a pre-commit GET.
  view.unmount();
  const coldClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  api.get.mockReset();
  api.update.mockReset();
  let getCount = 0;
  let resolveColdGet: ((value: OnboardingResult) => void) | undefined;
  api.get.mockImplementation(() => {
    getCount += 1;
    return new Promise<OnboardingResult>((resolve) => {
      resolveColdGet = resolve;
    });
  });
  let resolveColdClose: ((value: OnboardingResult) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolveColdClose = resolve;
      })
  );

  const coldView = render(tree(coldClient, 'cold-one', false));
  await waitFor(() => expect(resolveColdGet).toBeDefined());
  dispatchReplay('synthetic-app');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(resolveColdClose).toBeDefined());

  // Remount while Close PATCH is still in flight and cache is undefined.
  coldView.rerender(tree(coldClient, 'cold-two', false));
  await new Promise((r) => setTimeout(r, 25));
  expect(getCount).toBe(1);

  resolveColdClose?.({
    replay_app: null,
    completed_missions: ['existing-mission'],
  });
  await new Promise((r) => setTimeout(r, 25));
  resolveColdGet?.({
    replay_app: 'synthetic-app',
    completed_missions: ['existing-mission'],
  });
  await new Promise((r) => setTimeout(r, 25));

  expect(getCount).toBe(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(coldClient.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['existing-mission'],
  });
});
