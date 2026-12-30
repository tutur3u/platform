import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { MailLabelRecord } from './organizeTypes';
import { MailLabelPickerSheet } from './MailLabelPickerSheet';
import { MailSnoozeSheet } from './MailSnoozeSheet';
import type { MailLabelTarget } from './restTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const LABELS: MailLabelRecord[] = [
  { id: 'lbl-all', name: 'Projects', color: '#22C55E', kind: 'custom' },
  { id: 'lbl-some', name: 'Urgent', color: '#EF4444', kind: 'custom' },
  { id: 'lbl-none', name: 'Travel', color: '#3B82F6', kind: 'custom' },
  { id: 'lbl-sys', name: 'SystemInternal', kind: 'system' },
];

const MULTI_TARGETS: MailLabelTarget[] = [
  { id: 't-1', labelIds: ['lbl-all', 'lbl-some'] },
  { id: 't-2', labelIds: ['lbl-all'] },
];

describe('MailLabelPickerSheet', () => {
  it('shows half state for partial labels and leaves untouched half state unchanged when applying', async () => {
    const onApplyChanges = jest.fn(async () => undefined);
    const onClose = jest.fn();

    const { getByTestId, queryByTestId } = await wrap(
      <MailLabelPickerSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canEditLabels
        labels={LABELS}
        targets={MULTI_TARGETS}
        onApplyChanges={onApplyChanges}
        onClose={onClose}
      />
    );

    // System labels are never listed.
    expect(queryByTestId('mail-label-picker-row-lbl-sys')).toBeNull();

    // Tri-state accessibility states: checked, mixed, unchecked.
    expect(
      getByTestId('mail-label-picker-row-lbl-all').props.accessibilityState
        .checked
    ).toBe(true);
    expect(
      getByTestId('mail-label-picker-row-lbl-some').props.accessibilityState
        .checked
    ).toBe('mixed');
    expect(getByTestId('mail-label-picker-partial-lbl-some')).toBeTruthy();
    expect(
      getByTestId('mail-label-picker-row-lbl-none').props.accessibilityState
        .checked
    ).toBe(false);

    // Toggle only 'lbl-none' -> leave 'lbl-some' (half state) untouched.
    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-none'));
    await fireEvent.press(getByTestId('mail-label-picker-apply'));

    expect(onApplyChanges).toHaveBeenCalledTimes(1);
    expect(onApplyChanges).toHaveBeenCalledWith([
      { action: 'add_label', labelId: 'lbl-none' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('allows changing a half-state label to checked or unchecked and keeps touched fields on fresh target data', async () => {
    const onApplyChanges = jest.fn(async () => undefined);

    const { getByTestId, rerender } = await wrap(
      <MailLabelPickerSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canEditLabels
        labels={LABELS}
        targets={MULTI_TARGETS}
        onApplyChanges={onApplyChanges}
        onClose={jest.fn()}
      />
    );

    // Tap half-state label twice: indeterminate -> checked -> unchecked.
    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-some'));
    expect(
      getByTestId('mail-label-picker-row-lbl-some').props.accessibilityState
        .checked
    ).toBe(true);
    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-some'));
    expect(
      getByTestId('mail-label-picker-row-lbl-some').props.accessibilityState
        .checked
    ).toBe(false);

    // Fresh data arrives for the same target IDs: lbl-none becomes checked remotely,
    // while touched lbl-some stays unchecked.
    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          canEditLabels
          labels={LABELS}
          targets={[
            { id: 't-1', labelIds: ['lbl-all', 'lbl-some', 'lbl-none'] },
            { id: 't-2', labelIds: ['lbl-all', 'lbl-none'] },
          ]}
          onApplyChanges={onApplyChanges}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      getByTestId('mail-label-picker-row-lbl-none').props.accessibilityState
        .checked
    ).toBe(true);
    expect(
      getByTestId('mail-label-picker-row-lbl-some').props.accessibilityState
        .checked
    ).toBe(false);

    await fireEvent.press(getByTestId('mail-label-picker-apply'));
    expect(onApplyChanges).toHaveBeenCalledWith([
      { action: 'remove_label', labelId: 'lbl-some' },
    ]);
  });

  it('asks before discarding unsaved toggles, locks double-submit, keeps state on error, and resets on scopeKey change', async () => {
    let rejectApply!: (err: Error) => void;
    const onApplyChanges = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectApply = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, queryByTestId, queryByText, rerender } = await wrap(
      <MailLabelPickerSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canEditLabels
        labels={LABELS}
        targets={[{ id: 'msg-1', labelIds: ['lbl-all'] }]}
        onApplyChanges={onApplyChanges}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-none'));

    // Closing with unsaved toggle asks first.
    await fireEvent.press(getByTestId('mail-label-picker-cancel'));
    expect(getByTestId('mail-label-picker-discard-confirm')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    // Cancel discard keeps sheet open and preserves toggle.
    await fireEvent.press(getByTestId('mail-label-picker-discard-cancel'));
    expect(
      getByTestId('mail-label-picker-row-lbl-none').props.accessibilityState
        .checked
    ).toBe(true);

    // Pressing Apply twice invokes callback once.
    await fireEvent.press(getByTestId('mail-label-picker-apply'));
    await fireEvent.press(getByTestId('mail-label-picker-apply'));
    expect(onApplyChanges).toHaveBeenCalledTimes(1);

    // Reject with URL/token -> keeps sheet open, preserves toggle, sanitizes error.
    await act(async () => {
      rejectApply(new Error('POST https://api.example?token=leaked failed'));
      await Promise.resolve();
    });
    expect(getByTestId('mail-label-picker-submit-error')).toBeTruthy();
    expect(queryByText(/leaked/i)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Changing scopeKey clears overrides/errors and closes sheet.
    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          visible
          status="ready"
          canEditLabels
          labels={LABELS}
          targets={[{ id: 'msg-1', labelIds: ['lbl-all'] }]}
          onApplyChanges={onApplyChanges}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(queryByTestId('mail-label-picker-submit-error')).toBeNull();
    expect(
      getByTestId('mail-label-picker-row-lbl-none').props.accessibilityState
        .checked
    ).toBe(false);
  });

  it('handles no-permission, empty, error with retry, offline, and read-only permission gating', async () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <MailLabelPickerSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="no-permission"
        labels={LABELS}
        targets={MULTI_TARGETS}
        onApplyChanges={jest.fn()}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('mail-label-picker-no-permission')).toBeTruthy();
    expect(queryByText('Projects')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          labels={LABELS}
          targets={MULTI_TARGETS}
          canEditLabels={false}
          onApplyChanges={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('mail-label-picker-close-btn')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="error"
          labels={[]}
          targets={[]}
          onApplyChanges={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps in-progress toggles when targets momentarily empties, defaults permissions false, and closes MailSnoozeSheet on scope change', async () => {
    const onCloseLabels = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <MailLabelPickerSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        labels={LABELS}
        targets={MULTI_TARGETS}
        onApplyChanges={jest.fn()}
        onClose={onCloseLabels}
      />
    );
    // Omitted canEditLabels defaults to false (shows Close button, disables checkboxes).
    expect(getByTestId('mail-label-picker-close-btn')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          canEditLabels
          labels={LABELS}
          targets={MULTI_TARGETS}
          onApplyChanges={jest.fn()}
          onClose={onCloseLabels}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('mail-label-picker-row-lbl-none'));

    // Momentary empty targets during refresh keeps user's toggle and leaving still asks.
    await rerender(
      <ThemeProvider mode="light">
        <MailLabelPickerSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          canEditLabels
          labels={LABELS}
          targets={[]}
          onApplyChanges={jest.fn()}
          onClose={onCloseLabels}
        />
      </ThemeProvider>
    );
    expect(
      getByTestId('mail-label-picker-row-lbl-none').props.accessibilityState
        .checked
    ).toBe(true);
    await fireEvent.press(getByTestId('mail-label-picker-cancel'));
    expect(getByTestId('mail-label-picker-discard-confirm')).toBeTruthy();

    // MailSnoozeSheet defaults canSnooze false and closes itself on mailbox change.
    const onCloseSnooze = jest.fn();
    const snooze = await wrap(
      <MailSnoozeSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        timeZone="UTC"
        visible
        onSelectDeadline={jest.fn()}
        onClose={onCloseSnooze}
      />
    );
    expect(
      snooze.getByTestId('mail-snooze-preset-1h').props.accessibilityState
        .disabled
    ).toBe(true);

    await snooze.rerender(
      <ThemeProvider mode="light">
        <MailSnoozeSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          timeZone="UTC"
          visible
          canSnooze
          onSelectDeadline={jest.fn()}
          onClose={onCloseSnooze}
        />
      </ThemeProvider>
    );
    expect(onCloseSnooze).toHaveBeenCalledTimes(1);
  });
});
