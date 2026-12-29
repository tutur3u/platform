import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatAttachmentCard } from './ChatAttachmentViews';
import { ChatFullScreenMediaModal } from './ChatFullScreenMediaModal';
import {
  formatChatFileSize,
  resolveSafeHttpsUrl,
  type ChatAttachmentItemData,
} from './messageTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const SAFE_PDF: ChatAttachmentItemData = {
  id: 'att-1',
  filename: 'release-plan.pdf',
  path: 'ws-1/conv-1/release-plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 1536 * 1024,
  url: 'https://files.example/release-plan.pdf',
  status: 'ready',
};

const SAFE_PHOTO: ChatAttachmentItemData = {
  id: 'att-photo',
  filename: 'diagram.png',
  path: 'ws-1/conv-1/diagram.png',
  contentType: 'image/png',
  sizeBytes: 420 * 1024,
  url: 'https://media.example/diagram.png',
  previewUrl: 'https://media.example/diagram-thumb.png',
  status: 'ready',
};

const SAFE_VIDEO_NO_POSTER: ChatAttachmentItemData = {
  id: 'att-video',
  filename: 'demo.mp4',
  path: 'ws-1/conv-1/demo.mp4',
  contentType: 'video/mp4',
  sizeBytes: 3 * 1024 * 1024,
  url: 'https://media.example/demo.mp4',
  status: 'ready',
};

describe('attachment helpers and ChatAttachmentCard', () => {
  it('accepts only checked https URLs from the shared parser and formats sizes', () => {
    expect(resolveSafeHttpsUrl('https://media.example/a.png')).toBe(
      'https://media.example/a.png'
    );
    expect(resolveSafeHttpsUrl('http://media.example/a.png')).toBeNull();
    expect(resolveSafeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(resolveSafeHttpsUrl('file:///etc/passwd')).toBeNull();
    expect(
      resolveSafeHttpsUrl('https://user:pass@media.example/a.png')
    ).toBeNull();
    expect(resolveSafeHttpsUrl('/relative/path.png')).toBeNull();

    expect(formatChatFileSize(512)).toBe('512 B');
    expect(formatChatFileSize(1536)).toBe('1.5 KB');
    expect(formatChatFileSize(12 * 1024)).toBe('12 KB');
    expect(formatChatFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
    expect(formatChatFileSize(0)).toBeNull();
  });

  it('opens non-media files by tapping the file row when permitted and omits extra Save/Share buttons', async () => {
    const onOpen = jest.fn();

    const { getByText, getByTestId, queryByTestId } = await wrap(
      <ChatAttachmentCard attachment={SAFE_PDF} canOpen onOpen={onOpen} />
    );

    expect(getByText('release-plan.pdf')).toBeTruthy();
    expect(getByText('1.5 MB')).toBeTruthy();
    expect(queryByTestId('chat-attachment-save-att-1')).toBeNull();
    expect(queryByTestId('chat-attachment-share-att-1')).toBeNull();

    await fireEvent.press(getByTestId('chat-attachment-open-att-1'));
    expect(onOpen).toHaveBeenCalledWith(
      SAFE_PDF,
      'https://files.example/release-plan.pdf'
    );
  });

  it('renders a video placeholder instead of Image when a video has no previewUrl and opens media preview on tap', async () => {
    const onPreviewMedia = jest.fn();

    const { getByTestId, queryByTestId } = await wrap(
      <ChatAttachmentCard
        attachment={SAFE_VIDEO_NO_POSTER}
        canOpen
        onPreviewMedia={onPreviewMedia}
      />
    );

    expect(getByTestId('chat-attachment-media-att-video')).toBeTruthy();
    expect(
      getByTestId('chat-attachment-video-placeholder-att-video')
    ).toBeTruthy();
    expect(queryByTestId('chat-attachment-image-att-video')).toBeNull();

    await fireEvent.press(getByTestId('chat-attachment-media-att-video'));
    expect(onPreviewMedia).toHaveBeenCalledWith(
      SAFE_VIDEO_NO_POSTER,
      'https://media.example/demo.mp4'
    );
  });

  it('guards async file open errors against attachment changes so errors never leak onto a recycled row', async () => {
    let rejectOpen!: (err: Error) => void;
    const onOpen = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOpen = reject;
        })
    );

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <ChatAttachmentCard attachment={SAFE_PDF} canOpen onOpen={onOpen} />
    );

    await fireEvent.press(getByTestId('chat-attachment-open-att-1'));

    await rerender(
      <ThemeProvider mode="light">
        <ChatAttachmentCard
          attachment={{ ...SAFE_PDF, id: 'att-2', filename: 'other.pdf' }}
          canOpen
          onOpen={onOpen}
        />
      </ThemeProvider>
    );

    await act(async () => {
      rejectOpen(new Error('open failed'));
      await Promise.resolve();
    });

    expect(queryByTestId('chat-attachment-action-error-att-2')).toBeNull();
  });

  it('refuses non-https attachment URLs and never calls onOpen', async () => {
    const unsafeFile: ChatAttachmentItemData = {
      ...SAFE_PDF,
      id: 'att-unsafe',
      url: 'http://insecure.example/spec.pdf',
    };
    const onOpen = jest.fn();

    const { getByTestId, queryByTestId } = await wrap(
      <ChatAttachmentCard attachment={unsafeFile} canOpen onOpen={onOpen} />
    );

    expect(getByTestId('chat-attachment-unsafe-att-unsafe')).toBeTruthy();
    expect(queryByTestId('chat-attachment-open-att-unsafe')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows uploading, queued, and failed states with retry action', async () => {
    const onRetryAttachment = jest.fn();
    const failedFile: ChatAttachmentItemData = {
      ...SAFE_PDF,
      id: 'att-failed',
      status: 'failed',
      errorMessage: 'Network interrupted',
    };

    const { getByText, getByTestId, rerender } = await wrap(
      <ChatAttachmentCard
        attachment={failedFile}
        canOpen
        onRetryAttachment={onRetryAttachment}
      />
    );

    expect(getByText('Upload failed')).toBeTruthy();
    expect(getByText('Network interrupted')).toBeTruthy();
    await fireEvent.press(getByTestId('chat-attachment-retry-att-failed'));
    expect(onRetryAttachment).toHaveBeenCalledWith('att-failed');

    await rerender(
      <ThemeProvider mode="light">
        <ChatAttachmentCard
          attachment={{ ...SAFE_PDF, id: 'att-up', status: 'uploading' }}
          canOpen
        />
      </ThemeProvider>
    );
    expect(getByText('Uploading')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatAttachmentCard
          attachment={{ ...SAFE_PDF, id: 'att-q', status: 'queued' }}
          canOpen
        />
      </ThemeProvider>
    );
    expect(getByText('Waiting to sync')).toBeTruthy();
  });
});

