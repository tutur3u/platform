// Verifies Settings and AppGuideOverlay serialize writes against a stateful
// server double, cold baseline fetches survive overlay unmount, and failed
// Settings saves never clear another persisted replay.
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

function dispatchReplay(appSlug: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent('tuturuuu:onboarding-replay', { detail: { appSlug } })
    );
  });
}

function tree(
  client: QueryClient,
  overlayKey: string | null,
  options?: { actorId?: string; withSettings?: boolean }
) {
  const actorId = options?.actorId ?? 'actor-a';
  const withSettings = options?.withSettings ?? true;
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId={actorId}>
        {withSettings ? <OnboardingSettingsPanel /> : null}
        {overlayKey ? <AppGuideOverlay key={overlayKey} /> : null}
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

const originalLocation = window.location;

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  hostApp.slug = 'synthetic-app';
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
});

it.each([
  ['close', 'app-a'],
  ['done', 'app-a'],
  ['close', 'app-c'],
  ['done', 'app-c'],
] as const)(
  'Settings replay (%s in flight -> save %s) serializes behind dismissal on a stateful server',
  async (action, nextReplaySlug) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: null,
      completed_missions: ['prior'],
    });
    hostApp.slug = 'app-a';
    api.get.mockImplementation(async () => server.read());

    let commitFirstDismissal: (() => void) | undefined;
    let secondSettingsSent = false;
    let settingsCount = 0;

    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        settingsCount += 1;
        if (settingsCount === 2) {
          secondSettingsSent = true;
        }
        return Promise.resolve(server.apply(payload));
      }
      return new Promise<OnboardingResult>((resolve) => {
        commitFirstDismissal = () => {
          resolve(server.apply(payload));
        };
      });
    });

    render(tree(client, 'route-one'));
    await waitFor(() => expect(api.get).toHaveBeenCalledOnce());

    // 1. Save app-a in Settings and open guide.
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await screen.findByRole('dialog');

    // 2. Dismiss guide (Close or Done) while delaying the PATCH before server commit.
    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    await waitFor(() => expect(commitFirstDismissal).toBeDefined());
    expect(screen.queryByRole('dialog')).toBeNull();

    // 3. Trigger a newer Settings replay while the dismissal PATCH is still in flight.
    hostApp.slug = nextReplaySlug;
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await new Promise((r) => setTimeout(r, 25));
    expect(secondSettingsSent).toBe(false);

    // 4. Commit the in-flight dismissal; Settings replay must commit strictly afterward.
    commitFirstDismissal?.();
    await waitFor(() => expect(secondSettingsSent).toBe(true));
    await new Promise((r) => setTimeout(r, 25));

    const expectedMissions =
      action === 'done' ? ['prior', 'app-a:complete'] : ['prior'];
    const expectedRow: OnboardingResult = {
      replay_app: nextReplaySlug,
      completed_missions: expectedMissions,
    };

    // Fresh server read and cache both retain the newer replay and completed missions.
    expect(await api.get()).toEqual(expectedRow);
    expect(client.getQueryData(key)).toEqual(expectedRow);
  }
);

it('survives overlay unmount while Done awaits cold baseline and aborts on actor replacement', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];

  const getResolvers: Array<(value: OnboardingResult) => void> = [];
  api.get.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        getResolvers.push(resolve);
      })
  );

  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.update.mockImplementation(async (payload: ConnectedOnboardingUpdate) => {
    patchPayloads.push(payload);
    return {
      replay_app: payload.replay_app ?? null,
      completed_missions: payload.completed_missions ?? [],
    };
  });

  const view = render(tree(client, 'route-one', { withSettings: false }));
  await waitFor(() => expect(getResolvers).toHaveLength(1));

  dispatchReplay('synthetic-app');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(screen.queryByRole('dialog')).toBeNull();

  // Remove the last overlay observer before initial GET resolves.
  view.rerender(tree(client, null, { withSettings: false }));
  await new Promise((r) => setTimeout(r, 25));

  // Remount with a new key; replacement GET returns prior missions.
  view.rerender(tree(client, 'route-two', { withSettings: false }));
  await waitFor(() => expect(getResolvers.length).toBeGreaterThanOrEqual(2));
  expect(patchPayloads).toHaveLength(0);

  getResolvers[1]?.({
    replay_app: null,
    completed_missions: ['existing-mission'],
  });
  await waitFor(() => expect(patchPayloads).toHaveLength(1));

  expect(patchPayloads).toEqual([
    {
      completed_missions: ['existing-mission', 'synthetic-app:complete'],
      replay_app: null,
    },
  ]);
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['existing-mission', 'synthetic-app:complete'],
  });

  // Actor replacement while awaiting cold baseline must send zero PATCHes.
  view.unmount();
  const switchedClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  api.get.mockReset();
  api.update.mockReset();
  const switchedGets: Array<(value: OnboardingResult) => void> = [];
  api.get.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        switchedGets.push(resolve);
      })
  );
  api.update.mockResolvedValue({ replay_app: null, completed_missions: [] });

  const switchedView = render(
    tree(switchedClient, 'route-a', { actorId: 'actor-a', withSettings: false })
  );
  await waitFor(() => expect(switchedGets).toHaveLength(1));
  dispatchReplay('synthetic-app');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));

  switchedView.rerender(
    tree(switchedClient, 'route-a', { actorId: 'actor-b', withSettings: false })
  );
  for (const resolve of switchedGets) {
    resolve({ replay_app: null, completed_missions: ['existing-mission'] });
  }
  await new Promise((r) => setTimeout(r, 30));
  expect(api.update).not.toHaveBeenCalled();
});

