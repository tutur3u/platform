import {
  ALLOWED_CACHE_MAX_BYTES,
  calculateUsagePercent,
  formatOfflineTimestamp,
  formatShortTime,
  formatStorageBytes,
  hasOfflineAppSettingsLink,
  isValidOfflineModuleId,
  measurePayloadBytes,
  offlineCollectionLabel,
  resolveStoredItemLabel,
  totalInventoryLogicalBytes,
} from './offlineStorageLogic';

describe('offlineStorageLogic', () => {
  test('validates offline module IDs and app settings links', () => {
    expect(isValidOfflineModuleId('finance')).toBe(true);
    expect(isValidOfflineModuleId('inventory')).toBe(true);
    expect(isValidOfflineModuleId('tasks')).toBe(true);
    expect(isValidOfflineModuleId('calendar')).toBe(true);
    expect(isValidOfflineModuleId('unknown')).toBe(false);
    expect(isValidOfflineModuleId('timer')).toBe(false);

    expect(hasOfflineAppSettingsLink('tasks')).toBe(true);
    expect(hasOfflineAppSettingsLink('calendar')).toBe(true);
    expect(hasOfflineAppSettingsLink('finance')).toBe(true);
    expect(hasOfflineAppSettingsLink('inventory')).toBe(false);
  });

  test('formats storage bytes and calculates percentages safely', () => {
    expect(ALLOWED_CACHE_MAX_BYTES).toEqual([
      100 * 1024 * 1024,
      250 * 1024 * 1024,
      500 * 1024 * 1024,
      1024 * 1024 * 1024,
    ]);
    expect(formatStorageBytes(0, 'en')).toBe('0 B');
    expect(formatStorageBytes(512, 'en')).toBe('512 B');
    expect(formatStorageBytes(2048, 'en')).toBe('2.0 KB');
    expect(formatStorageBytes(100 * 1024 * 1024, 'en')).toBe('100 MB');
    expect(formatStorageBytes(1024 * 1024 * 1024, 'en')).toBe('1.0 GB');

    expect(calculateUsagePercent(50, 200)).toBe(25);
    expect(calculateUsagePercent(50, 0)).toBe(0);
    expect(calculateUsagePercent(300, 200)).toBe(100);
  });

  test('humanizes namespace labels and resolves stored item labels and sizes', () => {
    expect(offlineCollectionLabel('finance.checkpointList', 'finance')).toBe(
      'Checkpoint list'
    );
    expect(offlineCollectionLabel('inventory.products', 'inventory')).toBe(
      'Products'
    );
    expect(
      resolveStoredItemLabel({
        id: 'item-1',
        namespace: 'inventory.products',
        fetchedAt: '2026-10-01T00:00:00Z',
        payload: { name: 'Synthetic item' },
      })
    ).toBe('Synthetic item');
    expect(
      resolveStoredItemLabel({
        id: 'item-2',
        namespace: 'inventory.products',
        fetchedAt: '2026-10-01T00:00:00Z',
        payload: { title: 'Fallback title' },
      })
    ).toBe('Fallback title');
    expect(
      resolveStoredItemLabel({
        id: 'item-3',
        namespace: 'inventory.products',
        fetchedAt: '2026-10-01T00:00:00Z',
        payload: {},
      })
    ).toBe('item-3');

    expect(
      measurePayloadBytes({
        id: 'item-1',
        namespace: 'tasks.list',
        fetchedAt: '2026-10-01T00:00:00Z',
        payload: { a: 'bc' },
      })
    ).toBe(10);

    expect(
      totalInventoryLogicalBytes({
        pending: 2,
        namespaces: [
          {
            namespace: 'tasks.a',
            contentRevision: 'r1',
            items: 3,
            snapshots: 1,
            logicalBytes: 400,
            staleSnapshots: 0,
            expiredSnapshots: 0,
            lastFetch: '2026-10-01T00:00:00Z',
          },
          {
            namespace: 'tasks.b',
            contentRevision: 'r1',
            items: 2,
            snapshots: 1,
            logicalBytes: 600,
            staleSnapshots: 0,
            expiredSnapshots: 0,
            lastFetch: '2026-10-01T00:00:00Z',
          },
        ],
      })
    ).toBe(1000);
  });

  test('parses Postgres timestamptz strings with space separator via parseTimestamp', () => {
    const pgTimestamp = '2026-04-12 10:05:00+00';
    const expectedFull = new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(Date.UTC(2026, 3, 12, 10, 5, 0)));
    const expectedShort = new Intl.DateTimeFormat('en', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(Date.UTC(2026, 3, 12, 10, 5, 0)));

    expect(formatOfflineTimestamp(pgTimestamp, 'en')).toBe(expectedFull);
    expect(formatShortTime(pgTimestamp, 'en')).toBe(expectedShort);
    expect(formatOfflineTimestamp('not-a-timestamp', 'en')).toBe(
      'not-a-timestamp'
    );
  });
});