describe('ChatFullScreenMediaModal', () => {
  it('displays checked https image with zoom controls, omits extra Open/Save/Share buttons, and resets zoom across close and reopen', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <ChatFullScreenMediaModal
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        attachment={SAFE_PHOTO}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('chat-media-image')).toBeTruthy();
    expect(queryByTestId('chat-media-open')).toBeNull();
    expect(queryByTestId('chat-media-save')).toBeNull();
    expect(queryByTestId('chat-media-share')).toBeNull();

    await fireEvent.press(getByTestId('chat-media-zoom-in'));
    expect(
      getByTestId('chat-media-zoom-reset').props.accessibilityState?.disabled
    ).toBe(false);

    // Closing and reopening with the same attachment resets zoom back to 1.
    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible={false}
          attachment={SAFE_PHOTO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible
          attachment={SAFE_PHOTO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      getByTestId('chat-media-zoom-reset').props.accessibilityState?.disabled
    ).toBe(true);
  });

  it('shows offline error and loading states instead of treating a remote https URL as locally cached', async () => {
    const { getByText, queryByTestId, rerender } = await wrap(
      <ChatFullScreenMediaModal
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        status="error"
        offline
        attachment={SAFE_PHOTO}
        onClose={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(queryByTestId('chat-media-image')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible
          status="loading"
          offline
          attachment={SAFE_PHOTO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('chat-media-image')).toBeNull();
  });

  it('refuses non-https media URLs and hides all details in no-permission state', async () => {
    const unsafePhoto: ChatAttachmentItemData = {
      ...SAFE_PHOTO,
      url: 'http://media.example/diagram.png',
      previewUrl: 'http://media.example/diagram-thumb.png',
    };

    const { getByTestId, getByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible
          attachment={unsafePhoto}
          onClose={jest.fn()}
        />
      );

    expect(getByTestId('chat-media-unsafe-url')).toBeTruthy();
    expect(queryByTestId('chat-media-image')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible
          status="no-permission"
          attachment={SAFE_PHOTO}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('Chat')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('diagram.png')).toBeNull();
  });

  it('closes when scopeKey or conversationId changes', async () => {
    const onClose = jest.fn();

    const { rerender } = await wrap(
      <ChatFullScreenMediaModal
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        attachment={SAFE_PHOTO}
        onClose={onClose}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <ChatFullScreenMediaModal
          scopeKey="acc-1:ws-1"
          conversationId="conv-2"
          visible
          attachment={SAFE_PHOTO}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
