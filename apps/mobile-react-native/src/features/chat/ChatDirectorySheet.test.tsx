import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatDirectorySheet } from './ChatDirectorySheet';
import type { ChatFriendRequestsData, ChatUserProfile } from './peopleTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ADA: ChatUserProfile = {
  id: 'ada',
  displayName: 'Ada Lovelace',
  handle: '@ada',
};
const GRACE: ChatUserProfile = {
  id: 'grace',
  displayName: 'Grace Hopper',
  handle: '@grace',
};
const ME: ChatUserProfile = { id: 'me', displayName: 'Me' };

const REQUESTS: ChatFriendRequestsData = {
  incoming: [
    {
      id: 'req-ada',
      requesterUserId: 'ada',
      recipientUserId: 'me',
      requester: ADA,
      recipient: ME,
      status: 'pending',
    },
    {
      id: 'req-grace',
      requesterUserId: 'grace',
      recipientUserId: 'me',
      requester: GRACE,
      recipient: ME,
      status: 'pending',
    },
  ],
  outgoing: [
    {
      id: 'req-out',
      requesterUserId: 'me',
      recipientUserId: 'linh',
      requester: ME,
      recipient: { id: 'linh', displayName: 'Linh Tran' },
      status: 'pending',
      pendingSync: true,
    },
  ],
  accepted: [
    {
      id: 'req-acc',
      requesterUserId: 'me',
      recipientUserId: 'minh',
      requester: ME,
      recipient: { id: 'minh', displayName: 'Minh Nguyen' },
      status: 'accepted',
    },
  ],
};

