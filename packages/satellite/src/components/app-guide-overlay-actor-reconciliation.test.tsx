// Verifies actor-level reconciliation persists across nested writes during
// overlay and Settings ACK publication, query removal and reseeding during or
// after lost-ACK rollback (with logout cleanup), and delayed snapshots that
// clear Settings failure invalidation.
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

function tree(
  client: QueryClient,
  key: string,
  withSettings = false,
  actorId = 'actor-a'
) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId={actorId}>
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
  'nested write during overlay ACK publication forces queued Done B to reconcile (%s)',
  async (outcome) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const oldRow: OnboardingResult = {
      replay_app: 'app-a',
      completed_missions: ['base'],
    };
    const server = createStatefulServer(oldRow);

    let recoveryReads = 0;
    api.get.mockResolvedValueOnce(server.read()).mockImplementation(() => {
      recoveryReads += 1;
      if (outcome === 'fail') {
        return Promise.reject(new Error('recovery failed'));
      }
      return Promise.resolve(server.read());
    });

    let commitPatch1: (() => void) | undefined;
    const patchPayloads: ConnectedOnboardingUpdate[] = [];
    api.update
      .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        return new Promise<OnboardingResult>((resolve) => {
          commitPatch1 = () => resolve(server.apply(payload));
        });
      })
      .mockImplementation((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        return Promise.resolve(server.apply(payload));
      });

    const view = render(tree(client, `ack-nested-${outcome}-1`));
    await screen.findByRole('dialog');
    completeOpenGuide();
    await waitFor(() => expect(commitPatch1).toBeDefined());

    hostApp.slug = 'app-b';
    view.rerender(tree(client, `ack-nested-${outcome}-2`));
    dispatchReplay('app-b');
    await screen.findByRole('dialog');
    completeOpenGuide();
    expect(patchPayloads).toHaveLength(1);

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        event.action.manual
      ) {
        unsubscribe();
        void client.invalidateQueries({
          queryKey: key,
          exact: true,
          refetchType: 'none',
        });
        client.setQueryData(key, oldRow);
      }
    });

    commitPatch1?.();

    if (outcome === 'fail') {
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
    const expected = {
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
  'nested manual write during Settings ACK forces Done recovery without invalidation (%s)',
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
    const overlayPayloads: ConnectedOnboardingUpdate[] = [];
    api.update.mockImplementation((payload: ConnectedOnboardingUpdate) => {
      const applied = server.apply(payload);
      if (payload.dismissed_at === null) {
        return new Promise<OnboardingResult>((resolve) => {
          deliverSettingsAck = () => resolve(applied);
        });
      }
      overlayPayloads.push(payload);
      return Promise.resolve(applied);
    });

    render(tree(client, `settings-ack-nested-${outcome}`, true));
    await waitFor(() => expect(api.get).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(deliverSettingsAck).toBeDefined());

    server.replace({
      replay_app: 'app-a',
      completed_missions: ['prior', 'extra'],
    });
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query.queryKey[0] === 'connected-onboarding' &&
        event.type === 'updated' &&
        event.action.type === 'success' &&
        event.action.manual
      ) {
        unsubscribe();
        client.setQueryData(key, {
          replay_app: 'app-a',
          completed_missions: ['prior'],
        });
      }
    });

    deliverSettingsAck?.();
    await screen.findByRole('dialog');

    completeOpenGuide();
    if (outcome === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(recoveryReads).toBe(1);
      expect(overlayPayloads).toHaveLength(0);
      expect(server.read()).toEqual({
        replay_app: 'app-a',
        completed_missions: ['prior', 'extra'],
      });
      return;
    }

    await waitFor(() => expect(overlayPayloads).toHaveLength(1));
    expect(recoveryReads).toBe(1);
    const expected = {
      replay_app: null,
      completed_missions: ['prior', 'extra', 'app-a:complete'],
    };
    expect(overlayPayloads[0]).toEqual(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['during-rollback', 'before-done', 'fail'] as const)(
  'query replacement after lost-ACK rollback preserves actor reconciliation requirement (%s)',
  async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const oldRow: OnboardingResult = {
      replay_app: 'app-a',
      completed_missions: ['base'],
    };
    const server = createStatefulServer(oldRow);

    let reconcileReads = 0;
    api.get.mockResolvedValueOnce(server.read()).mockImplementation(() => {
      reconcileReads += 1;
      if (mode === 'fail') {
        return Promise.reject(new Error('reconcile failed'));
      }
      return Promise.resolve(server.read());
    });

    let rejectPatch1: ((err: Error) => void) | undefined;
    const patchPayloads: ConnectedOnboardingUpdate[] = [];
    api.update
      .mockImplementationOnce((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        server.apply(payload);
        return new Promise<OnboardingResult>((_resolve, reject) => {
          rejectPatch1 = reject;
        });
      })
      .mockImplementation((payload: ConnectedOnboardingUpdate) => {
        patchPayloads.push(payload);
        return Promise.resolve(server.apply(payload));
      });

    const view = render(tree(client, `replace-rollback-${mode}-1`));
    await screen.findByRole('dialog');
    completeOpenGuide();
    await waitFor(() => expect(rejectPatch1).toBeDefined());

    if (mode === 'during-rollback') {
      hostApp.slug = 'app-b';
      view.rerender(tree(client, `replace-rollback-${mode}-2`));
      dispatchReplay('app-b');
      await screen.findByRole('dialog');
      completeOpenGuide();
      expect(patchPayloads).toHaveLength(1);

      const unsubscribe = client.getQueryCache().subscribe((event) => {
        if (
          event.query.queryKey[0] === 'connected-onboarding' &&
          event.type === 'updated' &&
          event.action.type === 'success' &&
          event.action.manual
        ) {
          unsubscribe();
          client.removeQueries({ queryKey: key, exact: true });
          client.setQueryData(key, oldRow);
        }
      });
      rejectPatch1?.(new Error('response dropped'));
    } else {
      rejectPatch1?.(new Error('response dropped'));
      await waitFor(() => expect(client.getQueryData(key)).toEqual(oldRow));

      // Remove and reseed fresh cache while actor stays mounted, before Done B.
      client.removeQueries({ queryKey: key, exact: true });
      client.setQueryData(key, oldRow);
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);

      hostApp.slug = 'app-b';
      view.rerender(tree(client, `replace-rollback-${mode}-2`));
      dispatchReplay('app-b');
      await screen.findByRole('dialog');
      completeOpenGuide();
    }

    if (mode === 'fail') {
      await new Promise((r) => setTimeout(r, 35));
      expect(reconcileReads).toBeGreaterThanOrEqual(1);
      expect(patchPayloads).toHaveLength(1);
      expect(server.read()).toEqual({
        replay_app: null,
        completed_missions: ['base', 'app-a:complete'],
      });

      // Logout clears still-active actor uncertainty so fresh re-login does not refetch.
      view.unmount();
      const freshRow: OnboardingResult = {
        replay_app: 'app-a',
        completed_missions: ['clean'],
      };
      const reloginServer = createStatefulServer(freshRow);
      api.get.mockReset();
      api.update.mockReset();
      api.update.mockImplementation((payload: ConnectedOnboardingUpdate) =>
        Promise.resolve(reloginServer.apply(payload))
      );
      hostApp.slug = 'app-a';
      client.setQueryData(key, freshRow);
      render(tree(client, `relogin-${mode}`));
      await screen.findByRole('dialog');
      completeOpenGuide();
      await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
      expect(api.get).not.toHaveBeenCalled();
      return;
    }

    await waitFor(() => expect(patchPayloads).toHaveLength(2));
    expect(reconcileReads).toBeGreaterThanOrEqual(1);
    const expected = {
      replay_app: null,
      completed_missions: ['base', 'app-a:complete', 'app-b:complete'],
    };
    expect(patchPayloads[1]).toEqual(expected);
    expect(server.read()).toEqual(expected);
    await waitFor(() => expect(client.getQueryData(key)).toEqual(expected));
  }
);

