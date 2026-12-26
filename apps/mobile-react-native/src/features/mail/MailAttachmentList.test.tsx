import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailAttachmentList } from './MailAttachmentList';
import { MAIL_MAX_ATTACHMENT_BYTES } from './organizeHelpers';
import type { MailAttachmentItem } from './organizeTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ATTACHMENTS: MailAttachmentItem[] = [
  {
    id: 'att-1',
    fileName: 'invoice.pdf',
    contentType: 'application/pdf',
    sizeBytes: 120 * 1024,
    state: 'ready',
  },
  {
    id: 'att-2',
    fileName: 'photo-large.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 5 * 1024 * 1024,
    state: 'cached',
  },
  {
    id: 'att-3',
    fileName: 'broken.txt',
    contentType: 'text/plain',
    sizeBytes: 2048,
    state: 'error',
    errorMessage: 'Download timed out',
  },
  {
    id: 'att-4',
    fileName: 'archive.zip',
    contentType: 'application/zip',
    sizeBytes: MAIL_MAX_ATTACHMENT_BYTES + 1024,
    state: 'ready',
  },
];

describe('MailAttachmentList', () => {
  it('displays name, size, and state; calls open callback once under submit lock; retries failed and keeps received >25 MB files downloadable', async () => {
    let resolveOpen!: () => void;
    const onOpen = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveOpen = resolve;
        })
    );
    const onDownload = jest.fn();
    const onRetryAttachment = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <MailAttachmentList
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        canDownload
        attachments={ATTACHMENTS}
        onOpenAttachment={onOpen}
        onDownloadAttachment={onDownload}
        onRetryAttachment={onRetryAttachment}
      />
    );

    expect(getByText('invoice.pdf')).toBeTruthy();
    expect(getByText('application/pdf · 120 KB')).toBeTruthy();
    expect(getByTestId('mail-attachment-state-att-1')).toHaveTextContent(
      'Ready'
    );

    // 5 MB image (above 4 MB thumbnail limit) stays cached/openable & downloadable.
    expect(getByText('photo-large.jpg')).toBeTruthy();
    expect(getByText('Saved offline')).toBeTruthy();
    expect(getByTestId('mail-attachment-download-att-2')).toBeTruthy();

    // Large received file (>25 MB) remains downloadable (upload limit applies only when enforceUploadLimit is true).
    expect(getByTestId('mail-attachment-download-att-4')).toBeTruthy();
    await fireEvent.press(getByTestId('mail-attachment-download-att-4'));
    expect(onDownload).toHaveBeenCalledWith(ATTACHMENTS[3]);

    // Double-tap open fires callback only once.
    await fireEvent.press(getByTestId('mail-attachment-row-att-1'));
    await fireEvent.press(getByTestId('mail-attachment-row-att-1'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(ATTACHMENTS[0]);

    await act(async () => {
      resolveOpen();
      await Promise.resolve();
    });

    // Retry failed attachment invokes retry callback.
    await fireEvent.press(getByTestId('mail-attachment-retry-att-3'));
    expect(onRetryAttachment).toHaveBeenCalledWith(ATTACHMENTS[2]);
  });

  it('defaults canDownload to false and blocks oversize files when enforceUploadLimit is true', async () => {
    const { getByText, queryByTestId } = await wrap(
      <MailAttachmentList
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        enforceUploadLimit
        attachments={[ATTACHMENTS[0]!, ATTACHMENTS[3]!]}
        onDownloadAttachment={jest.fn()}
      />
    );

    expect(queryByTestId('mail-attachment-download-att-1')).toBeNull();
    expect(getByText('Over 25 MB limit')).toBeTruthy();
    expect(queryByTestId('mail-attachment-download-att-4')).toBeNull();
  });

  it('allows opening cached attachments offline while refusing uncached attachments', async () => {
    const onOpen = jest.fn();
    const { getByTestId, getByText, queryByTestId } = await wrap(
      <MailAttachmentList
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        offline
        canDownload
        attachments={[ATTACHMENTS[0]!, ATTACHMENTS[1]!]}
        onOpenAttachment={onOpen}
        onDownloadAttachment={jest.fn()}
      />
    );

    expect(getByTestId('mail-attachments-offline-banner')).toBeTruthy();
    expect(getByText('Unavailable offline')).toBeTruthy();
    expect(queryByTestId('mail-attachment-download-att-1')).toBeNull();

    // Cached attachment remains openable offline.
    await fireEvent.press(getByTestId('mail-attachment-row-att-2'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(ATTACHMENTS[1]);
  });

  it('gates remove button by canRemove, resets action errors on scope change, and hides all data on no-permission', async () => {
    let rejectRemove!: (error: Error) => void;
    const onRemove = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRemove = reject;
        })
    );

    const { getByTestId, queryByTestId, queryByText, rerender } = await wrap(
      <MailAttachmentList
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        messageId="msg-1"
        status="ready"
        attachments={[ATTACHMENTS[0]!]}
        canRemove
        onRemoveAttachment={onRemove}
      />
    );

    await fireEvent.press(getByTestId('mail-attachment-remove-att-1'));

    // Switching mailbox before rejection ignores the late error.
    await rerender(
      <ThemeProvider mode="light">
        <MailAttachmentList
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          messageId="msg-2"
          status="ready"
          attachments={[ATTACHMENTS[0]!]}
          canRemove={false}
          onRemoveAttachment={onRemove}
        />
      </ThemeProvider>
    );

    await act(async () => {
      rejectRemove(new Error('Stale remove failure'));
      await Promise.resolve();
    });

    expect(queryByTestId('mail-attachments-action-error')).toBeNull();
    expect(queryByTestId('mail-attachment-remove-att-1')).toBeNull();

    // no-permission shows only Mail title + access required, no filenames.
    await rerender(
      <ThemeProvider mode="light">
        <MailAttachmentList
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          messageId="msg-2"
          status="no-permission"
          attachments={[ATTACHMENTS[0]!]}
          canRemove
          onRemoveAttachment={onRemove}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-attachments-no-permission')).toBeTruthy();
    expect(queryByText('invoice.pdf')).toBeNull();
  });

  it('covers loading, empty, and error with retry states', async () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText, rerender } = await wrap(
      <MailAttachmentList
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        attachments={[]}
        onRetry={onRetry}
      />
    );

    expect(getByTestId('mail-attachments-empty')).toBeTruthy();
    expect(getByText('No attachments')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailAttachmentList
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          status="error"
          attachments={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
