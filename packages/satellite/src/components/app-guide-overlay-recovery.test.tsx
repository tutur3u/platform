// Verifies stale persisted Close recovery, pre-recovery newer same-app replay
// preservation across invalidation, and zero-timestamp rollback fidelity.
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

function dispatchReplay(appSlug: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent('tuturuuu:onboarding-replay', { detail: { appSlug } })
    );
  });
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

it('stale persisted Close preserves a different server replay B without writing', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-b',
    completed_missions: ['prior'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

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
  await waitFor(() => expect(resolveGet).toBeDefined());

  fireEvent.click(screen.getByText('close'));
  await new Promise((r) => setTimeout(r, 25));
  expect(api.update).not.toHaveBeenCalled();

  resolveGet?.(server.read());
  await new Promise((r) => setTimeout(r, 30));

  expect(api.update).not.toHaveBeenCalled();
  expect(server.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior'],
  });
  expect(client.getQueryData(key)).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior'],
  });
});

it('stale persisted Close clears a matching server replay A after verifying freshness', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-a',
    completed_missions: ['prior'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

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
  await waitFor(() => expect(resolveGet).toBeDefined());

  fireEvent.click(screen.getByText('close'));
  await new Promise((r) => setTimeout(r, 25));
  expect(api.update).not.toHaveBeenCalled();

  resolveGet?.(server.read());
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());

  expect(api.update).toHaveBeenCalledWith({ replay_app: null });
  expect(server.read()).toEqual({
    replay_app: null,
    completed_missions: ['prior'],
  });
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['prior'],
  });
});

it('stale persisted Close performs zero writes when recovery GET fails', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const server = createStatefulServer({
    replay_app: 'app-b',
    completed_missions: ['prior'],
  });
  client.setQueryData(
    key,
    { replay_app: 'app-a', completed_missions: ['prior'] },
    { updatedAt: Date.now() - 31 * 60_000 }
  );

  api.get.mockRejectedValue(new Error('read failed'));
  api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
    Promise.resolve(server.apply(payload))
  );

  render(tree(client, 'route-one'));
  await screen.findByRole('dialog');
  await waitFor(() => expect(api.get).toHaveBeenCalled());

  fireEvent.click(screen.getByText('close'));
  await new Promise((r) => setTimeout(r, 30));

  expect(api.update).not.toHaveBeenCalled();
  expect(server.read()).toEqual({
    replay_app: 'app-b',
    completed_missions: ['prior'],
  });
});

it('invalidated queued Done preserves a newer same-app replay written before recovery', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  const laterReplay: OnboardingResult = {
    replay_app: 'app-a',
    completed_missions: ['base', 'ext'],
  };
  api.get
    .mockResolvedValueOnce({
      replay_app: 'app-a',
      completed_missions: ['base'],
    })
    .mockResolvedValue(laterReplay);

  const resolvers: Array<(value: OnboardingResult) => void> = [];
  api.update.mockImplementation(
    () =>
      new Promise<OnboardingResult>((resolve) => {
        resolvers.push(resolve);
      })
  );

  const view = render(tree(client, 'guide-1'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolvers).toHaveLength(1));

  // Remount and queue a second Done for the same app while PATCH 1 is pending.
  view.rerender(tree(client, 'guide-2'));
  dispatchReplay('app-a');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(resolvers).toHaveLength(1);

  // Newer repeated A lands in cache and the query is invalidated without refetch.
  client.setQueryData(key, laterReplay);
  await client.invalidateQueries({
    queryKey: key,
    exact: true,
    refetchType: 'none',
  });

  // Release PATCH 1; queued Done recovers via GET and must keep newer replay A.
  resolvers[0]?.({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete'],
  });
  await waitFor(() => expect(resolvers).toHaveLength(2));

  const secondPayload = api.update.mock.calls[1]?.[0];
  expect(secondPayload).toEqual({
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });
  expect(secondPayload).not.toHaveProperty('replay_app');

  resolvers[1]?.({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });
  await new Promise((r) => setTimeout(r, 25));
  expect(client.getQueryData(key)).toEqual({
    replay_app: 'app-a',
    completed_missions: ['base', 'ext', 'app-a:complete'],
  });
});

it('rollback preserves an explicit zero updatedAt timestamp instead of stamping now', async () => {
  const realNow = Date.now.bind(Date);
  const startMs = realNow();
  const nowSpy = vi
    .spyOn(Date, 'now')
    .mockImplementation(() => 1_000 + (realNow() - startMs));
  try {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    client.setQueryData(
      key,
      { replay_app: 'app-a', completed_missions: ['prior'] },
      { updatedAt: 0 }
    );

    let rejectClose: ((err: Error) => void) | undefined;
    api.update.mockImplementationOnce(
      () =>
        new Promise<OnboardingResult>((_resolve, reject) => {
          rejectClose = reject;
        })
    );

    render(tree(client, 'route-one'));
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByText('close'));
    await waitFor(() => expect(rejectClose).toBeDefined());
    expect(client.getQueryData(key)).toEqual({
      replay_app: null,
      completed_missions: ['prior'],
    });

    rejectClose?.(new Error('close failed'));
    await waitFor(() =>
      expect(client.getQueryData(key)).toEqual({
        replay_app: 'app-a',
        completed_missions: ['prior'],
      })
    );
    expect(client.getQueryState(key)?.dataUpdatedAt).toBe(0);
  } finally {
    nowSpy.mockRestore();
  }
});
