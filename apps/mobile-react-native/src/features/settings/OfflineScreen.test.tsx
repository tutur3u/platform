import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { OfflineScreen } from './OfflineScreen';
import { ALLOWED_CACHE_MAX_BYTES } from './offlineStorageLogic';
import type {
  CacheStorageSnapshot,
  OfflinePreparationSnapshot,
  PendingOfflineChange,
} from './partsTypes';

const BASE_PREPARATION: OfflinePreparationSnapshot = {
  running: false,
  products: {
    finance: { status: 'ready', lastSuccess: '2026-10-10T10:00:00Z' },
    inventory: { status: 'queued' },
    tasks: { status: 'ready', lastSuccess: '2026-10-10T10:00:00Z' },
    calendar: { status: 'failed', errorMessage: '503: upstream failed' },
  },
};

const BASE_SNAPSHOT: CacheStorageSnapshot = {
  totalBytes: 12 * 1024 * 1024,
  maxBytes: ALLOWED_CACHE_MAX_BYTES[1]!,
  categoryBytes: {
    tasks: 8 * 1024 * 1024,
    calendar: 4 * 1024 * 1024,
  },
};

const SAMPLE_CHANGES: readonly PendingOfflineChange[] = [
  {
    id: 'chg-1',
    feature: 'finance',
    status: 'failed',
    canRetry: true,
    dependencyIssue: 'contractUnavailable',
    lastError: 'Raw transport detail',
  },
  {
    id: 'chg-2',
    feature: 'tasks',
    status: 'conflict',
    canRetry: true,
  },
];

