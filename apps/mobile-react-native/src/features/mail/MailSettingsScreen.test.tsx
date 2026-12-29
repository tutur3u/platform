import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailSettingsScreen } from './MailSettingsScreen';
import {
  buildMailSettingsDraft,
  buildMailSettingsFormPayload,
  computeMailSettingsPatch,
  decodeMailPrimaryAction,
  decodeMailSwipeAction,
  DEFAULT_MAIL_READING_PREFERENCES,
  DEFAULT_MAIL_SWIPE_PREFERENCES,
  type MailMailboxSettings,
} from './mailSettingsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PERSONAL_SETTINGS: MailMailboxSettings = {
  senderName: 'Alex Nguyen',
  signatureText: 'Best regards',
  signatureHtml: '<b>Best regards</b>',
  aiInstructions: 'Keep replies brief',
  autoDraftEnabled: false,
  outboundProviderOverride: null,
  automation: {
    smartLabelsEnabled: true,
    forwarding: { mode: 'off' },
    customAutomationFlag: 'keep-nested',
  },
  hiddenServerField: 'preserve-me',
};

const GROUP_SETTINGS: MailMailboxSettings = {
  senderName: 'Support Team',
  signatureText: 'Support',
  signatureHtml: null,
  aiInstructions: '',
  autoDraftEnabled: false,
  outboundProviderOverride: 'cloudflare',
  groupPolicy: {
    posting: 'members',
    attachments: 'organization',
    sendAs: 'managers',
    historyEnabled: false,
  },
};

describe('mailSettingsTypes helpers', () => {
  it('computes minimal PATCH diffs, keeps HTML signature on plain edit, and preserves hidden fields', () => {
    const baseline = buildMailSettingsFormPayload(
      buildMailSettingsDraft(PERSONAL_SETTINGS),
      PERSONAL_SETTINGS
    );
    const editedPlainOnly = buildMailSettingsFormPayload(
      {
        ...buildMailSettingsDraft(PERSONAL_SETTINGS),
        signatureText: 'Updated',
      },
      PERSONAL_SETTINGS
    );
    expect(computeMailSettingsPatch(baseline, editedPlainOnly)).toEqual({
      signatureText: 'Updated',
    });
    expect(editedPlainOnly.hiddenServerField).toBe('preserve-me');

    const noHtmlSource: MailMailboxSettings = {
      senderName: 'Before',
      signatureText: 'Old',
      signatureHtml: null,
    };
    const noHtmlBaseline = buildMailSettingsFormPayload(
      buildMailSettingsDraft(noHtmlSource),
      noHtmlSource
    );
    const clearedPlain = buildMailSettingsFormPayload(
      { ...buildMailSettingsDraft(noHtmlSource), signatureText: '' },
      noHtmlSource
    );
    expect(computeMailSettingsPatch(noHtmlBaseline, clearedPlain)).toEqual({
      signatureText: '',
      signatureHtml: null,
    });

    expect(decodeMailPrimaryAction('reply')).toBe('archive');
    expect(decodeMailPrimaryAction('markUnread')).toBe('markUnread');
    expect(decodeMailSwipeAction('removed', 'archive')).toBe('archive');
    expect(decodeMailSwipeAction('snooze', 'archive')).toBe('snooze');
  });

  it('saves automation changes on non-group mailboxes when server sends groupPolicy: null', () => {
    const serverPersonal: MailMailboxSettings = {
      ...PERSONAL_SETTINGS,
      groupPolicy: null,
    };
    const baseline = buildMailSettingsFormPayload(
      buildMailSettingsDraft(serverPersonal),
      serverPersonal
    );
    const updated = buildMailSettingsFormPayload(
      {
        ...buildMailSettingsDraft(serverPersonal),
        smartLabelsEnabled: false,
        forwardingMode: 'mailbox',
        forwardTo: '  desk@tuturuuu.com ',
      },
      serverPersonal
    );

    expect(computeMailSettingsPatch(baseline, updated)).toEqual({
      automation: {
        smartLabelsEnabled: false,
        forwarding: {
          mode: 'mailbox',
          address: 'desk@tuturuuu.com',
        },
      },
    });
  });

  it('emits only strict schema keys for groupPolicy and keeps historyEnabled false', () => {
    const serverGroupWithExtras: MailMailboxSettings = {
      ...GROUP_SETTINGS,
      groupPolicy: {
        posting: 'members',
        attachments: 'organization',
        sendAs: 'managers',
        historyEnabled: true,
        unexpectedServerField: 'must-not-be-sent',
      },
    };
    const baseline = buildMailSettingsFormPayload(
      buildMailSettingsDraft(serverGroupWithExtras),
      serverGroupWithExtras
    );
    const updated = buildMailSettingsFormPayload(
      {
        ...buildMailSettingsDraft(serverGroupWithExtras),
        groupPosting: 'managers',
      },
      serverGroupWithExtras
    );

    const patch = computeMailSettingsPatch(baseline, updated);
    expect(patch).toEqual({
      groupPolicy: {
        posting: 'managers',
        attachments: 'organization',
        sendAs: 'managers',
        historyEnabled: false,
      },
    });
    expect(Object.keys(patch.groupPolicy ?? {}).sort()).toEqual([
      'attachments',
      'historyEnabled',
      'posting',
      'sendAs',
    ]);
  });
});

