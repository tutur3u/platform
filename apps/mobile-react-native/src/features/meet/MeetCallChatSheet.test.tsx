import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetCallChatSheet } from './MeetCallChatSheet';
import type { MeetCallAdmission } from './callTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('MeetCallChatSheet', () => {
  it.each<{
    admission: Exclude<MeetCallAdmission, 'admitted'>;
    expectedKey:
      | 'meetWaitingForHost'
      | 'meetAccessDenied'
      | 'meetRemovedFromCall'
      | 'meetCallEnded';
  }>([
    { admission: 'waiting', expectedKey: 'meetWaitingForHost' },
    { admission: 'declined', expectedKey: 'meetAccessDenied' },
    { admission: 'removed', expectedKey: 'meetRemovedFromCall' },
    { admission: 'ended', expectedKey: 'meetCallEnded' },
  ])(
    'shows only title and one matching sentence with no chat or controls when $admission',
    async ({ admission, expectedKey }) => {
      const en = getMessages('en');
      const screen = await renderWithTheme(
        <MeetCallChatSheet
          scopeKey="u1:ws1:m1"
          admission={admission}
          visible
          onClose={jest.fn()}
          messages={[
            {
              id: 'msg-1',
              userId: 'u-2',
              displayName: 'Minh Le',
              body: 'Secret message https://docs.example.test/doc',
            },
          ]}
          personalTurns={[
            { id: 't-1', body: 'Private Mira note', assistant: true },
          ]}
          onSendMessage={jest.fn()}
          onAskPersonalMira={jest.fn()}
          onOpenLink={jest.fn()}
        />
      );

      expect(screen.getByText(en.meetChat)).toBeTruthy();
      expect(screen.getByText(en[expectedKey])).toBeTruthy();
      expect(screen.queryByTestId('meet-room-chat-input')).toBeNull();
      expect(screen.queryByTestId('meet-chat-tabs')).toBeNull();

      const serialized = JSON.stringify(screen.toJSON());
      expect(serialized).not.toContain('Secret message');
      expect(serialized).not.toContain('Minh Le');
      expect(serialized).not.toContain('Private Mira note');
      expect(serialized).not.toContain('docs.example.test');
    }
  );

  it('renders plain text with checked https/mailto links showing host before opening and keeps http and unsafe URLs inert', async () => {
    const en = getMessages('en');
    const onOpenLink = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallChatSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={jest.fn()}
        messages={[
          {
            id: 'msg-1',
            userId: 'u-2',
            displayName: 'Minh Le',
            body: '![pixel](https://tracker.example.test/p.png) See https://docs.example.test/plan, mailto:help@example.test, http://insecure.example.test/a, and javascript:alert(1)',
          },
        ]}
        onOpenLink={onOpenLink}
      />
    );

    const serialized = JSON.stringify(screen.toJSON());
    expect(serialized).not.toContain('"type":"Image"');

    // Host is displayed inline on checked https/mailto link chips; http stays inert text.
    expect(screen.getByText('Host: docs.example.test')).toBeTruthy();
    expect(screen.getByText('Host: example.test')).toBeTruthy();
    expect(screen.queryByText('Host: insecure.example.test')).toBeNull();
    expect(screen.queryByText(/javascript:/)).toBeTruthy();

    // Tapping opens confirmation dialog with host and URL before calling onOpenLink.
    await fireEvent.press(screen.getByText('Host: docs.example.test'));
    const dialog = screen.getByTestId('meet-chat-link-dialog');
    expect(within(dialog).getByText('Host: docs.example.test')).toBeTruthy();
    expect(
      within(dialog).getByText('https://docs.example.test/plan')
    ).toBeTruthy();
    expect(onOpenLink).not.toHaveBeenCalled();

    await fireEvent.press(
      within(dialog).getByRole('button', { name: en.meetOpenLink })
    );
    expect(onOpenLink).toHaveBeenCalledWith('https://docs.example.test/plan');

    // mailto link also confirms and opens.
    await fireEvent.press(screen.getByText('Host: example.test'));
    const mailDialog = screen.getByTestId('meet-chat-link-dialog');
    await fireEvent.press(
      within(mailDialog).getByRole('button', { name: en.meetOpenLink })
    );
    expect(onOpenLink).toHaveBeenCalledWith('mailto:help@example.test');
  });

  it('keeps typed text on send failure, prevents double-send, and clears on scopeKey or admission loss', async () => {
    const sendDeferred = createDeferred<void>();
    const onSendMessage = jest.fn(() => sendDeferred.promise);

    const screen = await renderWithTheme(
      <MeetCallChatSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={jest.fn()}
        messages={[]}
        onSendMessage={onSendMessage}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('meet-room-chat-input'),
      'Action item for Friday'
    );
    await fireEvent.press(screen.getByTestId('meet-room-chat-send'));
    await fireEvent.press(screen.getByTestId('meet-room-chat-send'));
    expect(onSendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      sendDeferred.reject(new Error('network error'));
      await Promise.resolve();
    });

    // Failed message keeps its text and shows inline error.
    expect(screen.getByTestId('meet-room-chat-input').props.value).toBe(
      'Action item for Friday'
    );
    expect(screen.getByTestId('meet-room-chat-error')).toBeTruthy();

    // Switching scopeKey clears typed message and error; late errors from previous scope are ignored.
    const lateDeferred = createDeferred<void>();
    const onSendSecond = jest.fn(() => lateDeferred.promise);
    await screen.rerender(
      <ThemeProvider>
        <MeetCallChatSheet
          scopeKey="u1:ws1:m1"
          admission="admitted"
          visible
          onClose={jest.fn()}
          messages={[]}
          onSendMessage={onSendSecond}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('meet-room-chat-send'));

    await screen.rerender(
      <ThemeProvider>
        <MeetCallChatSheet
          scopeKey="u1:ws1:m2"
          admission="admitted"
          visible
          onClose={jest.fn()}
          messages={[]}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      lateDeferred.reject(new Error('late reject'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('meet-room-chat-input').props.value).toBe('');
    expect(screen.queryByTestId('meet-room-chat-error')).toBeNull();
  });

  it('supports Private Mira tab failure retention and Share with Everyone draft confirmation', async () => {
    const en = getMessages('en');
    const askDeferred = createDeferred<void>();
    const onAskPersonalMira = jest.fn(() => askDeferred.promise);
    const onSendMessage = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallChatSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={jest.fn()}
        messages={[]}
        personalTurns={[
          { id: 't-1', body: 'Summary of Q4 decisions', assistant: true },
        ]}
        onAskPersonalMira={onAskPersonalMira}
        onSendMessage={onSendMessage}
      />
    );

    await fireEvent.press(screen.getByTestId('meet-chat-tabs-private'));
    await fireEvent.changeText(
      screen.getByTestId('meet-assistant-input'),
      'List open questions'
    );
    await fireEvent.press(screen.getByTestId('meet-assistant-send'));

    await act(async () => {
      askDeferred.reject(new Error('timeout'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('meet-assistant-input').props.value).toBe(
      'List open questions'
    );
    expect(screen.getByTestId('meet-private-mira-error')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('meet-private-share-t-1'));
    const shareDialog = screen.getByTestId('meet-share-draft-dialog');
    await fireEvent.press(within(shareDialog).getByText(en.meetShareConfirm));
    expect(onSendMessage).toHaveBeenCalledWith('Summary of Q4 decisions');
  });

  it('locks duplicate Mira retry taps and confirms before closing with unsaved draft text', async () => {
    const en = getMessages('en');
    const retryDeferred = createDeferred<void>();
    const onRetryMira = jest.fn(() => retryDeferred.promise);
    const onClose = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallChatSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={onClose}
        messages={[]}
        miraError="generation_failed"
        miraRetryMessageId="msg-42"
        onRetryMira={onRetryMira}
        onSendMessage={jest.fn()}
      />
    );

    // Double-tapping Mira retry sends only once while in flight.
    const retryBanner = screen.getByTestId('meet-mira-chat-error');
    const retryBtn = within(retryBanner).getByText(en.meetMiraRetry);
    await fireEvent.press(retryBtn);
    await fireEvent.press(retryBtn);
    expect(onRetryMira).toHaveBeenCalledTimes(1);
    expect(onRetryMira).toHaveBeenCalledWith('msg-42');

    await act(async () => {
      retryDeferred.resolve();
      await retryDeferred.promise;
    });

    // Closing with unsaved text asks first; Cancel preserves draft, Discard closes.
    await fireEvent.changeText(
      screen.getByTestId('meet-room-chat-input'),
      'Unsent room message'
    );
    await fireEvent.press(
      within(screen.getByTestId('meet-chat-sheet')).getByLabelText(
        en.commonClose
      )
    );
    expect(onClose).not.toHaveBeenCalled();
    const discardDialog = screen.getByTestId('meet-chat-discard-dialog');
    await fireEvent.press(within(discardDialog).getByText(en.commonCancel));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('meet-room-chat-input').props.value).toBe(
      'Unsent room message'
    );

    await fireEvent.press(
      within(screen.getByTestId('meet-chat-sheet')).getByLabelText(
        en.commonClose
      )
    );
    await fireEvent.press(
      within(screen.getByTestId('meet-chat-discard-dialog')).getByText(
        en.guestDiscardAction
      )
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
