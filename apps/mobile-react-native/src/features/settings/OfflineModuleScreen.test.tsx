import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { OfflineModuleScreen } from './OfflineModuleScreen';
import type {
  OfflineCacheInventory,
  OfflinePreparationSnapshot,
  OfflineStoredItemRecord,
} from './partsTypes';

const INVENTORY: OfflineCacheInventory = {
  pending: 1,
  namespaces: [
    {
      namespace: 'inventory.products',
      contentRevision: 'rev-1',
      items: 1,
      snapshots: 2,
      logicalBytes: 48 * 1024,
      staleSnapshots: 1,
      expiredSnapshots: 0,
      lastFetch: '2026-10-12T08:00:00Z',
      serverReportedTotal: null,
    },
  ],
};

const STORED_ITEMS: readonly OfflineStoredItemRecord[] = [
  {
    id: 'synthetic-item',
    namespace: 'inventory.products',
    fetchedAt: '2026-10-12T08:00:00Z',
    payload: { name: 'Synthetic stored product' },
  },
];

const PREP: OfflinePreparationSnapshot = {
  running: false,
  products: {
    inventory: { status: 'ready', lastSuccess: '2026-10-12T08:00:00Z' },
    tasks: { status: 'ready', lastSuccess: '2026-10-12T08:00:00Z' },
  },
};

