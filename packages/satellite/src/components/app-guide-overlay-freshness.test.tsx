// Verifies onboarding freshness invariants: reads started during a failing
// Settings Replay continue fetching instead of stamping stale rows fresh,
// persisted Done fetches a fresh baseline over stale caches, and failed
// optimistic rollbacks preserve the original staleness timestamp.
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

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  hostApp.slug = 'synthetic-app';
});
afterEach(cleanup);

it('refresh mounted during deferred failing Replay fetches server missions instead of stamping stale cache fresh', async () => {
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

  let rejectReplay: ((err: Error) => void) | undefined;
  let resolveGet: ((value: OnboardingResult) => void) | undefined;
  const overlayPayloads: ConnectedOnboardingUpdate[] = [];
  api.get.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolveGet = resolve;
      })
  );
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    if (payload.dismissed_at === null) {
      return new Promise<OnboardingResult>((_resolve, reject) => {
        rejectReplay = reject;
      });
    }
    overlayPayloads.push(payload);
    return Promise.resolve(server.apply(payload));
  });

  const view = render(tree(client, null));
  fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
  await waitFor(() => expect(rejectReplay).toBeDefined());

  view.rerender(tree(client, 'route-one'));
  await waitFor(() =>
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching')
  );
  expect(api.get).not.toHaveBeenCalled();

  rejectReplay?.(new Error('save failed'));
  await screen.findByRole('dialog');
  await waitFor(() => expect(resolveGet).toBeDefined());

  resolveGet?.(server.read());
  await waitFor(() =>
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-b',
      completed_missions: ['prior', 'extra'],
    })
  );

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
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
});

it('refresh mounted during deferred failing Replay with failing GET performs zero Done writes', async () => {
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

  let rejectReplay: ((err: Error) => void) | undefined;
  const overlayPayloads: ConnectedOnboardingUpdate[] = [];
  api.get.mockRejectedValue(new Error('read failed'));
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    if (payload.dismissed_at === null) {
      return new Promise<OnboardingResult>((_resolve, reject) => {
        rejectReplay = reject;
      });
    }
    overlayPayloads.push(payload);
    return Promise.resolve(server.apply(payload));
  });

  const view = render(tree(client, null));
  fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
  await waitFor(() => expect(rejectReplay).toBeDefined());

  view.rerender(tree(client, 'route-one'));
  await waitFor(() =>
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching')
  );

  rejectReplay?.(new Error('save failed'));
  await screen.findByRole('dialog');
  await waitFor(() => expect(api.get).toHaveBeenCalled());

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

it('persisted Done on 31-min stale cache awaits divergent server missions before PATCH', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'synthetic-app',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(
    key,
    { replay_app: 'synthetic-app', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

  let resolveGet: ((value: OnboardingResult) => void) | undefined;
  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.get.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolveGet = resolve;
      })
  );
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    patchPayloads.push(payload);
    return Promise.resolve(server.apply(payload));
  });

  render(tree(client, 'route-one', { withSettings: false }));
  await screen.findByRole('dialog');
  await waitFor(() => expect(resolveGet).toBeDefined());

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 25));
  expect(patchPayloads).toHaveLength(0);

  resolveGet?.(server.read());
  await waitFor(() => expect(patchPayloads).toHaveLength(1));

  expect(patchPayloads[0]).toEqual({
    completed_missions: ['prior', 'extra', 'synthetic-app:complete'],
    replay_app: null,
  });
  const expected: OnboardingResult = {
    replay_app: null,
    completed_missions: ['prior', 'extra', 'synthetic-app:complete'],
  };
  expect(server.read()).toEqual(expected);
  expect(client.getQueryData(key)).toEqual(expected);
});

it('persisted Done on 31-min stale cache performs zero writes when recovery GET fails', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'synthetic-app',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(
    key,
    { replay_app: 'synthetic-app', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

  api.get.mockRejectedValue(new Error('read failed'));
  const patchPayloads: ConnectedOnboardingUpdate[] = [];
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
    patchPayloads.push(payload);
    return Promise.resolve(server.apply(payload));
  });

  render(tree(client, 'route-one', { withSettings: false }));
  await screen.findByRole('dialog');
  await waitFor(() => expect(api.get).toHaveBeenCalled());

  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await new Promise((r) => setTimeout(r, 30));

  expect(patchPayloads).toHaveLength(0);
  expect(server.read()).toEqual({
    replay_app: 'synthetic-app',
    completed_missions: ['prior', 'extra'],
  });
});

it('failed Close rollback preserves original aged updatedAt so subsequent Done still fetches once stale', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const baseNow = Date.now();
  const agedUpdatedAt = baseNow - 25 * 60_000;
  const server = createStatefulServer({
    replay_app: 'synthetic-app',
    completed_missions: ['prior', 'extra'],
  });
  client.setQueryData(
    key,
    { replay_app: 'synthetic-app', completed_missions: ['prior'] },
    { updatedAt: agedUpdatedAt }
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

  render(tree(client, 'route-one', { withSettings: false }));
  await screen.findByRole('dialog');

  // Close fails and rolls back; original aged timestamp must be preserved.
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(rejectClose).toBeDefined());
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['prior'],
  });

  rejectClose?.(new Error('close failed'));
  await waitFor(() =>
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'synthetic-app',
      completed_missions: ['prior'],
    })
  );
  expect(client.getQueryState(key)?.dataUpdatedAt).toBe(agedUpdatedAt);

  // Advance clock by 6 minutes: aged row is now 31 minutes old and stale.
  const realNow = Date.now.bind(Date);
  const nowSpy = vi
    .spyOn(Date, 'now')
    .mockImplementation(() => realNow() + 6 * 60_000);
  try {
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));

    await waitFor(() => expect(patchPayloads).toHaveLength(1));
    expect(getCount).toBe(1);
    expect(patchPayloads[0]).toEqual({
      completed_missions: ['prior', 'extra', 'synthetic-app:complete'],
      replay_app: null,
    });
  } finally {
    nowSpy.mockRestore();
  }
});
