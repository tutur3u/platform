// Verifies failed-PATCH reconciliation on lost ACK, failure-path invalidation
// preservation across cache count changes (overlay and Settings), replacement
// Query instance rejection on colliding counts, and synchronous optimistic
// notification fencing before PATCH dispatch.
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

it.each(['committed', 'uncommitted', 'reconcile-fail'] as const)(
  'failed Done requires reconciliation before queued Done B writes (%s)',
  async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: 'app-a',
      completed_missions: ['base'],
    });

    let reconcileReads = 0;
    api.get.mockResolvedValueOnce(server.read()).mockImplementation(() => {
      reconcileReads += 1;
      if (mode === 'reconcile-fail') {
        return Promise.reject(new Error('reconcile failed'));
      }
      return Promise.resolve(server.read());
    });

    let rejectPatch1: ((err: Error) => void) | undefined;
    const patchPayloads: ConnectedOnboardingUpdate[] = [];
    api.update
      .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        if (mode !== 'uncommitted') {
          server.apply(payload);
        }
        return new Promise<OnboardingResult>((_resolve, reject) => {
          rejectPatch1 = reject;
        });
      })
      .mockImplementation((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        return Promise.resolve(server.apply(payload));
      });

    const view = render(tree(client, `lost-ack-${mode}-1`));
    await screen.findByRole('dialog');
    completeOpenGuide();
    await waitFor(() => expect(rejectPatch1).toBeDefined());

    hostApp.slug = 'app-b';
    view.rerender(tree(client, `lost-ack-${mode}-2`));
    dispatchReplay('app-b');
    await screen.findByRole('dialog');
    completeOpenGuide();
    expect(patchPayloads).toHaveLength(1);

    rejectPatch1?.(new Error('response dropped'));

    if (mode === 'reconcile-fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(reconcileReads).toBe(1);
      expect(patchPayloads).toHaveLength(1);
      expect(server.read()).toEqual({
        replay_app: null,
        completed_missions: ['base', 'app-a:complete'],
      });
      return;
    }

    await waitFor(() => expect(patchPayloads).toHaveLength(2));
    expect(reconcileReads).toBe(1);
    const expected =
      mode === 'committed'
        ? {
            replay_app: null,
            completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
          }
        : {
            replay_app: 'app-a',
            completed_missions: ['base', 'app-b:complete'],
          };
    expect(patchPayloads[1]?.completed_missions).toEqual(
      expected.completed_missions
    );
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'overlay Close failure retains external write while preserving observed invalidation (%s)',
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

    let recoveryReads = 0;
    api.get.mockImplementation(() => {
      recoveryReads += 1;
      if (outcome === 'fail') {
        return Promise.reject(new Error('recovery failed'));
      }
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

    render(tree(client, `overlay-fail-diverge-${outcome}`));
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByText('close'));
    await waitFor(() => expect(rejectClose).toBeDefined());

    // Server advances and invalidates, then a delayed old snapshot writes idle.
    server.replace({
      replay_app: 'app-a',
      completed_missions: ['prior', 'extra'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    const delayedOld = {
      replay_app: 'app-a',
      completed_missions: ['prior'],
    };
    client.setQueryData(key, delayedOld);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    rejectClose?.(new Error('close failed'));
    await waitFor(() =>
      expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    );
    expect(client.getQueryData(key)).toEqual(delayedOld);

    await screen.findByRole('dialog');
    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBe(1);
      expect(patchPayloads).toHaveLength(0);
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(patchPayloads).toHaveLength(1));
    expect(recoveryReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(patchPayloads[0]).toEqual(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'rejected Settings replay preserves observed invalidation even after delayed cache write (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const server = createStatefulServer({
      replay_app: null,
      completed_missions: ['prior'],
    });
    client.setQueryData(key, server.read());

    let recoveryReads = 0;
    api.get.mockImplementation(() => {
      recoveryReads += 1;
      if (outcome === 'fail') {
        return Promise.reject(new Error('recovery failed'));
      }
      return Promise.resolve(server.read());
    });

    let rejectReplay: ((err: Error) => void) | undefined;
    const overlayPayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      if (payload.dismissed_at === null) {
        return new Promise<OnboardingResult>((_resolve, reject) => {
          rejectReplay = reject;
        });
      }
      overlayPayloads.push(payload);
      return Promise.resolve(server.apply(payload));
    });

    render(tree(client, `settings-fail-diverge-${outcome}`, true));
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(rejectReplay).toBeDefined());

    // Server adds extra and invalidates; delayed old snapshot clears flag and bumps count.
    server.replace({
      replay_app: null,
      completed_missions: ['prior', 'extra'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });
    client.setQueryData(key, {
      replay_app: null,
      completed_missions: ['prior'],
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    rejectReplay?.(new Error('replay save failed'));
    await screen.findByRole('dialog');
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBe(1);
      expect(overlayPayloads).toHaveLength(0);
      expect(server.read()).toEqual({
        replay_app: null,
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(overlayPayloads).toHaveLength(1));
    expect(recoveryReads).toBe(1);
    expect(overlayPayloads[0]).toEqual({
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    });
    expect(overlayPayloads[0]).not.toHaveProperty('replay_app');
    const expected = {
      replay_app: null,
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['ok', 'fail'] as const)(
  'recovery rejects replacement Query instance recreated at equal dataUpdateCount (%s)',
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
    let followupReads = 0;
    api.get
      .mockResolvedValueOnce(server.read())
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingResult>((resolve) => {
            resolveFirstRecovery = resolve;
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

    render(tree(client, `replace-query-${outcome}`));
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
            const oldRow: OnboardingResult = {
              replay_app: 'app-a',
              completed_missions: ['base'],
            };
            client.removeQueries({ queryKey: key, exact: true });
            client.setQueryData(key, oldRow);
            client.setQueryData(key, oldRow);
          });
        });
      }
    });

    server.replace({
      replay_app: 'app-a',
      completed_missions: ['base', 'ext'],
    });
    resolveFirstRecovery?.(server.read());

    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(followupReads).toBeGreaterThanOrEqual(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(followupReads).toBe(1);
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
  'synchronous invalidation inside optimistic setQueryData blocks stale first PATCH (%s)',
  async (outcome) => {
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
      if (outcome === 'fail') {
        return Promise.reject(new Error('recovery failed'));
      }
      return Promise.resolve(server.read());
    });
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
      Promise.resolve(server.apply(payload))
    );

    render(tree(client, `optimistic-inval-${outcome}`));
    await screen.findByRole('dialog');
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        event.action.manual
      ) {
        unsubscribe();
        server.replace({
          replay_app: 'app-a',
          completed_missions: ['base', 'ext'],
        });
        void client.invalidateQueries({
          queryKey: key,
          exact: true,
          refetchType: 'none',
        });
      }
    });

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBe(1);
      expect(api.update).not.toHaveBeenCalled();
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['base', 'ext'],
      });
      return;
    }

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(recoveryReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['base', 'ext', 'app-a:complete'],
    };
    expect(api.update).toHaveBeenCalledWith(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);
