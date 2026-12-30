import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatCreateConversationSheet } from './ChatCreateConversationSheet';
import type { ChatDirectoryPerson } from './findTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PEOPLE: ChatDirectoryPerson[] = [
  { id: 'u-lan', displayName: 'Lan Nguyen', handle: '@lan' },
  { id: 'u-minh', displayName: 'Minh Tran', handle: '@minh' },
  { id: 'u-blocked-set', displayName: 'Hidden Person', handle: '@hidden' },
  { id: 'u-blocked-flag', displayName: 'Flagged Block', blocked: true },
  { id: 'u-no-contact', displayName: 'Private User', canContact: false },
];

describe('ChatCreateConversationSheet', () => {
  it('defaults to channel, permits blank title/description, and sets AI flags for AI conversations', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    const { getByTestId } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        onCreate={onCreate}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-ai'));
    await fireEvent.press(getByTestId('chat-create-submit'));

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith({
      type: 'ai',
      aiEnabled: true,
      autoReply: true,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('requires >= 1 participant for direct/group and hides blocked or non-contactable people', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, queryByTestId, queryByText } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        directoryResults={PEOPLE}
        blockedUserIds={['u-blocked-set']}
        onCreate={onCreate}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-direct'));

    // Submit disabled until a participant is selected.
    expect(
      getByTestId('chat-create-submit').props.accessibilityState?.disabled
    ).toBe(true);
    await fireEvent.press(getByTestId('chat-create-submit'));
    expect(onCreate).not.toHaveBeenCalled();

    // Blocked and non-contactable people are never shown.
    expect(getByTestId('chat-create-person-u-lan')).toBeTruthy();
    expect(queryByTestId('chat-create-person-u-blocked-set')).toBeNull();
    expect(queryByTestId('chat-create-person-u-blocked-flag')).toBeNull();
    expect(queryByTestId('chat-create-person-u-no-contact')).toBeNull();
    expect(queryByText('Hidden Person (@hidden)')).toBeNull();

    // Plain-text search treats regex syntax literally.
    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      '.*'
    );
    expect(getByTestId('chat-create-no-directory-results')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'lan'
    );
    await fireEvent.press(getByTestId('chat-create-person-u-lan'));
    await fireEvent.press(getByTestId('chat-create-submit'));

    expect(onCreate).toHaveBeenCalledWith({
      type: 'direct',
      participantUserIds: ['u-lan'],
    });
    const sent = onCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('kind' in sent).toBe(false);
    expect('aiEnabled' in sent).toBe(false);
    expect('autoReply' in sent).toBe(false);
  });

  it('keeps over-limit title, description, and participant selection intact and refuses submit with the server limit', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined);
    const manyPeople: ChatDirectoryPerson[] = Array.from(
      { length: 51 },
      (_, idx) => ({
        id: `u-${idx + 1}`,
        displayName: `Person ${idx + 1}`,
      })
    );
    const overTitle = 'T'.repeat(256);
    const overDesc = 'D'.repeat(2001);

    const { getByTestId, getByText } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        directoryResults={manyPeople}
        onCreate={onCreate}
        onClose={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('chat-create-title'), overTitle);
    expect(getByTestId('chat-create-title').props.value).toBe(overTitle);
    await fireEvent.press(getByTestId('chat-create-submit'));
    expect(onCreate).not.toHaveBeenCalled();
    expect(getByText(/255/)).toBeTruthy();

    await fireEvent.changeText(getByTestId('chat-create-title'), 'Valid');
    await fireEvent.changeText(
      getByTestId('chat-create-description'),
      overDesc
    );
    expect(getByTestId('chat-create-description').props.value).toBe(overDesc);
    await fireEvent.press(getByTestId('chat-create-submit'));
    expect(onCreate).not.toHaveBeenCalled();
    expect(getByText(/2000/)).toBeTruthy();

    await fireEvent.changeText(getByTestId('chat-create-description'), 'Short');
    await fireEvent.press(getByTestId('chat-create-type-group'));
    for (let i = 1; i <= 51; i += 1) {
      await fireEvent.press(getByTestId(`chat-create-person-u-${i}`));
    }
    expect(getByText('Choose up to 50 participants.')).toBeTruthy();
    expect(
      getByTestId('chat-create-person-u-51').props.accessibilityState?.checked
    ).toBe(false);
  });

  it('keeps showing parent-provided directoryResults when onSearchDirectory resolves to void after 1-char typing', async () => {
    const onSearchDirectory = jest.fn().mockResolvedValue(undefined);
    const { getByTestId } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        directoryResults={PEOPLE}
        onSearchDirectory={onSearchDirectory}
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-direct'));
    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'l'
    );
    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'la'
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(onSearchDirectory).toHaveBeenCalledWith('la');
    expect(getByTestId('chat-create-person-u-lan')).toBeTruthy();
  });

  it('treats a null return from onCreate as failure, keeping typed text and chosen people', async () => {
    const onCreate = jest.fn().mockResolvedValue(null);
    const onClose = jest.fn();

    const { getByTestId } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        directoryResults={PEOPLE}
        onCreate={onCreate}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-group'));
    await fireEvent.changeText(getByTestId('chat-create-title'), 'Launch Room');
    await fireEvent.press(getByTestId('chat-create-person-u-lan'));
    await fireEvent.press(getByTestId('chat-create-submit'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('chat-create-error-banner')).toBeTruthy();
    expect(getByTestId('chat-create-title').props.value).toBe('Launch Room');
    expect(
      getByTestId('chat-create-person-u-lan').props.accessibilityState?.checked
    ).toBe(true);
  });

  it('ignores late directory answers for older queries or another scopeKey', async () => {
    let resolveFirst!: (people: ChatDirectoryPerson[]) => void;
    let resolveSecond!: (people: ChatDirectoryPerson[]) => void;
    const onSearchDirectory = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<ChatDirectoryPerson[]>((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<ChatDirectoryPerson[]>((resolve) => {
            resolveSecond = resolve;
          })
      );

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        onSearchDirectory={onSearchDirectory}
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-group'));

    // One-character query does not trigger search.
    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'l'
    );
    expect(onSearchDirectory).not.toHaveBeenCalled();

    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'la'
    );
    await fireEvent.changeText(
      getByTestId('chat-create-participant-search'),
      'mi'
    );
    expect(onSearchDirectory).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecond([{ id: 'u-minh', displayName: 'Minh Tran' }]);
      await Promise.resolve();
    });
    expect(getByTestId('chat-create-person-u-minh')).toBeTruthy();

    // Older query resolves late -> must be ignored.
    await act(async () => {
      resolveFirst([{ id: 'u-lan', displayName: 'Lan Nguyen' }]);
      await Promise.resolve();
    });
    expect(queryByTestId('chat-create-person-u-lan')).toBeNull();
    expect(getByTestId('chat-create-person-u-minh')).toBeTruthy();

    // Switching scopeKey resets form state and calls onClose.
    const onClose = jest.fn();
    await rerender(
      <ThemeProvider mode="light">
        <ChatCreateConversationSheet
          visible
          scopeKey="acct-2:ws-1"
          onSearchDirectory={onSearchDirectory}
          onCreate={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getByTestId('chat-create-title').props.value).toBe('');
  });

  it('keeps chosen people and text on failed creation and blocks double-press submits', async () => {
    let rejectCreate!: (error: Error) => void;
    const onCreate = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectCreate = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        directoryResults={PEOPLE}
        onCreate={onCreate}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('chat-create-type-group'));
    await fireEvent.changeText(getByTestId('chat-create-title'), 'Launch Crew');
    await fireEvent.changeText(
      getByTestId('chat-create-description'),
      'Coordinate release'
    );
    await fireEvent.press(getByTestId('chat-create-person-u-lan'));

    // Double press while in flight sends only once.
    await fireEvent.press(getByTestId('chat-create-submit'));
    await fireEvent.press(getByTestId('chat-create-submit'));
    expect(onCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectCreate(new Error('Network unavailable'));
      await Promise.resolve();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(getByText('Network unavailable')).toBeTruthy();
    expect(getByTestId('chat-create-title').props.value).toBe('Launch Crew');
    expect(getByTestId('chat-create-description').props.value).toBe(
      'Coordinate release'
    );
    expect(
      getByTestId('chat-create-person-u-lan').props.accessibilityState?.checked
    ).toBe(true);
  });

  it('asks before discarding unsaved text via close or Android BackHandler', async () => {
    let backCallback: (() => boolean) | undefined;
    const remove = jest.fn();
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = handler as () => boolean;
        return { remove } as unknown as ReturnType<
          typeof BackHandler.addEventListener
        >;
      });

    const onClose = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        canCreate
        onCreate={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(getByTestId('chat-create-title'), 'Draft room');

    // Trigger Android back button.
    await act(async () => {
      backCallback?.();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(getByText('Discard unsaved changes?')).toBeTruthy();

    await fireEvent.press(getByText('Cancel'));
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('chat-create-title').props.value).toBe('Draft room');

    // Trigger again and confirm discard.
    await act(async () => {
      backCallback?.();
    });
    await fireEvent.press(getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);

    backSpy.mockRestore();
  });

  it('renders loading, empty, error with retry, offline, no-permission, canCreate=false, and Vietnamese copy', async () => {
    const onRetry = jest.fn();

    const denied = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        status="no-permission"
        directoryResults={PEOPLE}
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );
    // General area title only, no people, no form fields, no submit button.
    expect(denied.getByText('Chat')).toBeTruthy();
    expect(denied.getByText('Chat unavailable')).toBeTruthy();
    expect(denied.queryByText('Create conversation')).toBeNull();
    expect(denied.queryByTestId('chat-create-title')).toBeNull();
    expect(denied.queryByTestId('chat-create-submit')).toBeNull();

    const loading = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        status="loading"
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(loading.queryByTestId('chat-create-submit')).toBeNull();

    const errorView = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        status="error"
        onRetry={onRetry}
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );
    await fireEvent.press(errorView.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const readOnlyOfflineVi = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        offline
        canCreate={false}
        locale="vi"
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(readOnlyOfflineVi.getByText('Tạo cuộc trò chuyện')).toBeTruthy();
    expect(readOnlyOfflineVi.getByText('Bạn đang ngoại tuyến')).toBeTruthy();
    expect(
      readOnlyOfflineVi.getByTestId('chat-create-title').props.placeholder
    ).toBe('Tiêu đề cuộc trò chuyện');
    expect(readOnlyOfflineVi.queryByTestId('chat-create-submit')).toBeNull();

    // Omitting canCreate defaults to false (no right given means no right).
    const defaultNoRight = await wrap(
      <ChatCreateConversationSheet
        visible
        scopeKey="acct-1:ws-1"
        onCreate={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(defaultNoRight.queryByTestId('chat-create-submit')).toBeNull();
  });
});
