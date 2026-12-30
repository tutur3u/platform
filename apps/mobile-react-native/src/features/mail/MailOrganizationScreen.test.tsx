import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailOrganizationScreen } from './MailOrganizationScreen';
import type { MailFolderRecord, MailLabelRecord } from './organizeTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const LABELS: MailLabelRecord[] = [
  {
    id: 'sys-inbox',
    name: 'Inbox',
    kind: 'system',
    slug: 'inbox',
  },
  {
    id: 'lbl-1',
    name: 'Invoices',
    kind: 'custom',
    color: '#22C55E',
    description: 'Billing and receipts',
    aiInstructions: 'Apply to invoices',
    aiEnabled: true,
    aiAutoApply: true,
    extraFields: { priority: 2 },
  },
];

const FOLDERS: MailFolderRecord[] = [
  { id: 'sys-1', name: 'Archive', kind: 'system', slug: 'archive' },
  {
    id: 'fld-1',
    name: 'Receipts',
    kind: 'custom',
    extraFields: { sortOrder: 4 },
  },
];

describe('MailOrganizationScreen', () => {
  it('protects system items, enforces smart-label switch coupling, validates blank names, and locks double save', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByText, queryByTestId } = await wrap(
      <MailOrganizationScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        kind="labels"
        status="ready"
        canManage
        items={LABELS}
        onSave={onSave}
        onDelete={jest.fn()}
      />
    );

    // System label has badge and no delete button; tapping it does not open editor.
    expect(getByTestId('mail-org-system-badge-sys-inbox')).toBeTruthy();
    expect(queryByTestId('mail-org-delete-sys-inbox')).toBeNull();

    // Open create sheet.
    await fireEvent.press(getByTestId('mail-org-create'));
    expect(getByTestId('mail-org-editor-sheet-labels')).toBeTruthy();

    // Blank name is refused.
    await fireEvent.changeText(getByTestId('mail-org-name-input'), '   ');
    await fireEvent.press(getByTestId('mail-org-save'));
    expect(getByText('Required')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    // Smart labels off keeps auto-apply disabled; turning on then off clears auto-apply.
    const autoApplySwitch = getByTestId('mail-org-auto-apply-switch');
    expect(autoApplySwitch.props.accessibilityState?.disabled).toBe(true);

    await fireEvent.press(getByTestId('mail-org-smart-labels-switch'));
    expect(
      getByTestId('mail-org-auto-apply-switch').props.accessibilityState
        ?.disabled
    ).toBe(false);
    await fireEvent.press(getByTestId('mail-org-auto-apply-switch'));
    expect(
      getByTestId('mail-org-auto-apply-switch').props.accessibilityState
        ?.checked
    ).toBe(true);

    await fireEvent.press(getByTestId('mail-org-smart-labels-switch'));
    expect(
      getByTestId('mail-org-auto-apply-switch').props.accessibilityState
        ?.checked
    ).toBe(false);
    expect(
      getByTestId('mail-org-auto-apply-switch').props.accessibilityState
        ?.disabled
    ).toBe(true);

    // Fill valid label and double-tap save -> submitted once.
    await fireEvent.changeText(
      getByTestId('mail-org-name-input'),
      '  Travel  '
    );
    await fireEvent.changeText(
      getByTestId('mail-org-description-input'),
      'Flights and hotels'
    );
    await fireEvent.press(getByTestId('mail-org-smart-labels-switch'));
    await fireEvent.press(getByTestId('mail-org-save'));
    await fireEvent.press(getByTestId('mail-org-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      name: 'Travel',
      description: 'Flights and hotels',
      aiInstructions: '',
      aiEnabled: true,
      aiAutoApply: false,
    });

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
  });

  it('keeps form open with typed text on failed save, preserves unloaded fields, and merges fresh data into untouched fields', async () => {
    const partialLabel: MailLabelRecord = {
      id: 'lbl-2',
      name: 'Support',
      kind: 'custom',
      color: 'teal',
      aiEnabled: false,
      aiAutoApply: false,
      extraFields: { serverTag: 'keep-me' },
    };
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('Network failure'))
      .mockResolvedValueOnce(undefined);

    const { getByTestId, getByText, rerender } = await wrap(
      <MailOrganizationScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        kind="labels"
        status="ready"
        canManage
        items={[partialLabel]}
        onSave={onSave}
      />
    );

    await fireEvent.press(getByTestId('mail-org-row-lbl-2'));
    await fireEvent.changeText(
      getByTestId('mail-org-name-input'),
      'Customer Care'
    );

    // Fresh data arrives for the same record: touched name stays, untouched description updates.
    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="labels"
          status="ready"
          canManage
          items={[
            {
              ...partialLabel,
              name: 'Support Updated',
              description: 'Synced description',
            },
          ]}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-org-name-input').props.value).toBe(
      'Customer Care'
    );
    expect(getByTestId('mail-org-description-input').props.value).toBe(
      'Synced description'
    );

    // Failed save keeps sheet open with typed text and inline error.
    await fireEvent.press(getByTestId('mail-org-save'));
    expect(getByTestId('mail-org-save-error')).toBeTruthy();
    expect(getByText('Network failure')).toBeTruthy();
    expect(getByTestId('mail-org-name-input').props.value).toBe(
      'Customer Care'
    );

    // Retry succeeds and sends only the changed field with the record id (no untouched or non-schema fields).
    await fireEvent.press(getByTestId('mail-org-save'));
    expect(onSave).toHaveBeenLastCalledWith({
      id: 'lbl-2',
      name: 'Customer Care',
    });
  });

  it('keeps typed text and editing id during momentary items=[] reload, refuses overlong fields with limits, and preserves edits typed during save', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <MailOrganizationScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        kind="labels"
        status="ready"
        canManage
        items={LABELS}
        onSave={onSave}
      />
    );

    await fireEvent.press(getByTestId('mail-org-row-lbl-1'));
    await fireEvent.changeText(
      getByTestId('mail-org-name-input'),
      'Billing & Tax'
    );

    // Momentary reload passes items={[]} -> typed text stays, leaving still asks, and label stays in edit mode.
    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="labels"
          status="loading"
          canManage
          items={[]}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-org-name-input').props.value).toBe(
      'Billing & Tax'
    );
    await fireEvent.press(getByTestId('mail-org-cancel'));
    expect(getByTestId('mail-org-discard-confirm')).toBeTruthy();
    await fireEvent.press(getByTestId('mail-org-discard-cancel'));

    // Overlong name/description/instructions are refused with limits and never silently cut off.
    const longName = 'N'.repeat(81);
    await fireEvent.changeText(getByTestId('mail-org-name-input'), longName);
    await fireEvent.changeText(
      getByTestId('mail-org-description-input'),
      'D'.repeat(501)
    );
    await fireEvent.changeText(
      getByTestId('mail-org-instructions-input'),
      'I'.repeat(4001)
    );
    expect(getByTestId('mail-org-name-input').props.value).toBe(longName);
    await fireEvent.press(getByTestId('mail-org-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(getByText(/80/)).toBeTruthy();
    expect(getByText(/500/)).toBeTruthy();
    expect(getByText(/4000/)).toBeTruthy();

    // Fix fields and save while items=[] -> still sends id: 'lbl-1' (never becomes a create).
    await fireEvent.changeText(
      getByTestId('mail-org-name-input'),
      'Billing & Tax'
    );
    await fireEvent.changeText(
      getByTestId('mail-org-description-input'),
      'Billing and receipts'
    );
    await fireEvent.changeText(
      getByTestId('mail-org-instructions-input'),
      'Apply to invoices'
    );
    await fireEvent.press(getByTestId('mail-org-save'));
    expect(onSave).toHaveBeenCalledWith({
      id: 'lbl-1',
      name: 'Billing & Tax',
    });

    // Typing while save is in flight is not lost and keeps sheet open.
    await fireEvent.changeText(
      getByTestId('mail-org-name-input'),
      'Billing & Tax 2026'
    );
    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
    expect(queryByTestId('mail-org-editor-sheet-labels')).toBeTruthy();
    expect(getByTestId('mail-org-name-input').props.value).toBe(
      'Billing & Tax 2026'
    );
  });

  it('asks before discarding unsaved edits (including after Done) and closes cleanly on scope/mailbox change', async () => {
    let rejectPending!: (error: Error) => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPending = reject;
        })
    );

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailOrganizationScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        kind="folders"
        status="ready"
        canManage
        items={FOLDERS}
        onSave={onSave}
      />
    );

    await fireEvent.press(getByTestId('mail-org-create'));
    await fireEvent.changeText(getByTestId('mail-org-name-input'), 'Taxes');
    await fireEvent(getByTestId('mail-org-name-input'), 'submitEditing');

    // Leaving after Done still asks before discarding.
    await fireEvent.press(getByTestId('mail-org-cancel'));
    expect(getByTestId('mail-org-discard-confirm')).toBeTruthy();
    await fireEvent.press(getByTestId('mail-org-discard-cancel'));
    expect(queryByTestId('mail-org-discard-confirm')).toBeNull();
    expect(getByTestId('mail-org-name-input').props.value).toBe('Taxes');

    // Trigger save, then switch mailbox before it settles -> closes sheet and ignores late error.
    await fireEvent.press(getByTestId('mail-org-save'));
    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          kind="folders"
          status="ready"
          canManage
          items={[]}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await act(async () => {
      rejectPending(new Error('Late error from box-1'));
      await Promise.resolve();
    });

    expect(queryByTestId('mail-org-save-error')).toBeNull();
    expect(queryByTestId('mail-org-name-input')).toBeNull();
  });

  it('names the item when confirming delete, shows inline delete error, and respects permissions and no-permission', async () => {
    const onDelete = jest
      .fn()
      .mockRejectedValueOnce(new Error('Delete blocked'));

    const { getByTestId, getByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="folders"
          status="ready"
          canManage
          items={FOLDERS}
          onSave={jest.fn()}
          onDelete={onDelete}
        />
      );

    await fireEvent.press(getByTestId('mail-org-delete-fld-1'));
    expect(getByText('Delete "Receipts"?')).toBeTruthy();

    await fireEvent.press(getByText('Delete'));
    expect(getByTestId('mail-org-delete-error')).toBeTruthy();
    expect(getByText('Delete blocked')).toBeTruthy();

    // Removing canManage immediately hides create/delete buttons and closes dialogs.
    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="folders"
          status="ready"
          canManage={false}
          items={FOLDERS}
          onSave={jest.fn()}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('mail-org-create')).toBeNull();
    expect(queryByTestId('mail-org-delete-fld-1')).toBeNull();

    // no-permission shows only general Mail title and hides cached items and buttons.
    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="folders"
          status="no-permission"
          canManage
          items={FOLDERS}
          onSave={jest.fn()}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    expect(queryByText('Receipts')).toBeNull();
    expect(queryByTestId('mail-org-create')).toBeNull();
    expect(getByText('Mail requires a @tuturuuu.com account.')).toBeTruthy();
  });

  it('covers loading, empty, error with retry, offline with saved items, and read-only snapshot states', async () => {
    const onRetry = jest.fn();

    const { getByText, getByTestId, rerender } = await wrap(
      <MailOrganizationScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        kind="labels"
        status="loading"
        canManage
        items={[]}
        onSave={jest.fn()}
        onRetry={onRetry}
      />
    );
    expect(getByTestId('mail-org-screen-labels')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="labels"
          status="error"
          canManage
          items={[]}
          onSave={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <MailOrganizationScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          kind="labels"
          status="ready"
          offline
          readOnlySnapshot
          canManage
          items={LABELS}
          onSave={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('mail-org-readonly-banner')).toBeTruthy();
    expect(getByText('Invoices')).toBeTruthy();
  });
});
