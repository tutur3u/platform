import { beforeEach, expect, it, vi } from 'vitest';
import type { MailRouteContext } from '../types';
import { copyAttachmentsToDraft } from './attachments';

const inserted = vi.hoisted(() => vi.fn());
const deleted = vi.hoisted(() => vi.fn());
const source = vi.hoisted(() => ({
  contentId: '<logo@example.com>',
  canRead: true,
  canWrite: true,
  missingAttachment: '',
}));
const read = vi.hoisted(() => vi.fn(async () => new Uint8Array([1, 2, 3])));
vi.mock('./bootstrap', () => ({
  requireMailboxAccess: async () => ({ admin: {} }),
}));
vi.mock('../storage', () => ({
  getMailR2BucketName: () => 'bucket',
  putMailStoredObject: vi.fn(),
  readMailStoredObject: read,
  deleteMailStoredObject: vi.fn(),
}));
vi.mock('./shared', () => ({
  mailMessageTable: () => {
    const filters: Record<string, string> = {};
    const query = {
      select: () => query,
      eq: (column: string, value: string) => {
        filters[column] = value;
        return query;
      },
      update: () => query,
      maybeSingle: async () => ({
        data:
          filters.status === 'draft'
            ? source.canWrite
              ? { id: 'draft' }
              : null
            : filters.mailbox_id === 'mailbox' && source.canRead
              ? { id: 'message' }
              : null,
      }),
    };
    return query;
  },
  privateTable: (_admin: unknown, table: string) => {
    let row: Record<string, unknown> = {};
    let attachmentId = '';
    const query = {
      select: () => query,
      eq: (column: string, value: string) => {
        if (column === 'id') attachmentId = value;
        return query;
      },
      maybeSingle: async () => ({
        data:
          attachmentId === source.missingAttachment
            ? null
            : {
                content_id: source.contentId,
                content_type: 'image/png',
                disposition: 'inline',
                filename: 'logo.png',
                storage_bucket: 'source',
                storage_key: 'image',
              },
      }),
      limit: async () => ({ data: [] }),
      delete: () => {
        deleted(table);
        return query;
      },
      insert: (value: Record<string, unknown>) => {
        row = value;
        if (table === 'mail_attachments') inserted(value);
        return query;
      },
      single: async () => ({ data: { id: 'copied', ...row } }),
    };
    return query;
  },
}));
beforeEach(() => {
  source.canWrite = true;
  source.canRead = true;
  source.missingAttachment = '';
  source.contentId = '<logo@example.com>';
  inserted.mockClear();
  deleted.mockClear();
  read.mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
});

it('preserves an authorized source attachment CID and inline disposition in a copied draft', async () => {
  await copyAttachmentsToDraft({
    attachmentIds: ['image'],
    ctx: {} as MailRouteContext,
    draftId: 'draft',
    mailboxId: 'mailbox',
    sourceMessageId: 'source',
  });
  expect(inserted).toHaveBeenCalledWith(
    expect.objectContaining({
      content_id: 'logo@example.com',
      disposition: 'inline',
      message_id: 'draft',
    })
  );
});
it.each(['<logo image@example.com>', '<logo:1>', '<"logo">', '<logo;1>'])(
  'copies a file with unsupported inbound CID %s as a regular attachment',
  async (contentId) => {
    source.contentId = contentId;
    inserted.mockClear();
    const copied = await copyAttachmentsToDraft({
      attachmentIds: ['image'],
      ctx: {} as MailRouteContext,
      draftId: 'draft',
      mailboxId: 'mailbox',
      sourceMessageId: 'source',
    });
    expect(copied).toHaveLength(1);
    expect(inserted).toHaveBeenCalledWith(
      expect.objectContaining({
        content_id: null,
        disposition: 'attachment',
        message_id: 'draft',
      })
    );
    source.contentId = '<logo@example.com>';
  }
);

it.each([
  [
    'another mailbox',
    () => {
      source.canRead = false;
    },
  ],
  [
    'a missing source attachment',
    () => {
      source.missingAttachment = 'missing';
    },
  ],
  [
    'an inaccessible draft',
    () => {
      source.canWrite = false;
    },
  ],
] as const)(
  'rejects %s before reading bytes or copying any files',
  async (_label, block) => {
    block();
    await expect(
      copyAttachmentsToDraft({
        attachmentIds: ['image', 'missing'],
        ctx: {} as MailRouteContext,
        draftId: 'draft',
        mailboxId: 'mailbox',
        sourceMessageId: 'source',
      })
    ).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(inserted).not.toHaveBeenCalled();
  }
);

it('removes files copied earlier in a batch when a later source cannot be read', async () => {
  read
    .mockResolvedValueOnce(new Uint8Array([1, 2, 3]))
    .mockRejectedValueOnce(new Error('Storage read failed'));
  await expect(
    copyAttachmentsToDraft({
      attachmentIds: ['image', 'pdf'],
      ctx: {} as MailRouteContext,
      draftId: 'draft',
      mailboxId: 'mailbox',
      sourceMessageId: 'source',
    })
  ).rejects.toThrow('Storage read failed');
  expect(inserted).toHaveBeenCalledTimes(1);
  expect(deleted).toHaveBeenCalledExactlyOnceWith('mail_attachments');
});