it.each(['nested-ok', 'nested-fail', 'post-ok', 'post-fail'] as const)(
  'delayed snapshot clearing Settings failure invalidation still forces Done recovery (%s)',
  async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const delayedOld: OnboardingResult = {
      replay_app: null,
      completed_missions: ['prior'],
    };
    const server = createStatefulServer(delayedOld);
    client.setQueryData(key, server.read());

    let recoveryReads = 0;
    api.get.mockImplementation(() => {
      recoveryReads += 1;
      if (mode.endsWith('fail')) {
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

    render(tree(client, `settings-persist-${mode}`, true));
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(rejectReplay).toBeDefined());

    server.replace({
      replay_app: null,
      completed_missions: ['prior', 'extra'],
    });
    await client.invalidateQueries({
      queryKey: key,
      exact: true,
      refetchType: 'none',
    });

    if (mode.startsWith('nested')) {
      client.setQueryData(key, delayedOld);
      const unsubscribe = client.getQueryCache().subscribe((event) => {
        if (
          event.query.queryKey[0] === 'connected-onboarding' &&
          event.type === 'updated' &&
          event.action.type === 'invalidate'
        ) {
          unsubscribe();
          client.setQueryData(key, delayedOld);
        }
      });
      rejectReplay?.(new Error('replay save failed'));
      await screen.findByRole('dialog');
    } else {
      rejectReplay?.(new Error('replay save failed'));
      await screen.findByRole('dialog');
      client.setQueryData(key, delayedOld);
    }

    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(client.getQueryData(key)).toEqual(delayedOld);

    completeOpenGuide();
    if (mode.endsWith('fail')) {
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
