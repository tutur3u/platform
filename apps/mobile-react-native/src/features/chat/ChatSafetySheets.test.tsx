import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatBlockSheet } from './ChatBlockSheet';
import { ChatBlockedPeopleSheet } from './ChatBlockedPeopleSheet';
import { ChatReportSheet } from './ChatReportSheet';
import type { ChatBlockedUserItem, ChatUserProfile } from './peopleTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ADA: ChatUserProfile = { id: 'ada', displayName: 'Ada Lovelace' };
const GRACE: ChatUserProfile = { id: 'grace', displayName: 'Grace Hopper' };
const SERVER_UUID = '11111111-2222-4333-8444-555555555555';

describe('ChatReportSheet', () => {
  it('names the person, keeps typed reason on refusal, handles 429 rate limits, and submits wire payload', async () => {
    const onSubmitReport = jest
      .fn()
      .mockRejectedValueOnce({ statusCode: 429 })
      .mockResolvedValueOnce({ reportId: 'r-1', blocked: true });
    const onReported = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <ChatReportSheet
        visible
        scopeKey="acct-1:ws-1"
        subject={ADA}
        message={{ id: 'msg-1', conversationId: SERVER_UUID }}
        onSubmitReport={onSubmitReport}
        onReported={onReported}
        onClose={onClose}
      />
    );

    expect(getByText('Report message')).toBeTruthy();
    expect(
      getByText(
        "Ada Lovelace won't be told. Our team reviews reports and removes content that breaks the community guidelines."
      )
    ).toBeTruthy();
    expect(getByTestId('chat-report-details').props.placeholder).toBe(
      'Tell us what happened'
    );

    // Send disabled until a reason is selected.
    await fireEvent.press(getByTestId('chat-report-send'));
    expect(onSubmitReport).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('chat-report-reason-harassment'));
    await fireEvent.changeText(
      getByTestId('chat-report-details'),
      '  Repeated threats  '
    );

    // 429 refusal: nothing closes, onReported NOT called, reason & details stay.
    await fireEvent.press(getByTestId('chat-report-send'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(getByText('Too many reports. Try again later.')).toBeTruthy();
    expect(onReported).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('chat-report-details').props.value).toBe(
      '  Repeated threats  '
    );

    // Second attempt succeeds with trimmed payload and default alsoBlock: true.
    await fireEvent.press(getByTestId('chat-report-send'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmitReport).toHaveBeenLastCalledWith(
      {
        subjectType: 'message',
        conversationId: SERVER_UUID,
        messageId: 'msg-1',
        reason: 'harassment',
        details: 'Repeated threats',
        alsoBlock: true,
      },
      ADA
    );
    expect(onReported).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes and resets when person or scopeKey changes, ignores late answers, blocks offline send, and hides person and open dialogs on no-permission', async () => {
    let resolveLate: (() => void) | undefined;
    const onSubmitReport = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLate = resolve;
        })
    );
    const onReported = jest.fn();
    const onClose = jest.fn();
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');

    const { getByTestId, getByText, queryByText, queryByTestId, rerender } =
      await wrap(
        <ChatReportSheet
          visible
          scopeKey="acct-1:ws-1"
          subject={ADA}
          offerBlock={false}
          onSubmitReport={onSubmitReport}
          onReported={onReported}
          onClose={onClose}
        />
      );

    expect(queryByTestId('chat-report-also-block')).toBeNull();
    await fireEvent.press(getByTestId('chat-report-reason-spam'));
    await fireEvent.changeText(
      getByTestId('chat-report-details'),
      'Spam links'
    );
    await fireEvent.press(getByTestId('chat-report-send'));

    // Switch person before promise resolves -> draft resets, sheet closes, and late answer is ignored.
    await rerender(
      <ThemeProvider mode="light">
        <ChatReportSheet
          visible
          scopeKey="acct-1:ws-1"
          subject={GRACE}
          offerBlock
          onSubmitReport={onSubmitReport}
          onReported={onReported}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveLate?.();
      await Promise.resolve();
    });

    expect(onReported).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getByTestId('chat-report-details').props.value).toBe('');
    expect(getByText('Report Grace Hopper')).toBeTruthy();

    // Switching scopeKey also closes the open sheet.
    await rerender(
      <ThemeProvider mode="light">
        <ChatReportSheet
          visible
          scopeKey="acct-2:ws-2"
          offline
          subject={GRACE}
          onSubmitReport={onSubmitReport}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(getByTestId('chat-report-offline')).toBeTruthy();
    await fireEvent.press(getByTestId('chat-report-reason-other'));
    await fireEvent.press(getByTestId('chat-report-send'));
    expect(onSubmitReport).toHaveBeenCalledTimes(1);

    // Open discard dialog then flip to no-permission -> dialog and person name hide immediately.
    const backCallback = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backCallback?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(getByText('Discard unsaved changes?')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatReportSheet
          visible
          scopeKey="acct-2:ws-2"
          status="no-permission"
          subject={GRACE}
          onSubmitReport={onSubmitReport}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(queryByText('Discard unsaved changes?')).toBeNull();
    expect(getByText('Report')).toBeTruthy();
    expect(queryByText('Report Grace Hopper')).toBeNull();
    expect(queryByTestId('chat-report-send')).toBeNull();
    addSpy.mockRestore();
  });

  it('asks before discarding unsaved report input on Android back button', async () => {
    const onClose = jest.fn();
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const { getByTestId, getByText } = await wrap(
      <ChatReportSheet
        visible
        scopeKey="acct-1:ws-1"
        subject={ADA}
        onSubmitReport={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('chat-report-reason-spam'));
    await fireEvent.changeText(
      getByTestId('chat-report-details'),
      'Unsent details'
    );

    const backCallback = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backCallback?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });

    expect(getByText('Discard unsaved changes?')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
    addSpy.mockRestore();
  });
});

