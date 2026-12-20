// Verifies AppGuideOverlay builds payloads from the latest same-actor cache
// snapshot, serializes overlapping per-actor updates across remounts, and
// restores confirmed cache state when overlapping PATCHes fail in either order.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppGuideOverlay } from './app-guide-overlay';

const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
const hostApp = vi.hoisted(() => ({ slug: 'synthetic-app' }));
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
  hostApp.slug = 'synthetic-app';
  captured.close = null;
  captured.done = null;
});
afterEach(cleanup);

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

function tree(client: QueryClient, key: string, actorId = 'actor-a') {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId={actorId}>
        <AppGuideOverlay key={key} />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

it('completion builds payload and optimistic cache from latest same-actor cache snapshot', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: ['a'],
  });
  let finish: ((value: OnboardingResult) => void) | undefined;
  api.update.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );

  render(tree(client, 'route-one'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  const done = captured.done;
  expect(done).toBeTypeOf('function');
  if (!done) throw new Error('expected captured done callback');
  const retainedDone = done;

  // Same-actor cache gains mission 'b' after render, before the callback runs.
  client.setQueryData(key, {
    replay_app: 'synthetic-app',
    completed_missions: ['a', 'b'],
  });

  act(() => {
    retainedDone();
  });

  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  expect(api.update).toHaveBeenCalledWith({
    completed_missions: ['a', 'b', 'synthetic-app:complete'],
    replay_app: null,
  });
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['a', 'b', 'synthetic-app:complete'],
  });

  finish?.({
    replay_app: null,
    completed_missions: ['a', 'b', 'synthetic-app:complete'],
  });
  await new Promise((r) => setTimeout(r, 25));
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['a', 'b', 'synthetic-app:complete'],
  });
});

it.each([false, true] as const)(
  'overlapping same-actor completions restore original cache when both fail (reverseOrder=%s)',
  async (reverseOrder) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const initial = {
      replay_app: 'app-a',
      completed_missions: ['base'],
    };
    hostApp.slug = 'app-a';
    api.get.mockResolvedValue(initial);
    const rejectors: Array<(err: Error) => void> = [];
    api.update.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectors.push(reject);
        })
    );

    const view = render(tree(client, 'guide-1'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(rejectors).toHaveLength(1));

    // Mount a second guide for the same actor while the first PATCH is pending.
    hostApp.slug = 'app-b';
    view.rerender(tree(client, 'guide-2'));
    dispatchReplay('app-b');
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));

    if (rejectors.length === 2) {
      const firstIdx = reverseOrder ? 1 : 0;
      const secondIdx = reverseOrder ? 0 : 1;
      rejectors[firstIdx]?.(new Error('first fail'));
      await new Promise((r) => setTimeout(r, 20));
      rejectors[secondIdx]?.(new Error('second fail'));
      await new Promise((r) => setTimeout(r, 20));
    } else {
      expect(rejectors).toHaveLength(1);
      rejectors[0]?.(new Error('first fail'));
      await waitFor(() => expect(rejectors).toHaveLength(2));
      expect(api.update).toHaveBeenNthCalledWith(2, {
        completed_missions: ['base', 'app-b:complete'],
      });
      rejectors[1]?.(new Error('second fail'));
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(client.getQueryData(key)).toEqual(initial);
  }
);

it('overlapping same-actor completions preserve both missions on success and drop queued work after actor switch', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const key = ['connected-onboarding', 'actor-a'];
  hostApp.slug = 'app-a';
  api.get.mockResolvedValue({
    replay_app: 'app-a',
    completed_missions: ['base'],
  });
  const resolvers: Array<(value: OnboardingResult) => void> = [];
  api.update.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolvers.push(resolve);
      })
  );

  const view = render(tree(client, 'guide-1'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  await waitFor(() => expect(resolvers).toHaveLength(1));

  hostApp.slug = 'app-b';
  view.rerender(tree(client, 'guide-2'));
  dispatchReplay('app-b');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
  expect(resolvers).toHaveLength(1);

  resolvers[0]?.({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete'],
  });
  await waitFor(() => expect(resolvers).toHaveLength(2));
  expect(api.update).toHaveBeenNthCalledWith(2, {
    completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
    replay_app: null,
  });

  resolvers[1]?.({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
  });
  await new Promise((r) => setTimeout(r, 25));
  expect(client.getQueryData(key)).toEqual({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
  });

  // Queued update must be dropped without sending if actor switches before drain.
  api.update.mockClear();
  resolvers.length = 0;
  hostApp.slug = 'app-a';
  view.rerender(tree(client, 'guide-3'));
  dispatchReplay('app-a');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(resolvers).toHaveLength(1));

  hostApp.slug = 'app-b';
  view.rerender(tree(client, 'guide-4'));
  dispatchReplay('app-b');
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  expect(api.update).toHaveBeenCalledOnce();

  view.rerender(tree(client, 'guide-4', 'actor-b'));
  resolvers[0]?.({
    replay_app: null,
    completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
  });
  await new Promise((r) => setTimeout(r, 30));
  expect(api.update).toHaveBeenCalledOnce();
});