it.each(['close', 'done'] as const)(
  'failed Settings save for A never lets local %s clear persisted replay B',
  async (action) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-b',
      completed_missions: ['prior'],
    });
    client.setQueryData(key, server.read());
    hostApp.slug = 'app-a';

    const overlayPayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        return Promise.reject(new Error('save failed'));
      }
      overlayPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

    render(tree(client, 'route-one'));
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await screen.findByRole('dialog');

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
      await new Promise((r) => setTimeout(r, 25));
      expect(overlayPayloads).toHaveLength(0);
      expect(server.read()).toEqual({
        replay_app: 'app-b',
        completed_missions: ['prior'],
      });
      expect(client.getQueryData(key)).toEqual({
        replay_app: 'app-b',
        completed_missions: ['prior'],
      });
      return;
    }

    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(overlayPayloads).toHaveLength(1));

    expect(overlayPayloads[0]).toEqual({
      completed_missions: ['prior', 'app-a:complete'],
    });
    expect(overlayPayloads[0]).not.toHaveProperty('replay_app');
    expect(server.read()).toEqual({
      replay_app: 'app-b',
      completed_missions: ['prior', 'app-a:complete'],
    });
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-b',
      completed_missions: ['prior', 'app-a:complete'],
    });
  }
);

it.each(['before-done', 'during-done'] as const)(
  'failed Settings replay preserves stale refresh GET (%s) so Done keeps extra server missions',
  async (timing) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra'],
    });
    client.setQueryData(
      key,
      { replay_app: 'app-b', completed_missions: ['prior'] },
      { updatedAt: Date.now() - 31 * 60_000 }
    );
    hostApp.slug = 'app-a';

    let resolveGet: ((value: OnboardingResult) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise<OnboardingResult>((resolve) => {
          resolveGet = resolve;
        })
    );
    const overlayPayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        return Promise.reject(new Error('save failed'));
      }
      overlayPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

    render(tree(client, 'route-one'));
    await waitFor(() => expect(resolveGet).toBeDefined());
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');

    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await screen.findByRole('dialog');
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');

    if (timing === 'before-done') {
      resolveGet?.(server.read());
      await waitFor(() =>
        expect(client.getQueryData(key)).toEqual({
          replay_app: 'app-b',
          completed_missions: ['prior', 'extra'],
        })
      );
    }

    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));

    if (timing === 'during-done') {
      await new Promise((r) => setTimeout(r, 25));
      expect(overlayPayloads).toHaveLength(0);
      resolveGet?.(server.read());
    }

    await waitFor(() => expect(overlayPayloads).toHaveLength(1));
    expect(overlayPayloads[0]).toEqual({
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    });
    expect(overlayPayloads[0]).not.toHaveProperty('replay_app');
    const expected: OnboardingResult = {
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(server.read()).toEqual(expected);
    expect(client.getQueryData(key)).toEqual(expected);
  }
);

