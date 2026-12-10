import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import {
  REALTIME_VERIFICATION_LOAD_MS,
  resetRealtimeVerificationAvailability,
} from '@tuturuuu/ui/custom/realtime-verification';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DescriptionSyncNotice } from './description-sync-notice';
import { TaskSyncStatus } from './task-sync-status';

// The real verification wrapper and the real Turnstile library; only the
// Cloudflare script and its runtime are fakes.
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}));

const reload = vi.fn();
const slot = window as unknown as Record<string, unknown>;

function BlockedDialog() {
  return (
    <>
      <TaskSyncStatus
        connected={false}
        synced={false}
        connectionState="blocked"
        descriptionFallback
        onRetryConnection={vi.fn()}
        onReload={reload}
      />
      <DescriptionSyncNotice
        allowYjsSync={false}
        isYjsSyncing={false}
        isYjsConnected={false}
        isYjsHydrationFailed={false}
        connectionState="blocked"
        onRetry={vi.fn()}
        onReload={reload}
      />
    </>
  );
}

/** Installs a fake `window.turnstile` and runs the script's onload. */
async function loadWidgetRuntime() {
  const config: { current?: Record<string, unknown> } = {};
  slot.turnstile = {
    render: (_element: Element, options: Record<string, unknown>) => {
      config.current = options;
      return 'widget-1';
    },
    remove: vi.fn(),
  };
  await act(async () => {
    (slot.onloadTurnstileCallback as (() => void) | undefined)?.();
    await Promise.resolve();
  });
  return config;
}

function expectReloadOnBothSurfaces() {
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_stopped'
  );
  expect(document.getElementById('cf-turnstile')).toBeNull();
  const buttons = screen.getAllByRole('button', { name: /reload_page/ });
  expect(buttons).toHaveLength(2);
  for (const button of buttons) fireEvent.click(button);
  expect(reload).toHaveBeenCalledTimes(2);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'synthetic-site-key');
  reload.mockReset();
});
afterEach(() => {
  cleanup();
  resetRealtimeVerificationAvailability?.();
  document.getElementById('cf-turnstile-script')?.remove();
  delete slot.turnstile;
  delete slot.onloadTurnstileCallback;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('shows the check and a paused header while it can load', () => {
  render(<BlockedDialog />);
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_blocked'
  );
  expect(screen.queryByRole('button', { name: /reload_page/ })).toBeNull();
  expect(document.getElementById('cf-turnstile-script')).toBeTruthy();
});

it('a script that fails to load switches both surfaces to Reload', () => {
  render(<BlockedDialog />);
  const script = document.getElementById('cf-turnstile-script');
  expect(script).toBeInstanceOf(HTMLScriptElement);
  act(() => {
    script!.dispatchEvent(new Event('error'));
  });
  expectReloadOnBothSurfaces();
});

it('a widget error switches both surfaces to Reload', async () => {
  render(<BlockedDialog />);
  const config = await loadWidgetRuntime();
  const onError = config.current?.['error-callback'] as () => void;
  act(() => onError());
  expectReloadOnBothSurfaces();
});

it('an unsupported browser switches both surfaces to Reload', async () => {
  render(<BlockedDialog />);
  const config = await loadWidgetRuntime();
  const onUnsupported = config.current?.['unsupported-callback'] as () => void;
  act(() => onUnsupported());
  expectReloadOnBothSurfaces();
});

it('a check that never loads switches both surfaces to Reload at the deadline', () => {
  render(<BlockedDialog />);
  act(() => {
    vi.advanceTimersByTime(REALTIME_VERIFICATION_LOAD_MS - 1);
  });
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_blocked'
  );
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expectReloadOnBothSurfaces();
});

it('a check that loaded stays available past the load deadline', async () => {
  render(<BlockedDialog />);
  await loadWidgetRuntime();
  act(() => {
    vi.advanceTimersByTime(2 * REALTIME_VERIFICATION_LOAD_MS);
  });
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_blocked'
  );
  expect(document.getElementById('cf-turnstile')).toBeTruthy();
});
