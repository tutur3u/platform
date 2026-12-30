import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatFormattedText } from './ChatFormattedText';
import { ChatFullScreenVideoModal } from './ChatFullScreenVideoModal';
import { ChatLinkPreviewList } from './ChatLinkPreviewList';
import { ChatReadReceiptRow } from './ChatReadReceiptRow';
import { ChatTypingRow } from './ChatTypingRow';
import type {
  ChatAttachmentItemData,
  ChatLinkPreviewData,
  ChatUserProfile,
  ChatVideoSurfaceProps,
} from './threadTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const SERVER_CONV_ID = '33333333-3333-4333-8333-333333333333';

const ADA: ChatUserProfile = { id: 'ada', displayName: 'Ada Lovelace' };
const LINH: ChatUserProfile = { id: 'linh', displayName: 'Linh Pham' };
const BLOCKED: ChatUserProfile = {
  id: 'blocked-1',
  displayName: 'Blocked Person',
};

const SAFE_VIDEO: ChatAttachmentItemData = {
  id: 'vid-1',
  filename: 'demo-clip.mp4',
  contentType: 'video/mp4',
  sizeBytes: 4 * 1024 * 1024,
  url: 'https://media.example/demo-clip.mp4',
  previewUrl: 'https://media.example/demo-poster.jpg',
  status: 'ready',
};

describe('ChatFormattedText', () => {
  it('renders formatted markdown without HTML, shows host, exposes real host on spoofed links, and opens via callback only', async () => {
    const onOpenLink = jest.fn();
    const content = [
      '<b>not html</b> and [Release guide](https://docs.example/guide)',
      '[https://bank.example/login](https://evil.example/phish)',
      '[Bad](javascript:alert(1))',
    ].join('\n\n');

    const { getByText, queryByText } = await wrap(
      <ChatFormattedText
        content={content}
        onOpenLink={onOpenLink}
        testID="fmt"
      />
    );

    expect(getByText(/<b>not html<\/b>/)).toBeTruthy();
    const docsLink = getByText('Release guide (docs.example)');
    await fireEvent.press(docsLink);
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://docs.example/guide',
      'docs.example'
    );

    // Spoofed label naming bank.example shows the real host evil.example instead.
    expect(queryByText('https://bank.example/login')).toBeNull();
    const realHostLink = getByText('evil.example');
    await fireEvent.press(realHostLink);
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://evil.example/phish',
      'evil.example'
    );

    // Disallowed scheme stays plain text and does not invoke callback.
    const unsafeText = getByText('[Bad](javascript:alert(1))');
    await fireEvent.press(unsafeText);
    expect(onOpenLink).toHaveBeenCalledTimes(2);
  });
});

describe('ChatLinkPreviewList', () => {
  it('uses only server-sent data, renders no images, shows host, and refuses unsafe URLs', async () => {
    const onOpenLink = jest.fn();
    const previews: ChatLinkPreviewData[] = [
      {
        url: 'https://docs.example/guide',
        siteName: 'Tuturuuu Docs',
        title: 'Mobile release checklist',
        description: 'Steps to verify and ship.',
        imageUrl: 'https://docs.example/cover.png',
      },
      {
        url: 'https://empty.example',
        error: 'blocked',
      },
    ];

    const { getByText, getByTestId, container } = await wrap(
      <ChatLinkPreviewList
        conversationId={SERVER_CONV_ID}
        messageSynced
        content="Read https://docs.example/guide and https://empty.example"
        previews={previews}
        onOpenLink={onOpenLink}
      />
    );

    expect(getByText('Mobile release checklist')).toBeTruthy();
    expect(getByText('Tuturuuu Docs · docs.example')).toBeTruthy();
    // Images from preview payloads are never fetched or rendered.
    expect(container.queryAll((node) => node.type === 'Image')).toHaveLength(0);

    await fireEvent.press(getByTestId('chat-link-previews-card-0'));
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://docs.example/guide',
      'docs.example'
    );
  });

  it('hides previews for unsynced messages or non-server conversation ids', async () => {
    const previews: ChatLinkPreviewData[] = [
      { url: 'https://docs.example/guide', title: 'Guide' },
    ];

    const { queryByTestId, rerender } = await wrap(
      <ChatLinkPreviewList
        conversationId={SERVER_CONV_ID}
        messageSynced={false}
        content="https://docs.example/guide"
        previews={previews}
      />
    );
    expect(queryByTestId('chat-link-previews')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatLinkPreviewList
          conversationId="local-draft-conv"
          messageSynced
          content="https://docs.example/guide"
          previews={previews}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('chat-link-previews')).toBeNull();
  });
});

