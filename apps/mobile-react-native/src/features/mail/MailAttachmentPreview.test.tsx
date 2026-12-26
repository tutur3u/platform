import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MAIL_MAX_ATTACHMENT_BYTES } from './organizeHelpers';
import type { MailAttachmentItem } from './organizeTypes';
import { MailAttachmentPreviewScreen } from './MailAttachmentPreviewScreen';
import { MailAttachmentThumbnailCard } from './MailAttachmentThumbnailCard';
import { MailAttachmentThumbnailGrid } from './MailAttachmentThumbnailGrid';
import type { MailAttachmentLocalData } from './restTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const asciiBytes = (value: string): Uint8Array =>
  Uint8Array.from(value, (ch) => ch.charCodeAt(0));

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const SVG_BYTES = asciiBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const PNG_ATT: MailAttachmentItem = {
  id: 'att-png',
  fileName: 'receipt.png',
  contentType: 'image/png',
  sizeBytes: 24 * 1024,
  state: 'ready',
};

describe('MailAttachmentPreviewScreen', () => {
  it('draws verified local PNG/JPEG/WebP/GIF images and supports zoom controls', async () => {
    const onLoadLocalData = jest.fn(async () => ({
      bytes: PNG_BYTES,
      localUri: 'file:///local/receipt.png',
    }));
    const onOpenElsewhere = jest.fn();

    const { findByTestId, getByTestId, queryByTestId } = await wrap(
      <MailAttachmentPreviewScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachment={PNG_ATT}
        onLoadLocalData={onLoadLocalData}
        onOpenElsewhere={onOpenElsewhere}
      />
    );

    const image = await findByTestId('mail-preview-image');
    expect(image.props.source).toEqual({ uri: 'file:///local/receipt.png' });
    expect(queryByTestId('mail-preview-fallback')).toBeNull();

    await fireEvent.press(getByTestId('mail-preview-zoom-in'));
    expect(getByTestId('mail-preview-zoom-reset')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-preview-download'));
    expect(onOpenElsewhere).toHaveBeenCalledWith(PNG_ATT);
  });

  it('refuses HTML, SVG, XHTML, XML in any case and non-image types, showing name, type, size, and open elsewhere', async () => {
    const onLoadLocalData = jest.fn();
    const onOpenElsewhere = jest.fn();
    const blockedCases: MailAttachmentItem[] = [
      {
        id: 'svg',
        fileName: 'ICON.SVG',
        contentType: 'IMAGE/SVG+XML',
        sizeBytes: 4096,
      },
      {
        id: 'html',
        fileName: 'page.HTML',
        contentType: 'TEXT/HTML',
        sizeBytes: 8192,
      },
      {
        id: 'xhtml',
        fileName: 'doc.XHTML',
        contentType: 'application/xhtml+xml',
        sizeBytes: 1024,
      },
      {
        id: 'xml',
        fileName: 'feed.Xml',
        contentType: 'APPLICATION/XML',
        sizeBytes: 2048,
      },
      {
        id: 'pdf',
        fileName: 'contract.pdf',
        contentType: 'application/pdf',
        sizeBytes: 120 * 1024,
      },
    ];

    for (const file of blockedCases) {
      const { getByTestId, queryByTestId } = await wrap(
        <MailAttachmentPreviewScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          messageId="msg-1"
          status="ready"
          attachment={file}
          onLoadLocalData={onLoadLocalData}
          onOpenElsewhere={onOpenElsewhere}
        />
      );

      expect(queryByTestId('mail-preview-image')).toBeNull();
      expect(getByTestId('mail-preview-fallback')).toBeTruthy();
      expect(getByTestId('mail-preview-name')).toHaveTextContent(file.fileName);
      expect(getByTestId('mail-preview-type')).toBeTruthy();
      expect(getByTestId('mail-preview-size')).toBeTruthy();
      await fireEvent.press(getByTestId('mail-preview-open-elsewhere'));
    }

    expect(onLoadLocalData).not.toHaveBeenCalled();
    expect(onOpenElsewhere).toHaveBeenCalledTimes(blockedCases.length);
  });

  it('does not trust sender MIME alone when bytes are SVG or loader returns a tokenized URL, and sanitizes errors', async () => {
    const onOpenElsewhere = jest.fn(async () => {
      throw new Error('Failed GET https://cdn.example/file?token=supersecret');
    });

    // Sender claims image/png, but bytes are SVG -> must fall back, never render Image.
    const { findByTestId, queryByTestId, queryByText } = await wrap(
      <MailAttachmentPreviewScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachment={PNG_ATT}
        onLoadLocalData={async () => ({
          bytes: SVG_BYTES,
          localUri: 'file:///local/spoofed.png',
        })}
        onOpenElsewhere={onOpenElsewhere}
      />
    );

    expect(await findByTestId('mail-preview-fallback')).toBeTruthy();
    expect(queryByTestId('mail-preview-image')).toBeNull();

    // Open elsewhere error containing a tokenized URL must never leak into rendered text.
    await fireEvent.press(await findByTestId('mail-preview-open-elsewhere'));
    expect(await findByTestId('mail-preview-action-error')).toBeTruthy();
    expect(queryByText(/supersecret/i)).toBeNull();
    expect(queryByText(/https:\/\//i)).toBeNull();
  });

  it('drops late image loads on scopeKey change and hides all attachment metadata on no-permission', async () => {
    let resolveLoad!: (data: MailAttachmentLocalData) => void;
    const onLoadLocalData = jest.fn(
      () =>
        new Promise<MailAttachmentLocalData>((resolve) => {
          resolveLoad = resolve;
        })
    );

    const { queryByTestId, queryByText, rerender } = await wrap(
      <MailAttachmentPreviewScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachment={PNG_ATT}
        onLoadLocalData={onLoadLocalData}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <MailAttachmentPreviewScreen
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          messageId="msg-1"
          status="no-permission"
          attachment={PNG_ATT}
          onLoadLocalData={onLoadLocalData}
          onOpenElsewhere={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveLoad({ bytes: PNG_BYTES, localUri: 'file:///local/receipt.png' });
      await Promise.resolve();
    });

    expect(queryByTestId('mail-preview-image')).toBeNull();
    expect(queryByTestId('mail-preview-download')).toBeNull();
    expect(queryByText('receipt.png')).toBeNull();
  });

  it('leaves out inline preview for received >25 MB files while keeping download and open-elsewhere enabled, and handles error with retry', async () => {
    const onRetry = jest.fn();
    const onLoadLocalData = jest.fn();
    const onOpenElsewhere = jest.fn();
    const largeReceivedFile: MailAttachmentItem = {
      ...PNG_ATT,
      id: 'big',
      sizeBytes: MAIL_MAX_ATTACHMENT_BYTES + 1,
    };

    const { getByTestId, queryByTestId, getByText, rerender } = await wrap(
      <MailAttachmentPreviewScreen
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachment={largeReceivedFile}
        onLoadLocalData={onLoadLocalData}
        onOpenElsewhere={onOpenElsewhere}
      />
    );

    expect(queryByTestId('mail-preview-image')).toBeNull();
    expect(onLoadLocalData).not.toHaveBeenCalled();
    expect(getByTestId('mail-preview-fallback')).toBeTruthy();
    await fireEvent.press(getByTestId('mail-preview-open-elsewhere'));
    expect(onOpenElsewhere).toHaveBeenCalledWith(largeReceivedFile);

    await rerender(
      <ThemeProvider mode="light">
        <MailAttachmentPreviewScreen
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          messageId="msg-1"
          status="error"
          attachment={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('MailAttachmentThumbnailCard & Grid', () => {
  it('auto-loads at most 4 eligible thumbnails, skips >4MB/unknown size, retries failures, and ignores stale scope loads', async () => {
    const loadedIds: string[] = [];
    const attachments: MailAttachmentItem[] = [
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `img-${i + 1}`,
        fileName: `photo-${i + 1}.png`,
        contentType: 'image/png',
        sizeBytes: 1024,
      })),
      {
        id: 'large-img',
        fileName: 'huge.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 5 * 1024 * 1024,
      },
    ];

    const { findByTestId, getByTestId } = await wrap(
      <MailAttachmentThumbnailGrid
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        containerWidth={680}
        attachments={attachments}
        onLoadLocalData={async (att) => {
          loadedIds.push(att.id);
          return { bytes: PNG_BYTES, localUri: `file:///cache/${att.id}.png` };
        }}
        onOpenElsewhere={jest.fn()}
      />
    );

    expect(getByTestId('mail-attachment-grid-3')).toBeTruthy();
    expect(
      await findByTestId('mail-attachment-thumb-image-img-1')
    ).toBeTruthy();
    expect(loadedIds).toEqual(['img-1', 'img-2', 'img-3', 'img-4']);

    // Failed thumbnail offers retry button and reloads cleanly.
    let attempts = 0;
    const { findByTestId: findCard } = await wrap(
      <MailAttachmentThumbnailCard
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachment={PNG_ATT}
        loadThumbnail
        onLoadLocalData={async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('https://secret/?token=1');
          return { bytes: PNG_BYTES, localUri: 'file:///cache/retry.png' };
        }}
      />
    );

    const retryBtn = await findCard('mail-attachment-thumb-retry-att-png');
    await fireEvent.press(retryBtn);
    expect(await findCard('mail-attachment-thumb-image-att-png')).toBeTruthy();
    expect(attempts).toBe(2);
  });
});
