import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceVisibilityProvider } from '../../../../hooks/use-workspace-visibility';
import { OnboardingSettingsPanel } from '../onboarding-settings-panel';

vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi
    .fn()
    .mockResolvedValue({ hiddenWorkspaceIds: [] }),
  updateCurrentUserHiddenWorkspace: vi.fn(),
}));

const updateProgress = vi.fn();

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/internal-api/onboarding', () => ({
  updateConnectedOnboardingProgress: (...args: unknown[]) =>
    updateProgress(...args),
}));

const originalLocation = window.location;

function setLocation(url: string) {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: new URL(url),
  });
}

describe('OnboardingSettingsPanel', () => {
  beforeEach(() => {
    updateProgress.mockReset();
    updateProgress.mockResolvedValue({});
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('replays the guide for the app served on a localhost port', async () => {
    setLocation('http://localhost:7809/en/ws_1/tasks');
    const replay = vi.fn();
    window.addEventListener('tuturuuu:onboarding-replay', replay);

    render(<OnboardingSettingsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));

    await waitFor(() => expect(replay).toHaveBeenCalledTimes(1));
    expect(updateProgress).toHaveBeenCalledWith({
      dismissed_at: null,
      replay_app: 'tasks',
    });
    const replayEvent = replay.mock.calls[0]?.[0] as CustomEvent | undefined;
    expect(replayEvent?.detail).toEqual({ appSlug: 'tasks' });
    window.removeEventListener('tuturuuu:onboarding-replay', replay);
  });

  it('restarts the full journey in the welcome flow without opening an app guide', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign,
        host: 'localhost:7809',
        origin: 'http://localhost:7809',
        pathname: '/en/ws_1/tasks',
      },
    });

    render(<OnboardingSettingsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'restart_journey' }));

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(updateProgress).toHaveBeenCalledWith(
      expect.objectContaining({ dismissed_at: null, replay_app: null })
    );
    const target = String(assign.mock.calls[0]?.[0]);
    expect(target).toContain('/onboarding?replay=1');
    expect(target).not.toContain('guide=platform');
  });

  it('tags guidance feedback with the current app', () => {
    setLocation('http://localhost:7809/en/ws_1/tasks');
    const report = vi.fn();
    window.addEventListener('tuturuuu:report-problem-open-intent', report);

    render(<OnboardingSettingsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'feedback' }));

    const reportEvent = report.mock.calls[0]?.[0] as CustomEvent | undefined;
    expect(reportEvent?.detail).toEqual({ context: 'onboarding:tasks' });
    window.removeEventListener('tuturuuu:report-problem-open-intent', report);
  });

  it('reconciles the acknowledged Settings replay row into actor-scoped cache and guards on active actor', async () => {
    setLocation('http://localhost:7809/en/ws_1/tasks');
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    client.setQueryData(key, {
      replay_app: 'calendar',
      completed_missions: ['prior'],
    });
    const acknowledged = {
      replay_app: 'tasks',
      completed_missions: ['prior', 'calendar:complete'],
    };
    updateProgress.mockResolvedValueOnce(acknowledged);

    const replay = vi.fn();
    window.addEventListener('tuturuuu:onboarding-replay', replay);

    const view = render(
      <QueryClientProvider client={client}>
        <WorkspaceVisibilityProvider actorId="actor-a">
          <OnboardingSettingsPanel />
        </WorkspaceVisibilityProvider>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));

    await waitFor(() => expect(replay).toHaveBeenCalledTimes(1));
    expect(client.getQueryData(key)).toEqual(acknowledged);
    const replayEvent = replay.mock.calls[0]?.[0] as CustomEvent | undefined;
    expect(replayEvent?.detail).toMatchObject({
      appSlug: 'tasks',
      persisted: true,
      replaySeq: 1,
    });

    // Rejected Settings PATCH marks the fallback event as non-persisted and leaves cache untouched.
    updateProgress.mockRejectedValueOnce(new Error('network error'));
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(replay).toHaveBeenCalledTimes(2));
    const failedEvent = replay.mock.calls[1]?.[0] as CustomEvent | undefined;
    expect(failedEvent?.detail).toEqual({ appSlug: 'tasks', persisted: false });
    expect(client.getQueryData(key)).toEqual(acknowledged);

    // If actor unmounts before Settings PATCH resolves, neither cache nor replay event fires.
    let finishLate: ((value: typeof acknowledged) => void) | undefined;
    updateProgress.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishLate = resolve;
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'replay_app' }));
    await waitFor(() => expect(finishLate).toBeDefined());
    view.unmount();
    finishLate?.(acknowledged);
    await new Promise((r) => setTimeout(r, 25));

    expect(replay).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)).toBeUndefined();
    window.removeEventListener('tuturuuu:onboarding-replay', replay);
  });

  it('disables conflicting Settings buttons while pending and reconciles Restart with actor guard', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign,
        host: 'localhost:7809',
        origin: 'http://localhost:7809',
        pathname: '/en/ws_1/tasks',
      },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = ['connected-onboarding', 'actor-a'];
    const resetRow = { replay_app: null, completed_missions: [] };
    let resolveRestart: ((value: typeof resetRow) => void) | undefined;
    updateProgress.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRestart = resolve;
        })
    );

    render(
      <QueryClientProvider client={client}>
        <WorkspaceVisibilityProvider actorId="actor-a">
          <OnboardingSettingsPanel />
        </WorkspaceVisibilityProvider>
      </QueryClientProvider>
    );

    const replayBtn = screen.getByRole('button', { name: 'replay_app' });
    const restartBtn = screen.getByRole('button', { name: 'restart_journey' });
    fireEvent.click(restartBtn);
    await waitFor(() => expect(resolveRestart).toBeDefined());
    expect(replayBtn).toBeDisabled();
    expect(restartBtn).toBeDisabled();

    resolveRestart?.(resetRow);
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(client.getQueryData(key)).toEqual(resetRow);
  });
});