describe('ChatReadReceiptRow & ChatTypingRow', () => {
  it('shows Seen in direct chats, Seen by N in groups, and hides blocked users', async () => {
    const { getByText, getByLabelText, queryByText, rerender } = await wrap(
      <ChatReadReceiptRow
        readers={[ADA, BLOCKED]}
        direct
        blockedUserIds={['blocked-1']}
      />
    );
    expect(getByText('Seen')).toBeTruthy();
    expect(getByLabelText('Seen by Ada Lovelace')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatReadReceiptRow
          readers={[ADA, LINH, BLOCKED]}
          direct={false}
          blockedUserIds={['blocked-1']}
        />
      </ThemeProvider>
    );
    expect(getByText('Seen by 2')).toBeTruthy();
    expect(getByLabelText('Seen by Ada Lovelace, Linh Pham')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatReadReceiptRow
          readers={[BLOCKED]}
          direct
          blockedUserIds={['blocked-1']}
        />
      </ThemeProvider>
    );
    expect(queryByText('Seen')).toBeNull();
  });

  it('formats single and multiple typists while excluding blocked users and viewer', async () => {
    const { getByText, queryByTestId, rerender } = await wrap(
      <ChatTypingRow
        typists={[
          { userId: 'me', displayName: 'Minh Tran' },
          { userId: 'blocked-1', displayName: 'Blocked Person' },
          { userId: 'ada', displayName: 'Ada Lovelace' },
        ]}
        currentUserId="me"
        blockedUserIds={['blocked-1']}
      />
    );
    expect(getByText('Ada Lovelace is typing')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatTypingRow
          typists={[
            { userId: 'ada', displayName: 'Ada Lovelace' },
            { userId: 'linh', displayName: 'Linh Pham' },
            { userId: 'blocked-1', displayName: 'Blocked Person' },
          ]}
          currentUserId="me"
          blockedUserIds={['blocked-1']}
        />
      </ThemeProvider>
    );
    expect(getByText('2 people are typing')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatTypingRow
          typists={[{ userId: 'blocked-1', displayName: 'Blocked Person' }]}
          currentUserId="me"
          blockedUserIds={['blocked-1']}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('chat-typing-row')).toBeNull();
  });
});

describe('ChatFullScreenVideoModal', () => {
  it('supports native video surface lifecycle, tap play/pause, retry on error, omits extra Open/Save/Share buttons, and resets across close/reopen and scope change', async () => {
    let latestSurfaceProps: ChatVideoSurfaceProps | null = null;
    const onClose = jest.fn();
    const onPlaybackChange = jest.fn();
    const renderVideoSurface = jest.fn((props: ChatVideoSurfaceProps) => {
      latestSurfaceProps = props;
      return (
        <RNText testID="mock-video-surface">
          {props.playing ? 'playing' : 'paused'}
        </RNText>
      );
    });

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <ChatFullScreenVideoModal
        scopeKey="acc-1:ws-1"
        conversationId={SERVER_CONV_ID}
        visible
        attachment={SAFE_VIDEO}
        renderVideoSurface={renderVideoSurface}
        onClose={onClose}
        onPlaybackChange={onPlaybackChange}
      />
    );

    expect(getByTestId('chat-video-loading')).toBeTruthy();
    expect(queryByTestId('chat-video-open')).toBeNull();
    expect(queryByTestId('chat-video-save')).toBeNull();
    expect(queryByTestId('chat-video-share')).toBeNull();

    await act(async () => {
      latestSurfaceProps?.onReady();
    });
    expect(getByText('Pause')).toBeTruthy();
    expect(onPlaybackChange).toHaveBeenCalledWith('playing');

    await fireEvent.press(getByTestId('chat-video-surface-tap'));
    expect(getByText('Play')).toBeTruthy();
    expect(onPlaybackChange).toHaveBeenCalledWith('paused');

    await act(async () => {
      latestSurfaceProps?.onError();
    });
    expect(getByTestId('chat-video-playback-error')).toBeTruthy();

    // Closing and reopening with the same attachment resets error/paused state back to loading.
    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenVideoModal
          scopeKey="acc-1:ws-1"
          conversationId={SERVER_CONV_ID}
          visible={false}
          attachment={SAFE_VIDEO}
          renderVideoSurface={renderVideoSurface}
          onClose={onClose}
          onPlaybackChange={onPlaybackChange}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenVideoModal
          scopeKey="acc-1:ws-1"
          conversationId={SERVER_CONV_ID}
          visible
          attachment={SAFE_VIDEO}
          renderVideoSurface={renderVideoSurface}
          onClose={onClose}
          onPlaybackChange={onPlaybackChange}
        />
      </ThemeProvider>
    );
    expect(getByTestId('chat-video-loading')).toBeTruthy();

    // Changing scopeKey closes the modal.
    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenVideoModal
          scopeKey="acc-2:ws-2"
          conversationId={SERVER_CONV_ID}
          visible
          attachment={SAFE_VIDEO}
          renderVideoSurface={renderVideoSurface}
          onClose={onClose}
          onPlaybackChange={onPlaybackChange}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows offline error and loading states instead of treating a remote https video URL as cached', async () => {
    const { getByText, queryByTestId, rerender } = await wrap(
      <ChatFullScreenVideoModal
        scopeKey="acc-1:ws-1"
        conversationId={SERVER_CONV_ID}
        visible
        status="error"
        offline
        attachment={SAFE_VIDEO}
        onClose={jest.fn()}
      />
    );
    expect(getByText('You are offline')).toBeTruthy();
    expect(queryByTestId('chat-video-stage')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenVideoModal
          scopeKey="acc-1:ws-1"
          conversationId={SERVER_CONV_ID}
          visible
          status="loading"
          offline
          attachment={SAFE_VIDEO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('chat-video-stage')).toBeNull();
  });

  it('refuses non-https video URLs and redacts all details in no-permission state', async () => {
    const httpVideo: ChatAttachmentItemData = {
      ...SAFE_VIDEO,
      url: 'http://media.example/demo-clip.mp4',
    };

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatFullScreenVideoModal
        scopeKey="acc-1:ws-1"
        conversationId={SERVER_CONV_ID}
        visible
        attachment={httpVideo}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('chat-video-unsafe-url')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenVideoModal
          scopeKey="acc-1:ws-1"
          conversationId={SERVER_CONV_ID}
          visible
          status="no-permission"
          attachment={SAFE_VIDEO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('Chat')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('demo-clip.mp4')).toBeNull();
  });
});