it('failed Settings replay with stale cache and failing recovery GET performs zero destructive writes on Done', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-b', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );
  hostApp.slug = 'app-a';

  api.get.mockRejectedValue(new Error('read failed'));
  const overlayPayloads: ConnectedOnboardingUpdate[] = [];
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    if (payload.dismissed_at === null) {
      return Promise.reject(new Error('save failed'));
    }
    overlayPayloads.push(payload);
    return Promise.resolve(server.apply(payload));
  });

  render(tree(client, 'route-one'));
  await waitFor(() => expect(api.get).toHaveBeenCalled());

  fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
  await screen.findByRole('dialog');

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 30));

  expect(overlayPayloads).toHaveLength(0);
  expect(server.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior', 'extra'],
  });
});

it.each(['close', 'done'] as const)(
  'Restart journey serializes behind %s and Replay A and keeps reset row on delayed response',
  async (action) => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign,
        host: 'localhost:7809',
        origin: 'http://localhost:7809',
        pathname: '/',
      },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });
    client.setQueryData(key, server.read());
    hostApp.slug = 'app-a';
    api.get.mockImplementation(async () => server.read());

    let commitOverlay: (() => void) | undefined;
    let commitReplay: (() => void) | undefined;
    let releaseRestartResponse: (() => void) | undefined;
    const order: string[] = [];

    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.journey_revision === 2) {
        order.push('restart');
        const resetRow = server.apply(payload);
        return new Promise<OnboardingResult>((resolve) => {
          releaseRestartResponse = () => resolve(resetRow);
        });
      }
      if (payload.dismissed_at === null) {
        order.push('replay');
        return new Promise<OnboardingResult>((resolve) => {
          commitReplay = () => resolve(server.apply(payload));
        });
      }
      order.push(action);
      return new Promise<OnboardingResult>((resolve) => {
        commitOverlay = () => resolve(server.apply(payload));
      });
    });

    render(
      <QueryClientProvider client={client}>
        <WorkspaceVisibilityProvider actorId="actor-a">
          <OnboardingSettingsPanel />
          <OnboardingSettingsPanel />
          <AppGuideOverlay key="route-one" />
        </WorkspaceVisibilityProvider>
      </QueryClientProvider>
    );
    await screen.findByRole('dialog');

    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    await waitFor(() => expect(commitOverlay).toBeDefined());

    const replayButtons = screen.getAllByRole('button', { name: 'replay_app' });
    const restartButtons = screen.getAllByRole('button', {
      name: 'restart_journey',
    });
    const firstReplay = replayButtons[0] as HTMLButtonElement;
    const firstRestart = restartButtons[0] as HTMLButtonElement;
    const secondRestart = restartButtons[1] as HTMLButtonElement;
    fireEvent.click(firstReplay);
    await waitFor(() => expect(firstRestart.disabled).toBe(true));
    expect(firstReplay.disabled).toBe(true);

    fireEvent.click(secondRestart);
    await new Promise((r) => setTimeout(r, 25));
    expect(order).toEqual([action]);

    commitOverlay?.();
    await waitFor(() => expect(commitReplay).toBeDefined());
    expect(order).toEqual([action, 'replay']);

    commitReplay?.();
    await waitFor(() => expect(releaseRestartResponse).toBeDefined());
    expect(order).toEqual([action, 'replay', 'restart']);
    expect(assign).not.toHaveBeenCalled();

    releaseRestartResponse?.();
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const expectedReset: OnboardingResult = {
      replay_app: null,
      completed_missions: [],
    };
    expect(server.read()).toEqual(expectedReset);
    expect(await api.get()).toEqual(expectedReset);
    expect(client.getQueryData(key)).toEqual(expectedReset);
  }
);

it('actor replacement suppresses Restart journey navigation and cache write', async () => {
  const assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      assign,
      host: 'localhost:7809',
      origin: 'http://localhost:7809',
      pathname: '/',
    },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  let resolveRestart: ((value: OnboardingResult) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolveRestart = resolve;
      })
  );

  const view = render(tree(client, null, { actorId: 'actor-a' }));
  fireEvent.click(screen.getByRole('button', { name: 'restart_journey' }));
  await waitFor(() => expect(resolveRestart).toBeDefined());

  view.rerender(tree(client, null, { actorId: 'actor-b' }));
  resolveRestart?.({ replay_app: null, completed_missions: [] });
  await new Promise((r) => setTimeout(r, 25));

  expect(assign).not.toHaveBeenCalled();
  const keyA = ['connected-onboarding', 'actor-a'];
  const keyB = ['connected-onboarding', 'actor-b'];
  expect(client.getQueryData(keyA)).toBeUndefined();
  expect(client.getQueryData(keyB)).toBeUndefined();
});
