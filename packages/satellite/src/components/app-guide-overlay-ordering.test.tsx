// Verifies invalidated-start refresh suspicion, default cancelQueries revert
// suspicion, overlay cache-divergence reconciliation across both server commit
// orders, Settings in-window invalidation preservation, and post-recovery
// microtask invalidation rechecking.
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

function completeOpenGuide() {
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('next'));
  fireEvent.click(screen.getByText('done'));
}

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
  hostApp.slug = 'app-a';
});
afterEach(cleanup);

it.each(['ok', 'fail'] as const)(
  'refresh starting invalidated carries uncertainty through settlement (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    let resolveRefetch: ((value: OnboardingResult) => void) | undefined;
    let followupReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveRefetch = resolve;
          })
      )
      .mockImplementation(() => {
        followupReads += 1;
        if (outcome === 'fail') {
          return Promise.reject(new Error('followup failed'));
        }
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `inval-start-${outcome}`));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);

    const refetch = client.refetchQueries({ queryKey: key, exact: true });
    await waitFor(() => expect(resolveRefetch).toBeDefined());

    // Second invalidation is silent while isInvalidated is already true.
    server.replace({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    resolveRefetch?.({ replay_app: 'app-a', completed_missions: ['base'] });
    await refetch;
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 30));
      expect(followupReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(followupReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    };
    expect(api.update).toHaveBeenCalledWith(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'default cancelQueries revert after observed invalidation forces follow-up (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['prior'],
    });
    client.setQueryData(key, server.read());

    let pendingStarted = false;
    let followupReads = 0;
    api.get
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>(() => {
            pendingStarted = true;
          })
      )
      .mockImplementation(() => {
        followupReads += 1;
        if (outcome === 'fail') {
          return Promise.reject(new Error('followup failed'));
        }
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `revert-cancel-${outcome}`));
    await screen.findByRole('dialog');

    void client.refetchQueries({ queryKey: key, exact: true });
    await waitFor(() => expect(pendingStarted).toBe(true));

    server.replace({
      replay_app: 'app-a',
      completed_missions: ['prior', 'extra'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    await client.cancelQueries({ queryKey: key, exact: true });
    await waitFor(() =>
      expect(client.getQueryState(key)?.fetchStatus).toBe('idle')
    );
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 30));
      expect(followupReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(followupReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(api.update).toHaveBeenCalledWith(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each([
  'write-before-commit',
  'commit-before-write',
  'recovery-fail',
] as const)(
  'overlay PATCH preserves external cache write and revalidates across server commit order (%s)',
  async (mode) => {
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
      if (mode === 'recovery-fail') {
        return Promise.reject(new Error('recovery failed'));
      }
      return Promise.resolve(server.read());
    });

    let commitPatch1: (() => void) | undefined;
    let firstPayload: ConnectedOnboardingUpdate | undefined;
    const patchPayloads: ConnectedOnboardingUpdate[] = [];
    api.update
      .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        firstPayload = payload;
        return new Promise<OnboardingResult>((resolve) => {
          commitPatch1 = () => {
            if (mode === 'commit-before-write') {
              resolve({
                replay_app: null,
                completed_missions: ['base', 'app-a:complete'],
              });
              return;
            }
            resolve(server.apply(payload));
          };
        });
      })
      .mockImplementation((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        return Promise.resolve(server.apply(payload));
      });

    const view = render(tree(client, `diverge-${mode}-1`));
    await screen.findByRole('dialog');
    completeOpenGuide();
    await waitFor(() => expect(commitPatch1).toBeDefined());

    hostApp.slug = 'app-b';
    view.rerender(tree(client, `diverge-${mode}-2`));
    dispatchReplay('app-b');
    await screen.findByRole('dialog');
    completeOpenGuide();
    expect(patchPayloads).toHaveLength(1);

    if (mode === 'commit-before-write') {
      if (firstPayload) server.apply(firstPayload);
      server.replace({
        replay_app: 'app-c',
        completed_missions: ['base', 'app-a:complete', 'ext'],
      });
      client.setQueryData(key, server.read());
    } else {
      client.setQueryData(key, server.read());
    }
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');

    commitPatch1?.();

    if (mode === 'recovery-fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBe(1);
      expect(patchPayloads).toHaveLength(1);
      expect(server.read()).toEqual({
        replay_app: null,
        completed_missions: ['base', 'app-a:complete'],
      });
      return;
    }

    await waitFor(() => expect(patchPayloads).toHaveLength(2));
    expect(recoveryReads).toBe(1);
    const expected =
      mode === 'commit-before-write'
        ? {
            replay_app: 'app-c',
            completed_missions: [
              'base',
              'app-a:complete',
              'ext',
              'app-b:complete',
            ],
          }
        : {
            replay_app: null,
            completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
          };
    expect(patchPayloads[1]).toEqual({
      completed_missions: expected.completed_missions,
    });
    expect(patchPayloads[1]).not.toHaveProperty('replay_app');
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'Settings cancellation cannot hide an in-window invalidation (%s)',
  async (outcome) => {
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
      if (outcome === 'fail') {
        return Promise.reject(new Error('recovery failed'));
      }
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

    render(tree(client, `settings-inwindow-${outcome}`, true));
    await waitFor(() => expect(api.get).toHaveBeenCalledOnce());
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');

    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(deliverSettingsAck).toBeDefined());

    void client.refetchQueries({ queryKey: key, exact: true });
    await waitFor(() =>
      expect(client.getQueryState(key)?.fetchStatus).toBe('fetching')
    );

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'error'
      ) {
        unsubscribe();
        server.replace({
          replay_app: 'app-a',
          completed_missions: ['prior', 'extra'],
        });
        void client.invalidateQueries({
          queryKey: key,
          exact: true,
          refetchType: 'none',
        });
      }
    });

    deliverSettingsAck?.();
    await screen.findByRole('dialog');
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBeGreaterThanOrEqual(1);
      expect(api.update).toHaveBeenCalledOnce();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(recoveryReads).toBeGreaterThanOrEqual(1);
    const expected = {
      replay_app: null,
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(api.update.mock.calls[1]?.[0]).toEqual(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'microtask invalidation between recovery return and dispatch revalidates (%s)',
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
    let retryReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
          })
      )
      .mockImplementation(() => {
        retryReads += 1;
        if (outcome === 'fail') {
          return Promise.reject(new Error('retry failed'));
        }
        return Promise.resolve(server.read());
      });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `microtask-inval-${outcome}`));
    await screen.findByRole('dialog');

    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    completeOpenGuide();
    await waitFor(() => expect(resolveFirstRecovery).toBeDefined());

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        !event.action.manual
      ) {
        unsubscribe();
        queueMicrotask(() => {
          queueMicrotask(() => {
            server.replace({
              replay_app: 'app-a',
              completed_missions: ['base', 'ext'],
            });
            void client.invalidateQueries({
              queryKey: key,
              exact: true,
              refetchType: 'none',
            });
          });
        });
      }
    });

    resolveFirstRecovery?.({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(retryReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(retryReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    };
    expect(api.update).toHaveBeenCalledWith(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);