async function renderScreen(
  props: Partial<React.ComponentProps<typeof OfflineScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof OfflineScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    hasScope: true,
    hasWorkspace: true,
    workspaceName: 'Acme Team',
    preparation: BASE_PREPARATION,
    inventoryEnabled: true,
    cacheStorageSnapshot: BASE_SNAPSHOT,
    pendingChanges: SAMPLE_CHANGES,
    onStartDownload: jest.fn(),
    onCancelDownloads: jest.fn(),
    onOpenModule: jest.fn(),
    onSetMaxCacheBytes: jest.fn(),
    onClearCache: jest.fn(),
    onRetryPendingChange: jest.fn(),
    onDiscardPendingChange: jest.fn(),
  };
  return await render(
    <ThemeProvider reducedMotion>
      <OfflineScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('OfflineScreen', () => {
  test('never exposes raw error messages and gates cellular downloads behind consent', async () => {
    const onStartDownload = jest.fn();
    await renderScreen({
      networkType: 'cellular',
      preparation: {
        running: false,
        retryAt: '2026-10-25T00:00:00Z',
        products: BASE_PREPARATION.products,
      },
      onStartDownload,
    });

    expect(
      screen.getByTestId('offline-downloads-paused-banner')
    ).toBeOnTheScreen();
    expect(screen.queryByText(/503:/)).toBeNull();

    await fireEvent.press(screen.getByTestId('offline-download-primary'));
    expect(
      screen.getByTestId('offline-network-consent-sheet')
    ).toBeOnTheScreen();
    expect(onStartDownload).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('offline-network-cancel'));
    expect(onStartDownload).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('offline-download-primary'));
    await fireEvent.press(screen.getByTestId('offline-network-use-wifi'));
    expect(onStartDownload).toHaveBeenCalledWith({
      productId: undefined,
      resume: false,
      wifiOnly: true,
    });
  });

  test('cache clear states what is deleted, how much, keeps unsent changes, and refusal leaves state intact', async () => {
    const onClearCache = jest
      .fn()
      .mockRejectedValueOnce(new Error('disk error'));
    const onDiscardPendingChange = jest.fn();
    await renderScreen({ onClearCache, onDiscardPendingChange });

    await fireEvent.press(screen.getByTestId('offline-open-cache-storage'));
    expect(screen.getByTestId('cache-storage-sheet')).toBeOnTheScreen();
    expect(screen.getByTestId('cache-storage-usage')).toHaveTextContent(
      '12.0 MB / 250 MB'
    );

    await fireEvent.press(screen.getByTestId('cache-storage-clear-button'));
    expect(screen.getByTestId('cache-storage-clear-dialog')).toBeOnTheScreen();
    expect(
      screen.getByText(
        /Delete 12\.0 MB of cached data for Acme Team from this phone/i
      )
    ).toBeOnTheScreen();
    expect(
      screen.getByText(/Your 2 unsent changes are kept/i)
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('cache-clear-categories-summary')
    ).toHaveTextContent('Includes: Tasks, Calendar');

    // Refusal leaves everything untouched
    await fireEvent.press(screen.getByText('Cancel'));
    expect(onClearCache).not.toHaveBeenCalled();
    expect(onDiscardPendingChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('cache-storage-usage')).toHaveTextContent(
      '12.0 MB / 250 MB'
    );

    // Confirming when clear fails keeps usage intact and shows error
    await fireEvent.press(screen.getByTestId('cache-storage-clear-button'));
    const clearButtons = screen.getAllByText('Clear cached data');
    await fireEvent.press(clearButtons[clearButtons.length - 1]!);
    await waitFor(() => {
      expect(
        screen.getByTestId('cache-storage-error-banner')
      ).toBeOnTheScreen();
    });
    expect(screen.getByTestId('cache-storage-usage')).toHaveTextContent(
      '12.0 MB / 250 MB'
    );
    expect(onDiscardPendingChange).not.toHaveBeenCalled();
  });

  test('failed storage limit save reverts selected limit and preparationRunning disables controls', async () => {
    const onSetMaxCacheBytes = jest
      .fn()
      .mockRejectedValue(new Error('write failed'));
    const { rerender } = await renderScreen({ onSetMaxCacheBytes });

    await fireEvent.press(screen.getByTestId('offline-open-cache-storage'));
    const targetLimit = ALLOWED_CACHE_MAX_BYTES[2]!;
    await fireEvent.press(screen.getByTestId(`cache-limit-${targetLimit}`));

    await waitFor(() => {
      expect(
        screen.getByTestId('cache-storage-error-banner')
      ).toBeOnTheScreen();
    });
    expect(
      screen.getByTestId(`cache-limit-${BASE_SNAPSHOT.maxBytes}`).props
        .accessibilityState.selected
    ).toBe(true);
    expect(
      screen.getByTestId(`cache-limit-${targetLimit}`).props.accessibilityState
        .selected
    ).toBe(false);

    // When preparation starts running, limit chips and clear button disable
    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          hasScope
          hasWorkspace
          preparation={{ ...BASE_PREPARATION, running: true }}
          cacheStorageSnapshot={BASE_SNAPSHOT}
          pendingChanges={SAMPLE_CHANGES}
          onStartDownload={jest.fn()}
          onOpenModule={jest.fn()}
          onSetMaxCacheBytes={onSetMaxCacheBytes}
          onClearCache={jest.fn()}
          onRetryPendingChange={jest.fn()}
          onDiscardPendingChange={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId(`cache-limit-${targetLimit}`).props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('cache-storage-clear-button').props.accessibilityState
        .disabled
    ).toBe(true);
  });

  test('no workspace hides chart and disables clear while allowing storage limit changes even when hasScope is false', async () => {
    await renderScreen({
      hasAccount: true,
      hasScope: false,
      hasWorkspace: false,
    });

    expect(
      screen.getByTestId('offline-open-cache-storage').props.accessibilityState
        .disabled
    ).toBe(false);
    expect(
      screen.getByTestId('offline-open-pending-changes').props
        .accessibilityState.disabled
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('offline-open-cache-storage'));
    expect(screen.getByTestId('cache-storage-sheet')).toBeOnTheScreen();
    expect(
      screen.getByTestId('cache-storage-needs-workspace')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('cache-storage-summary-card')).toBeNull();
    expect(
      screen.getByTestId('cache-storage-clear-button').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId(`cache-limit-${ALLOWED_CACHE_MAX_BYTES[0]!}`).props
        .accessibilityState.disabled
    ).toBe(false);
  });

  test('offline changes sheet hides raw dependency errors and asks separately with count before discarding', async () => {
    const onDiscardPendingChange = jest.fn();
    const onRetryPendingChange = jest.fn();
    await renderScreen({ onDiscardPendingChange, onRetryPendingChange });

    await fireEvent.press(screen.getByTestId('offline-open-pending-changes'));
    expect(screen.getByTestId('offline-changes-sheet')).toBeOnTheScreen();
    expect(screen.getByText(/retries automatically/i)).toBeOnTheScreen();
    expect(screen.queryByText('Raw transport detail')).toBeNull();

    // Discard asks separately with unsent change count
    await fireEvent.press(screen.getByTestId('offline-change-discard-chg-1'));
    expect(
      screen.getByTestId('offline-change-discard-dialog')
    ).toBeOnTheScreen();
    expect(
      screen.getByText(/1 of 2 unsent changes on this phone/i)
    ).toBeOnTheScreen();

    // Refusal leaves item untouched
    await fireEvent.press(screen.getByText('Cancel'));
    expect(onDiscardPendingChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('offline-change-card-chg-1')).toBeOnTheScreen();

    // Conflict retry requires review confirmation
    await fireEvent.press(screen.getByTestId('offline-change-retry-chg-2'));
    expect(
      screen.getByTestId('offline-change-conflict-dialog')
    ).toBeOnTheScreen();
    expect(onRetryPendingChange).not.toHaveBeenCalled();
  });

  test('scopeKey change closes open sheets and no-permission hides all offline data', async () => {
    const { rerender } = await renderScreen();

    await fireEvent.press(screen.getByTestId('offline-open-cache-storage'));
    expect(screen.getByTestId('cache-storage-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          hasScope
          hasWorkspace
          preparation={BASE_PREPARATION}
          cacheStorageSnapshot={BASE_SNAPSHOT}
          pendingChanges={SAMPLE_CHANGES}
          onStartDownload={jest.fn()}
          onOpenModule={jest.fn()}
          onSetMaxCacheBytes={jest.fn()}
          onClearCache={jest.fn()}
          onRetryPendingChange={jest.fn()}
          onDiscardPendingChange={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('cache-storage-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineScreen
          scopeKey="acc-2:ws-2"
          status="no-permission"
          hasScope
          hasWorkspace
          preparation={BASE_PREPARATION}
          cacheStorageSnapshot={BASE_SNAPSHOT}
          pendingChanges={SAMPLE_CHANGES}
          onStartDownload={jest.fn()}
          onOpenModule={jest.fn()}
          onSetMaxCacheBytes={jest.fn()}
          onClearCache={jest.fn()}
          onRetryPendingChange={jest.fn()}
          onDiscardPendingChange={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Offline')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('offline-preparation-section')).toBeNull();
  });
});