it.each(['close', 'done'] as const)(
  'queued %s preserves a newer same-actor replay_app written before dispatch',
  async (action) => {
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
    const resolvers: Array<(value: OnboardingResult) => void> = [];
    api.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );

    const view = render(tree(client, 'guide-1'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('next'));
    fireEvent.click(screen.getByText('done'));
    await waitFor(() => expect(resolvers).toHaveLength(1));

    hostApp.slug = 'app-b';
    view.rerender(tree(client, 'guide-2'));
    dispatchReplay('app-b');
    await screen.findByRole('dialog');
    if (action === 'close') {
      fireEvent.click(screen.getByText('close'));
    } else {
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('next'));
      fireEvent.click(screen.getByText('done'));
    }
    expect(resolvers).toHaveLength(1);

    const thirdReplay = {
      replay_app: 'app-c',
      completed_missions: ['base', 'ext'],
    };
    serverRow = thirdReplay;
    client.setQueryData(key, thirdReplay);

    resolvers[0]?.({
      replay_app: null,
      completed_missions: ['base', 'app-a:complete'],
    });

    if (action === 'close') {
      await new Promise((r) => setTimeout(r, 30));
      expect(api.update).toHaveBeenCalledOnce();
      expect(client.getQueryData(key)).toEqual(thirdReplay);
      return;
    }

    await waitFor(() => expect(resolvers).toHaveLength(2));
    const secondPayload = api.update.mock.calls[1]?.[0];
    expect(secondPayload).toEqual({
      completed_missions: ['base', 'ext', 'app-b:complete'],
    });
    expect(secondPayload).not.toHaveProperty('replay_app');
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-c',
      completed_missions: ['base', 'ext', 'app-b:complete'],
    });

    resolvers[1]?.({
      replay_app: 'app-c',
      completed_missions: ['base', 'ext', 'app-b:complete'],
    });
    await new Promise((r) => setTimeout(r, 25));
    expect(client.getQueryData(key)).toEqual({
      replay_app: 'app-c',
      completed_missions: ['base', 'ext', 'app-b:complete'],
    });
  }
);

it.each(['before-patch', 'after-patch'] as const)(
  'cancels in-flight stale GET so pre-PATCH snapshot arriving %s does not undo close settlement',
  async (getArrival) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const staleSnapshot: OnboardingResult = {
      replay_app: 'synthetic-app',
      completed_missions: ['prior'],
    };

    let resolveGet: ((value: OnboardingResult) => void) | undefined;
    let resolvePatch: ((value: OnboardingResult) => void) | undefined;
    api.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        })
    );
    api.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve;
        })
    );

    const view = render(tree(client, 'route-one'));
    await waitFor(() => expect(resolveGet).toBeDefined());
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');
    dispatchReplay('synthetic-app');
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByText('close'));
    await waitFor(() => expect(resolvePatch).toBeDefined());

    const settled: OnboardingResult = {
      replay_app: null,
      completed_missions: ['prior'],
    };
    expect(api.update).toHaveBeenCalledWith({
      replay_app: null,
    });

    if (getArrival === 'before-patch') {
      resolveGet?.(staleSnapshot);
      await new Promise((r) => setTimeout(r, 25));
      resolvePatch?.(settled);
      await new Promise((r) => setTimeout(r, 25));
    } else {
      resolvePatch?.(settled);
      await new Promise((r) => setTimeout(r, 25));
      resolveGet?.(staleSnapshot);
      await new Promise((r) => setTimeout(r, 25));
    }

    view.rerender(tree(client, 'route-two'));
    await new Promise((r) => setTimeout(r, 25));

    expect(api.get).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.getQueryData(key)).toEqual(settled);
  }
);
