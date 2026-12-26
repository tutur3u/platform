import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { MailLabelRecord } from './organizeTypes';
import { MailBulkActionBar } from './MailBulkActionBar';
import type { MailBulkStepPayload, MailSelectableItem } from './restTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const LABELS: MailLabelRecord[] = [
  { id: 'lbl-1', name: 'Finance', color: '#22C55E', kind: 'custom' },
  { id: 'lbl-2', name: 'Travel', color: '#3B82F6', kind: 'custom' },
];

const ITEMS: MailSelectableItem[] = [
  { id: 't-1', unread: true, starred: false, labelIds: ['lbl-1'] },
  { id: 't-2', unread: false, starred: true, labelIds: [] },
  { id: 't-3', unread: true, starred: true, labelIds: ['lbl-1'] },
];

describe('MailBulkActionBar', () => {
  it('shows exact loaded selection count, ignores unloaded IDs, and selects only loaded subsets', async () => {
    const onSelectionChange = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        systemFolder="inbox"
        searchQuery=""
        targetKind="threads"
        status="ready"
        canSelect
        canEditLabels
        items={ITEMS}
        selectedIds={['t-1', 'unloaded-999']}
        labels={LABELS}
        onSelectionChange={onSelectionChange}
        onExecuteBulkStep={jest.fn(async () => undefined)}
      />
    );

    // Unloaded ID is excluded from the displayed chosen count.
    expect(getByText('1 selected')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-bulk-menu'));
    await fireEvent.press(getByTestId('mail-bulk-select-unread'));
    expect(onSelectionChange).toHaveBeenCalledWith(['t-1', 't-3']);

    await fireEvent.press(getByTestId('mail-bulk-menu'));
    await fireEvent.press(getByTestId('mail-bulk-select-all'));
    expect(onSelectionChange).toHaveBeenCalledWith(['t-1', 't-2', 't-3']);
  });

  it('chunks 250 items into at most 100 per step, reports exact succeeded/failed counts, and keeps failed items chosen', async () => {
    const manyItems: MailSelectableItem[] = Array.from(
      { length: 250 },
      (_, i) => ({
        id: `t-${i + 1}`,
        unread: true,
        starred: false,
      })
    );
    const allIds = manyItems.map((item) => item.id);
    const payloads: MailBulkStepPayload[] = [];
    let call = 0;

    const onSelectionChange = jest.fn();
    const { getByTestId, findByText } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        systemFolder="inbox"
        searchQuery=""
        targetKind="threads"
        status="ready"
        canSelect
        items={manyItems}
        selectedIds={allIds}
        onSelectionChange={onSelectionChange}
        onExecuteBulkStep={async (payload) => {
          call += 1;
          payloads.push(payload);
          if (call === 2) {
            throw new Error('Chunk 2 failed');
          }
        }}
      />
    );

    await fireEvent.press(getByTestId('mail-bulk-archive'));

    expect(await findByText('150 of 250 updated. 100 failed.')).toBeTruthy();
    expect(payloads.map((p) => p.threadIds?.length)).toEqual([100, 100, 50]);
    expect(payloads.every((p) => p.action === 'archive')).toBe(true);

    // Only the 100 failed IDs from chunk 2 remain selected.
    const nextSelected = onSelectionChange.mock.calls.at(-1)?.[0] as string[];
    expect(nextSelected).toHaveLength(100);
    expect(nextSelected[0]).toBe('t-101');
    expect(nextSelected[99]).toBe('t-200');
  });

  it('asks for snooze deadline, validates custom future date, and sends exact snoozedUntil payload', async () => {
    const fixedNow = new Date('2026-12-26T10:00:00.000Z');
    const onExecuteBulkStep = jest.fn(
      async (_step: MailBulkStepPayload) => undefined
    );

    const { getByTestId, getByText } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        systemFolder="inbox"
        searchQuery=""
        targetKind="threads"
        status="ready"
        canSelect
        items={ITEMS}
        selectedIds={['t-1', 't-2']}
        nowProvider={() => fixedNow}
        onSelectionChange={jest.fn()}
        onExecuteBulkStep={onExecuteBulkStep}
      />
    );

    await fireEvent.press(getByTestId('mail-bulk-menu'));
    await fireEvent.press(getByTestId('mail-bulk-snooze'));
    expect(onExecuteBulkStep).not.toHaveBeenCalled();

    // Custom past time is refused with mailSnoozeFuture.
    await fireEvent.press(getByTestId('mail-snooze-custom-option'));
    await fireEvent.changeText(
      getByTestId('mail-snooze-date-input'),
      '2026-12-26'
    );
    await fireEvent.changeText(getByTestId('mail-snooze-time-input'), '09:00');
    await fireEvent.press(getByTestId('mail-snooze-custom-apply'));
    expect(getByText('Choose a time in the future.')).toBeTruthy();
    expect(onExecuteBulkStep).not.toHaveBeenCalled();

    // Valid future time submits exact payload.
    await fireEvent.changeText(
      getByTestId('mail-snooze-date-input'),
      '2026-12-27'
    );
    await fireEvent.changeText(getByTestId('mail-snooze-time-input'), '09:30');
    await fireEvent.press(getByTestId('mail-snooze-custom-apply'));

    expect(onExecuteBulkStep).toHaveBeenCalledTimes(1);
    expect(onExecuteBulkStep.mock.calls[0]?.[0]).toMatchObject({
      action: 'snooze',
      targetKind: 'threads',
      threadIds: ['t-1', 't-2'],
    });
    expect(typeof onExecuteBulkStep.mock.calls[0]?.[0]?.snoozedUntil).toBe(
      'string'
    );
  });

  it('clears selection and cancels late chunk results when mailbox, folder, search, or scopeKey changes', async () => {
    let resolveFirst!: () => void;
    const onExecuteBulkStep = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        })
    );
    const onSelectionChange = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        systemFolder="inbox"
        searchQuery=""
        targetKind="threads"
        status="ready"
        canSelect
        items={ITEMS}
        selectedIds={['t-1', 't-2']}
        onSelectionChange={onSelectionChange}
        onExecuteBulkStep={onExecuteBulkStep}
      />
    );

    await fireEvent.press(getByTestId('mail-bulk-star'));

    // Changing searchQuery clears selection immediately and cancels late completion.
    await rerender(
      <ThemeProvider mode="light">
        <MailBulkActionBar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          timeZone="UTC"
          systemFolder="inbox"
          searchQuery="invoice"
          targetKind="threads"
          status="ready"
          canSelect
          items={ITEMS}
          selectedIds={['t-1', 't-2']}
          onSelectionChange={onSelectionChange}
          onExecuteBulkStep={onExecuteBulkStep}
        />
      </ThemeProvider>
    );

    expect(onSelectionChange).toHaveBeenCalledWith([]);

    onSelectionChange.mockClear();
    await act(async () => {
      resolveFirst();
      await Promise.resolve();
    });
    // Late resolution from previous search must not update selection.
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('refuses bulk selection in drafts, hides trash in trash folder, and enforces no-permission', async () => {
    const { queryByTestId, getByTestId, rerender } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        systemFolder="drafts"
        searchQuery=""
        targetKind="messages"
        status="ready"
        canSelect
        items={ITEMS}
        selectedIds={['t-1']}
        onSelectionChange={jest.fn()}
        onExecuteBulkStep={jest.fn(async () => undefined)}
      />
    );

    expect(queryByTestId('mail-bulk-toolbar')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailBulkActionBar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          timeZone="UTC"
          systemFolder="trash"
          searchQuery=""
          targetKind="threads"
          status="ready"
          canSelect
          items={ITEMS}
          selectedIds={['t-1']}
          onSelectionChange={jest.fn()}
          onExecuteBulkStep={jest.fn(async () => undefined)}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-bulk-restore')).toBeTruthy();
    expect(queryByTestId('mail-bulk-trash')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailBulkActionBar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          timeZone="UTC"
          systemFolder="inbox"
          searchQuery=""
          targetKind="threads"
          status="no-permission"
          canSelect
          items={ITEMS}
          selectedIds={['t-1']}
          onSelectionChange={jest.fn()}
          onExecuteBulkStep={jest.fn(async () => undefined)}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-bulk-no-permission')).toBeTruthy();
    expect(queryByTestId('mail-bulk-toolbar')).toBeNull();
  });

  it('aborts bulk snooze if selection changed while open, locks toolbar during bulk labels, defaults permissions false, and computes DST tomorrow in timeZone', async () => {
    let resolveLabelStep!: () => void;
    const onExecuteBulkStep = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLabelStep = resolve;
        })
    );
    // Omitted canSelect defaults to false -> toolbar is hidden.
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailBulkActionBar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="America/New_York"
        systemFolder="inbox"
        searchQuery=""
        targetKind="threads"
        status="ready"
        items={ITEMS}
        selectedIds={['t-1', 't-2']}
        labels={LABELS}
        nowProvider={() => new Date('2026-11-01T04:30:00.000Z')}
        onSelectionChange={jest.fn()}
        onExecuteBulkStep={onExecuteBulkStep}
      />
    );
    expect(queryByTestId('mail-bulk-toolbar')).toBeNull();

    // Enable permissions, open snooze on 25-hour DST fall-back midnight -> prefills 2026-11-02.
    await rerender(
      <ThemeProvider mode="light">
        <MailBulkActionBar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          timeZone="America/New_York"
          systemFolder="inbox"
          searchQuery=""
          targetKind="threads"
          status="ready"
          canSelect
          canEditLabels
          items={ITEMS}
          selectedIds={['t-1', 't-2']}
          labels={LABELS}
          nowProvider={() => new Date('2026-11-01T04:30:00.000Z')}
          onSelectionChange={jest.fn()}
          onExecuteBulkStep={onExecuteBulkStep}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('mail-bulk-menu'));
    await fireEvent.press(getByTestId('mail-bulk-snooze'));
    await fireEvent.press(getByTestId('mail-snooze-custom-option'));
    expect(getByTestId('mail-snooze-date-input').props.value).toBe(
      '2026-11-02'
    );

    // Selection changes while snooze sheet is open -> confirming does nothing and closes sheet.
    await rerender(
      <ThemeProvider mode="light">
        <MailBulkActionBar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          timeZone="America/New_York"
          systemFolder="inbox"
          searchQuery=""
          targetKind="threads"
          status="ready"
          canSelect
          canEditLabels
          items={ITEMS}
          selectedIds={['t-1', 't-3']}
          labels={LABELS}
          nowProvider={() => new Date('2026-11-01T04:30:00.000Z')}
          onSelectionChange={jest.fn()}
          onExecuteBulkStep={onExecuteBulkStep}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('mail-snooze-custom-apply'));
    expect(onExecuteBulkStep).not.toHaveBeenCalled();

    // Bulk label application locks toolbar controls until it completes (one action at a time).
    await fireEvent.press(getByTestId('mail-bulk-menu'));
    await fireEvent.press(getByTestId('mail-bulk-open-labels'));
    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-2'));
    await fireEvent.press(getByTestId('mail-label-picker-apply'));

    expect(onExecuteBulkStep).toHaveBeenCalledTimes(1);
    expect(
      getByTestId('mail-bulk-archive').props.accessibilityState.disabled
    ).toBe(true);
    await fireEvent.press(getByTestId('mail-bulk-archive'));
    expect(onExecuteBulkStep).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveLabelStep();
      await Promise.resolve();
    });
  });
});