describe('ChatBlockSheet', () => {
  it('names the person, keeps sheet open on refusal without marking blocked, and resets on scopeKey change', async () => {
    const onConfirmBlock = jest
      .fn()
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValueOnce(undefined);
    const onBlocked = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatBlockSheet
        visible
        scopeKey="acct-1:ws-1"
        user={ADA}
        onConfirmBlock={onConfirmBlock}
        onBlocked={onBlocked}
        onClose={onClose}
      />
    );

    expect(getByText('Block Ada Lovelace?')).toBeTruthy();
    expect(
      getByText("They can't message you or send you friend requests.")
    ).toBeTruthy();

    await fireEvent.press(getByTestId('chat-block-also-report'));
    await fireEvent.press(getByTestId('chat-block-confirm'));
    await act(async () => {
      await Promise.resolve();
    });

    // Refusal leaves sheet open and does not invoke onBlocked.
    expect(getByText("Couldn't block. Try again.")).toBeTruthy();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Retry succeeds and carries alsoReport: true.
    await fireEvent.press(getByTestId('chat-block-confirm'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onBlocked).toHaveBeenCalledWith({ user: ADA, alsoReport: true });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Switching user closes and clears the open block sheet.
    await rerender(
      <ThemeProvider mode="light">
        <ChatBlockSheet
          visible
          scopeKey="acct-1:ws-1"
          user={GRACE}
          onConfirmBlock={onConfirmBlock}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);

    // Switching scopeKey also closes; no-permission hides the person's name.
    await rerender(
      <ThemeProvider mode="light">
        <ChatBlockSheet
          visible
          scopeKey="acct-2:ws-2"
          status="no-permission"
          user={ADA}
          onConfirmBlock={onConfirmBlock}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(queryByText('Block Ada Lovelace?')).toBeNull();
    expect(getByText('Chat unavailable')).toBeTruthy();
  });
});

describe('ChatBlockedPeopleSheet', () => {
  const BLOCKED: ChatBlockedUserItem[] = [
    { userId: 'ada', displayName: 'Ada Lovelace' },
    { userId: 'nameless', displayName: '   ' },
  ];

  it('handles unblock lock, keeps person on failure, and covers empty, offline, error, no-permission, and Vietnamese', async () => {
    let resolveUnblock: (() => void) | undefined;
    const onUnblock = jest
      .fn()
      .mockRejectedValueOnce(new Error('refused'))
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveUnblock = resolve;
          })
      );
    const onRetry = jest.fn();

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatBlockedPeopleSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        blockedUsers={BLOCKED}
        onUnblock={onUnblock}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    expect(getByText('Ada Lovelace')).toBeTruthy();
    expect(getByText('Unknown')).toBeTruthy();

    // Failure keeps person in list and shows localized error banner.
    await fireEvent.press(getByTestId('chat-unblock-ada'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(getByText("Couldn't unblock. Try again.")).toBeTruthy();
    expect(getByText('Ada Lovelace')).toBeTruthy();

    // Double-tap Unblock calls once while in flight.
    await fireEvent.press(getByTestId('chat-unblock-ada'));
    await fireEvent.press(getByTestId('chat-unblock-ada'));
    expect(onUnblock).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveUnblock?.();
      await Promise.resolve();
    });
    expect(getByText('Ada Lovelace unblocked')).toBeTruthy();

    // Empty state in Vietnamese.
    await rerender(
      <ThemeProvider mode="light">
        <ChatBlockedPeopleSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          locale="vi"
          blockedUsers={[]}
          onUnblock={onUnblock}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Người đã chặn')).toBeTruthy();
    expect(getByText('Bạn chưa chặn ai')).toBeTruthy();

    // no-permission hides blocked people completely.
    await rerender(
      <ThemeProvider mode="light">
        <ChatBlockedPeopleSheet
          visible
          scopeKey="acct-2:ws-2"
          status="no-permission"
          blockedUsers={BLOCKED}
          onUnblock={onUnblock}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Ada Lovelace')).toBeNull();
  });

  it('closes and ignores late unblock completion after scopeKey changes and disables unblock offline', async () => {
    let resolveLate: (() => void) | undefined;
    const onUnblock = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLate = resolve;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, queryByText, rerender } = await wrap(
      <ChatBlockedPeopleSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        blockedUsers={BLOCKED}
        onUnblock={onUnblock}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('chat-unblock-ada'));

    await rerender(
      <ThemeProvider mode="light">
        <ChatBlockedPeopleSheet
          visible
          scopeKey="acct-2:ws-2"
          status="ready"
          offline
          blockedUsers={BLOCKED}
          onUnblock={onUnblock}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveLate?.();
      await Promise.resolve();
    });
    expect(queryByText('Ada Lovelace unblocked')).toBeNull();

    // Offline disables unblock taps.
    await fireEvent.press(getByTestId('chat-unblock-ada'));
    expect(onUnblock).toHaveBeenCalledTimes(1);
  });
});
