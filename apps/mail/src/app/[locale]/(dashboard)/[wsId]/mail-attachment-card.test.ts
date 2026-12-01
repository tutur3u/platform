// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MailAttachment } from '@tuturuuu/internal-api';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ download: vi.fn(), text: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  getMailAttachmentDownload: api.download,
  getMailAttachmentText: api.text,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
// The dynamic preview boundary receives the URL that the DOCX helper validates.
vi.mock('next/dynamic', () => ({
  default:
    () =>
    ({ url }: { url: string }) =>
      createElement('span', {
        'data-testid': 'document-preview',
        'data-url': url,
      }),
}));

import { MailAttachmentCard } from './mail-attachment-card';

const path =
  '/api/v1/workspaces/ws/mail/mailboxes/box/messages/message/attachments/file';
const attachment: MailAttachment = {
  id: 'file',
  contentId: null,
  contentType: 'text/plain',
  disposition: 'attachment',
  filename: 'fixture.txt',
  protectedUrl: path,
  sizeBytes: 12,
};
function show(value: MailAttachment) {
  render(
    createElement(
      QueryClientProvider,
      {
        client: new QueryClient({
          defaultOptions: { queries: { retry: false } },
        }),
      },
      createElement(MailAttachmentCard, { attachment: value })
    )
  );
  fireEvent.click(screen.getByRole('button', { name: 'preview_attachment' }));
}

describe('attachment transport and rendered mount URLs', () => {
  beforeEach(() => {
    api.text.mockReset().mockResolvedValue('Fixture preview');
    api.download.mockReset();
    toast.error.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it.each(['', '/mail'])(
    'keeps text helper input raw at base %j',
    async (base) => {
      vi.stubGlobal('__tuturuuuAppBase', base);
      show(attachment);
      await waitFor(() =>
        expect(api.text).toHaveBeenCalledWith(path, expect.any(AbortSignal))
      );
      expect(await screen.findByText('Fixture preview')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'download' })).toBeTruthy();
    }
  );
  it('keeps the DOCX helper boundary raw', () => {
    vi.stubGlobal('__tuturuuuAppBase', '/mail');
    show({
      ...attachment,
      filename: 'fixture.docx',
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(
      screen.getByTestId('document-preview').getAttribute('data-url')
    ).toBe(path);
  });

  it('mounts generic PDF previews and shows a download error without creating a file', async () => {
    vi.stubGlobal('__tuturuuuAppBase', '/mail');
    api.download.mockRejectedValueOnce(new Error('Not available'));
    show({
      ...attachment,
      filename: 'fixture.pdf',
      contentType: 'application/octet-stream',
    });
    expect(
      screen.getByTestId('document-preview').getAttribute('data-url')
    ).toBe('/mail' + path + '?preview=1');
    fireEvent.click(screen.getByRole('button', { name: 'download' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('attachment_download_failed')
    );
    expect(api.download).toHaveBeenCalledExactlyOnceWith(path);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