describe('MailSettingsScreen', () => {
  it('shows Reading controls only for viewers and hides Members from Organize for admins', async () => {
    const onOpenBlockedSenders = jest.fn();
    const onOpenLabels = jest.fn();
    const onOpenFolders = jest.fn();

    const { getByTestId, queryByTestId, queryByText, rerender } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        mailboxAddress="viewer@tuturuuu.com"
        status="ready"
        canManage={false}
        initialSettings={null}
        readingPreferences={DEFAULT_MAIL_READING_PREFERENCES}
        onChangeReadingPreferences={jest.fn()}
        swipePreferences={DEFAULT_MAIL_SWIPE_PREFERENCES}
        onChangeSwipePreferences={jest.fn()}
        onOpenBlockedSenders={onOpenBlockedSenders}
        onOpenLabels={onOpenLabels}
        onOpenFolders={onOpenFolders}
      />
    );

    expect(getByTestId('mail-settings-after-archive')).toBeTruthy();
    expect(getByTestId('mail-settings-swipe-actions')).toBeTruthy();
    expect(queryByTestId('mail-settings-sender-name')).toBeNull();
    expect(queryByTestId('mail-settings-save-icon')).toBeNull();
    expect(queryByTestId('mail-settings-blocked-senders')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          mailboxAddress="owner@tuturuuu.com"
          status="ready"
          canManage
          initialSettings={PERSONAL_SETTINGS}
          readingPreferences={DEFAULT_MAIL_READING_PREFERENCES}
          onChangeReadingPreferences={jest.fn()}
          swipePreferences={DEFAULT_MAIL_SWIPE_PREFERENCES}
          onChangeSwipePreferences={jest.fn()}
          onSave={jest.fn()}
          onOpenBlockedSenders={onOpenBlockedSenders}
          onOpenLabels={onOpenLabels}
          onOpenFolders={onOpenFolders}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-settings-sender-name')).toBeTruthy();
    expect(getByTestId('mail-settings-blocked-senders')).toBeTruthy();
    expect(getByTestId('mail-settings-labels')).toBeTruthy();
    expect(getByTestId('mail-settings-folders')).toBeTruthy();
    expect(queryByText('Members')).toBeNull();

    await fireEvent.press(getByTestId('mail-settings-blocked-senders'));
    expect(onOpenBlockedSenders).toHaveBeenCalledTimes(1);
  });

  it('disables server inputs and hides Save for read-only cached snapshots', async () => {
    const { getByTestId, getByText, queryByTestId } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage={false}
        readOnlySnapshot
        initialSettings={PERSONAL_SETTINGS}
      />
    );

    expect(
      getByText('Saved settings are read-only until access can be verified.')
    ).toBeTruthy();
    expect(getByTestId('mail-settings-sender-name').props.editable).toBe(false);
    expect(queryByTestId('mail-settings-save-icon')).toBeNull();
    expect(queryByTestId('mail-settings-save-button')).toBeNull();
    expect(queryByTestId('mail-settings-blocked-senders')).toBeNull();
  });

  it('keeps touched fields and updates untouched fields when fresh settings arrive', async () => {
    const onSave = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={PERSONAL_SETTINGS}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'In-progress edit'
    );

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          status="ready"
          canManage
          initialSettings={{
            ...PERSONAL_SETTINGS,
            senderName: 'Server Updated',
            signatureText: 'New web signature',
          }}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-settings-sender-name').props.value).toBe(
      'In-progress edit'
    );
    expect(getByTestId('mail-settings-signature').props.value).toBe(
      'New web signature'
    );

    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(onSave).toHaveBeenCalledWith(
      { senderName: 'In-progress edit' },
      expect.objectContaining({
        senderName: 'In-progress edit',
        signatureText: 'New web signature',
        hiddenServerField: 'preserve-me',
      })
    );
  });

  it('resets drafts, closes open sheets, and ignores late saves when scopeKey changes', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onSaveSuccess = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={PERSONAL_SETTINGS}
        swipePreferences={DEFAULT_MAIL_SWIPE_PREFERENCES}
        onChangeSwipePreferences={jest.fn()}
        onSave={onSave}
        onSaveSuccess={onSaveSuccess}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'Old account edit'
    );
    await fireEvent.press(getByTestId('mail-settings-swipe-actions'));
    expect(getByTestId('mail-swipe-actions-sheet')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsScreen
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          status="ready"
          canManage
          initialSettings={null}
          swipePreferences={DEFAULT_MAIL_SWIPE_PREFERENCES}
          onChangeSwipePreferences={jest.fn()}
          onSave={onSave}
          onSaveSuccess={onSaveSuccess}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('mail-settings-sender-name')).toBeNull();

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
    expect(onSaveSuccess).not.toHaveBeenCalled();
  });

  it('asks before leaving with unsaved text via header Back and Android back after Done', async () => {
    let hardwareBackCallback: (() => boolean) | undefined;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    const onBack = jest.fn();
    const { getByTestId, getByLabelText, getByText } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={PERSONAL_SETTINGS}
        onSave={jest.fn()}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'Unsaved sender'
    );
    await fireEvent(getByTestId('mail-settings-sender-name'), 'submitEditing');

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('mail-settings-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(getByText('Cancel'));
    expect(onBack).not.toHaveBeenCalled();

    await act(async () => {
      const handled = hardwareBackCallback?.();
      expect(handled).toBe(true);
    });
    expect(getByTestId('mail-settings-discard-dialog')).toBeTruthy();

    await fireEvent.press(getByText('Discard changes'));
    expect(onBack).toHaveBeenCalledTimes(1);

    addSpy.mockRestore();
  });

  it('deduplicates double save, keeps typed text on failed save, and locks queued saves', async () => {
    let rejectFirst: ((err: Error) => void) | undefined;
    const onSave = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockResolvedValueOnce('queued');
    const onSaveSuccess = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={PERSONAL_SETTINGS}
        onSave={onSave}
        onSaveSuccess={onSaveSuccess}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'Keep my text'
    );
    await fireEvent.press(getByTestId('mail-settings-save-button'));
    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectFirst?.(new Error('Network unavailable'));
      await Promise.resolve();
    });

    expect(getByText('Network unavailable')).toBeTruthy();
    expect(getByTestId('mail-settings-sender-name').props.value).toBe(
      'Keep my text'
    );
    expect(onSaveSuccess).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(getByText('Waiting to sync')).toBeTruthy();
    expect(getByTestId('mail-settings-sender-name').props.editable).toBe(false);
    expect(onSaveSuccess).not.toHaveBeenCalled();
  });

  it('shows group permissions for group mailboxes, preserves historyEnabled, and hides server fields on no-permission', async () => {
    const onSave = jest.fn();
    const { getByTestId, queryByTestId, getByText, queryByText, rerender } =
      await wrap(
        <MailSettingsScreen
          scopeKey="acct-1:ws-1"
          mailboxId="group-1"
          mailboxAddress="support@tuturuuu.com"
          status="ready"
          canManage
          initialSettings={GROUP_SETTINGS}
          onSave={onSave}
        />
      );

    expect(getByTestId('mail-settings-group-posting')).toBeTruthy();
    expect(getByTestId('mail-settings-group-attachments')).toBeTruthy();
    expect(getByTestId('mail-settings-group-send-as')).toBeTruthy();
    expect(queryByTestId('mail-settings-smart-labels')).toBeNull();
    expect(queryByTestId('mail-settings-forwarding')).toBeNull();

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'Support Desk'
    );
    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(onSave).toHaveBeenCalledWith(
      { senderName: 'Support Desk' },
      expect.objectContaining({
        groupPolicy: expect.objectContaining({ historyEnabled: false }),
      })
    );

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsScreen
          scopeKey="acct-1:ws-1"
          mailboxId="group-1"
          mailboxAddress="support@tuturuuu.com"
          status="no-permission"
          canManage
          initialSettings={GROUP_SETTINGS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(getByText('Mail settings')).toBeTruthy();
    expect(getByText('Mail requires a @tuturuuu.com account.')).toBeTruthy();
    expect(queryByText('support@tuturuuu.com')).toBeNull();
    expect(queryByTestId('mail-settings-save-icon')).toBeNull();
    expect(queryByTestId('mail-settings-sender-name')).toBeNull();
    expect(queryByTestId('mail-settings-after-archive')).toBeNull();
  });

  it('revokes and clears server fields on non-MFA 403 save denial and recovers on Retry', async () => {
    const onRetry = jest.fn();
    const onSave = jest.fn().mockRejectedValue({
      statusCode: 403,
      message: 'Forbidden',
    });

    const { getByTestId, queryByTestId, getByText } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={PERSONAL_SETTINGS}
        onSave={onSave}
        onRetry={onRetry}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-settings-sender-name'),
      'Denied edit'
    );
    await fireEvent.press(getByTestId('mail-settings-save-button'));

    expect(queryByTestId('mail-settings-sender-name')).toBeNull();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('saves Smart labels and hides group permissions when right is absent', async () => {
    const onSave = jest.fn().mockResolvedValue('saved');
    const serverPersonal: MailMailboxSettings = {
      ...PERSONAL_SETTINGS,
      groupPolicy: null,
    };

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailSettingsScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        canManage
        initialSettings={serverPersonal}
        onSave={onSave}
      />
    );

    await fireEvent(
      getByTestId('mail-settings-smart-labels'),
      'valueChange',
      false
    );
    await fireEvent.press(getByTestId('mail-settings-save-button'));
    expect(onSave).toHaveBeenCalledWith(
      {
        automation: {
          smartLabelsEnabled: false,
          forwarding: { mode: 'off' },
        },
      },
      expect.objectContaining({
        automation: {
          smartLabelsEnabled: false,
          forwarding: { mode: 'off' },
        },
      })
    );

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsScreen
          scopeKey="acct-1:ws-1"
          mailboxId="group-1"
          status="ready"
          canManage={false}
          readOnlySnapshot
          initialSettings={GROUP_SETTINGS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('mail-settings-group-posting')).toBeNull();
    expect(queryByTestId('mail-settings-group-attachments')).toBeNull();
    expect(queryByTestId('mail-settings-group-send-as')).toBeNull();
  });
});