describe('ChatDirectorySheet', () => {
  it('hides blocked users from directory and friend requests and enforces 2-char minimum search', async () => {
    const onSearchPeople = jest.fn();
    const onReportUser = jest.fn();
    const onBlockUser = jest.fn();

    const { getByText, queryByText, getByTestId } = await wrap(
      <ChatDirectorySheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        directoryUsers={[ADA, GRACE]}
        friendRequests={REQUESTS}
        blockedUserIds={['ada']}
        onSearchPeople={onSearchPeople}
        onReportUser={onReportUser}
        onBlockUser={onBlockUser}
        onClose={jest.fn()}
      />
    );

    expect(queryByText('Ada Lovelace')).toBeNull();
    expect(queryByText('Ada Lovelace -> Me')).toBeNull();
    expect(getByText('Grace Hopper')).toBeTruthy();
    expect(getByText('Grace Hopper -> Me')).toBeTruthy();
    expect(getByText('Me -> Linh Tran')).toBeTruthy();
    expect(getByText('Waiting to sync')).toBeTruthy();
    expect(getByText('Me -> Minh Nguyen')).toBeTruthy();

    // 1-character search clears query; 2+ characters triggers search.
    await fireEvent.changeText(getByTestId('chat-directory-search'), 'g');
    expect(onSearchPeople).toHaveBeenLastCalledWith('');
    await fireEvent.changeText(getByTestId('chat-directory-search'), 'gr');
    expect(onSearchPeople).toHaveBeenLastCalledWith('gr');

    // Incoming safety icons open report/block for the requester.
    await fireEvent.press(getByTestId('chat-friend-report-req-grace'));
    expect(onReportUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'grace', displayName: 'Grace Hopper' })
    );
    await fireEvent.press(getByTestId('chat-friend-block-req-grace'));
    expect(onBlockUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'grace', displayName: 'Grace Hopper' })
    );
  });

  it('keeps typed email on failure, locks duplicate submits, and clears only on success', async () => {
    let resolveSend: (() => void) | undefined;
    const onSend = jest
      .fn<Promise<void>, [string]>()
      .mockRejectedValueOnce(new Error('server refused'))
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveSend = resolve;
          })
      );

    const { getByTestId, getByText } = await wrap(
      <ChatDirectorySheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        directoryUsers={[]}
        friendRequests={{ incoming: [], outgoing: [], accepted: [] }}
        onSendFriendRequest={onSend}
        onClose={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('chat-directory-email'), 'invalid');
    await fireEvent.press(getByTestId('chat-directory-send-request'));
    expect(getByText('Enter a valid email address.')).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();

    await fireEvent.changeText(
      getByTestId('chat-directory-email'),
      'grace@example.com'
    );
    await fireEvent.press(getByTestId('chat-directory-send-request'));
    await act(async () => {
      await Promise.resolve();
    });

    // Failure keeps the typed email and displays inline error.
    expect(getByText("Couldn't finish that. Try again.")).toBeTruthy();
    expect(getByTestId('chat-directory-email').props.value).toBe(
      'grace@example.com'
    );

    // Double-press sends only once while promise is open.
    await fireEvent.press(getByTestId('chat-directory-send-request'));
    await fireEvent.press(getByTestId('chat-directory-send-request'));
    expect(onSend).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSend?.();
      await Promise.resolve();
    });
    expect(getByTestId('chat-directory-email').props.value).toBe('');
    expect(getByText('Friend request sent')).toBeTruthy();
  });

  it('resets state, clears parent search, closes on scopeKey change, and hides people, inputs, and dialogs on no-permission', async () => {
    const onClose = jest.fn();
    const onSearchPeople = jest.fn();
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const { getByTestId, getByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <ChatDirectorySheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          directoryUsers={[GRACE]}
          friendRequests={REQUESTS}
          onSearchPeople={onSearchPeople}
          onClose={onClose}
        />
      );

    await fireEvent.changeText(getByTestId('chat-directory-email'), 'a@b.com');
    await fireEvent.changeText(getByTestId('chat-directory-search'), 'gr');

    await rerender(
      <ThemeProvider mode="light">
        <ChatDirectorySheet
          visible
          scopeKey="acct-2:ws-2"
          status="ready"
          directoryUsers={[GRACE]}
          friendRequests={REQUESTS}
          onSearchPeople={onSearchPeople}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSearchPeople).toHaveBeenLastCalledWith('');
    expect(getByTestId('chat-directory-email').props.value).toBe('');
    expect(getByTestId('chat-directory-search').props.value).toBe('');

    // Open discard dialog, then revoke permission -> dialog must hide immediately.
    await fireEvent.changeText(getByTestId('chat-directory-email'), 'x@y.com');
    const backCallback = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backCallback?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(getByText('Discard unsaved changes?')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatDirectorySheet
          visible
          scopeKey="acct-2:ws-2"
          status="no-permission"
          directoryUsers={[GRACE]}
          friendRequests={REQUESTS}
          onSearchPeople={onSearchPeople}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(queryByText('Discard unsaved changes?')).toBeNull();
    expect(getByText('Directory')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Grace Hopper')).toBeNull();
    expect(queryByTestId('chat-directory-email')).toBeNull();
    addSpy.mockRestore();
  });

  it('renders Vietnamese labels and retry on error state', async () => {
    const onRetry = jest.fn();
    const { getByText } = await wrap(
      <ChatDirectorySheet
        visible
        scopeKey="acct-1:ws-1"
        status="error"
        locale="vi"
        directoryUsers={[]}
        friendRequests={{ incoming: [], outgoing: [], accepted: [] }}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    expect(getByText('Danh bạ')).toBeTruthy();
    expect(getByText('Đã xảy ra lỗi')).toBeTruthy();
    await fireEvent.press(getByText('Thử lại'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('asks before discarding unsaved email text after Done and on Android back button', async () => {
    const onClose = jest.fn();
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const { getByTestId, getByText } = await wrap(
      <ChatDirectorySheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        directoryUsers={[]}
        friendRequests={{ incoming: [], outgoing: [], accepted: [] }}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(
      getByTestId('chat-directory-email'),
      'draft@example.com'
    );
    await fireEvent(getByTestId('chat-directory-email'), 'submitEditing');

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