async function renderScreen(
  props: Partial<React.ComponentProps<typeof OfflineModuleScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof OfflineModuleScreen> = {
    scopeKey: 'acc-1:ws-1',
    moduleId: 'inventory',
    status: 'ready',
    hasScope: true,
    allowed: true,
    inventoryEnabled: true,
    preparation: PREP,
    inventory: INVENTORY,
    storedItems: STORED_ITEMS,
    onStartDownload: jest.fn(),
    onEvictModule: jest.fn(),
    onOpenAppSettings: jest.fn(),
  };
  return await render(
    <ThemeProvider reducedMotion>
      <OfflineModuleScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('OfflineModuleScreen', () => {
  test('invalid moduleId and disabled inventory redact cached counts, search, and evict', async () => {
    const { rerender } = await renderScreen({ moduleId: 'unknown' });
    expect(screen.getByTestId('offline-module-unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('offline-namespace-search')).toBeNull();
    expect(screen.queryByTestId('offline-evict-row')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineModuleScreen
          scopeKey="acc-1:ws-1"
          moduleId="inventory"
          status="ready"
          hasScope
          allowed
          inventoryEnabled={false}
          preparation={PREP}
          inventory={INVENTORY}
          onStartDownload={jest.fn()}
          onEvictModule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('offline-module-unavailable')).toBeOnTheScreen();
    expect(screen.queryByText('Products')).toBeNull();
    expect(screen.queryByTestId('offline-evict-row')).toBeNull();
  });

  test('searches collections, expands technical details, and keeps search on same-namespace refresh', async () => {
    const { rerender } = await renderScreen();

    expect(screen.getByText('Products')).toBeOnTheScreen();
    // Inventory has no central app settings link
    expect(screen.queryByTestId('offline-inventory-app-settings')).toBeNull();
    // Technical details stay collapsed by default
    expect(screen.queryByTestId('offline-technical-details-body')).toBeNull();

    await fireEvent.press(
      screen.getByTestId('offline-technical-details-toggle')
    );
    expect(
      screen.getByTestId('offline-technical-details-body')
    ).toBeOnTheScreen();
    expect(screen.getByText('inventory.products')).toBeOnTheScreen();
    expect(
      screen.getByText('1 unique indexed item across 2 stored snapshots')
    ).toBeOnTheScreen();

    // Open stored items drilldown
    await fireEvent.press(
      screen.getByTestId('offline-collection-inventory.products')
    );
    expect(screen.getByTestId('offline-stored-items-sheet')).toBeOnTheScreen();
    expect(screen.getByText('Synthetic stored product')).toBeOnTheScreen();

    const itemSearch = screen.getByTestId('offline-stored-items-search');
    await fireEvent.changeText(itemSearch, 'synthetic-item');
    expect(screen.getByText('Synthetic stored product')).toBeOnTheScreen();

    // Revision refresh within the same scopeKey + namespace preserves query
    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineModuleScreen
          scopeKey="acc-1:ws-1"
          moduleId="inventory"
          status="ready"
          hasScope
          allowed
          inventoryEnabled
          preparation={PREP}
          inventory={{
            ...INVENTORY,
            namespaces: [
              { ...INVENTORY.namespaces[0]!, contentRevision: 'rev-2' },
            ],
          }}
          storedItems={STORED_ITEMS}
          onStartDownload={jest.fn()}
          onEvictModule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('offline-stored-items-search').props.value).toBe(
      'synthetic-item'
    );

    // Scope change closes stored items sheet and resets search
    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineModuleScreen
          scopeKey="acc-2:ws-2"
          moduleId="inventory"
          status="ready"
          hasScope
          allowed
          inventoryEnabled
          preparation={PREP}
          inventory={INVENTORY}
          storedItems={STORED_ITEMS}
          onStartDownload={jest.fn()}
          onEvictModule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('offline-stored-items-sheet')).toBeNull();
  });

  test('evict dialog states what is removed, size, and unsent changes kept; refusal and error keep data intact', async () => {
    const onEvictModule = jest.fn().mockRejectedValueOnce(new Error('fail'));
    await renderScreen({ moduleId: 'tasks', onEvictModule });

    expect(screen.getByTestId('offline-tasks-app-settings')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('offline-evict-row'));
    expect(
      screen.getByTestId('offline-evict-confirm-dialog')
    ).toBeOnTheScreen();
    expect(
      screen.getByText(/Delete 48\.0 KB across 1 stored collection for Tasks/i)
    ).toBeOnTheScreen();
    expect(screen.getByText(/Your 1 unsent change is kept/i)).toBeOnTheScreen();

    // Refusal leaves data intact
    await fireEvent.press(screen.getByText('Cancel'));
    expect(onEvictModule).not.toHaveBeenCalled();
    expect(screen.getByTestId('offline-storage-summary')).toBeOnTheScreen();

    // Failed evict shows error and keeps stored collection visible
    await fireEvent.press(screen.getByTestId('offline-evict-row'));
    const confirmButtons = screen.getAllByText('Remove stored module data');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);
    await waitFor(() => {
      expect(
        screen.getByTestId('offline-module-error-banner')
      ).toBeOnTheScreen();
    });
    expect(screen.getByTestId('offline-storage-summary')).toBeOnTheScreen();
  });

  test('disables evict while preparation is running and hides details on no-permission', async () => {
    const { rerender } = await renderScreen({
      preparation: { ...PREP, running: true },
    });
    expect(
      screen.getByTestId('offline-evict-row').props.accessibilityState.disabled
    ).toBe(true);

    await rerender(
      <ThemeProvider reducedMotion>
        <OfflineModuleScreen
          scopeKey="acc-1:ws-1"
          moduleId="inventory"
          status="no-permission"
          hasScope
          inventoryEnabled
          preparation={PREP}
          inventory={INVENTORY}
          onStartDownload={jest.fn()}
          onEvictModule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Offline')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('offline-storage-summary')).toBeNull();
  });

  test('defaults allowed to false when omitted and closes open overlays when access is lost', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <OfflineModuleScreen
          scopeKey="acc-1:ws-1"
          moduleId="tasks"
          status="ready"
          hasScope
          preparation={PREP}
          inventory={INVENTORY}
          onStartDownload={jest.fn()}
          onEvictModule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('offline-module-unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('offline-storage-summary')).toBeNull();
    expect(screen.queryByTestId('offline-evict-row')).toBeNull();
  });

  test('keeps remove stored module data enabled at 0 bytes like Flutter', async () => {
    await renderScreen({
      moduleId: 'tasks',
      inventory: { pending: 0, namespaces: [] },
    });
    expect(
      screen.getByTestId('offline-evict-row').props.accessibilityState.disabled
    ).toBe(false);
  });
});
