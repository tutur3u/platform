import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryAuditLogsScreen } from './InventoryAuditLogsScreen';
import type { InventoryAuditLogEntry } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const AUDIT_ENTRY: InventoryAuditLogEntry = {
  id: 'a-1',
  eventKind: 'updated',
  summary: 'Updated Notebook',
  actorDisplayName: 'Alex',
  occurredAt: '2026-12-25T08:30:00Z',
  changedFields: ['price'],
};

describe('InventoryAuditLogsScreen', () => {
  it('formats total count with locale grouping and formats occurredAt instead of raw ISO', async () => {
    const rawIso = '2026-12-25T08:30:00Z';
    const { getByText, queryByText } = await wrap(
      <InventoryAuditLogsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        totalCount={1500}
        entries={[AUDIT_ENTRY]}
      />
    );

    expect(getByText(/1\.500/)).toBeTruthy();
    expect(queryByText(new RegExp(rawIso))).toBeNull();
  });

  it('uses generic no-permission messaging', async () => {
    const { getByText, queryByText } = await wrap(
      <InventoryAuditLogsScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        totalCount={0}
        entries={[]}
      />
    );

    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('hides search, event filter, counts, and cached entries when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventoryAuditLogsScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        totalCount={1500}
        entries={[AUDIT_ENTRY]}
      />
    );

    expect(getByText('Audit')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByTestId('inventory-audit-search')).toBeNull();
    expect(queryByTestId('inventory-audit-event-kind')).toBeNull();
    expect(queryByTestId('inventory-audit-detail-sheet')).toBeNull();
    expect(queryByText(/1,500/)).toBeNull();
    expect(queryByText(/available record/i)).toBeNull();
    expect(queryByText('Updated Notebook')).toBeNull();
  });

  it('clears search, closes event filter picker and detail sheet when scopeKey changes', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventoryAuditLogsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        totalCount={1}
        entries={[AUDIT_ENTRY]}
      />
    );

    await fireEvent.changeText(
      getByTestId('inventory-audit-search'),
      'Notebook'
    );
    await fireEvent.press(getByTestId('inventory-audit-row-a-1'));
    expect(getByTestId('inventory-audit-detail-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryAuditLogsScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          totalCount={0}
          entries={[]}
        />
      </ThemeProvider>
    );

    expect(getByTestId('inventory-audit-search').props.value).toBe('');
    expect(queryByTestId('inventory-audit-detail-sheet')).toBeNull();
  });
});
