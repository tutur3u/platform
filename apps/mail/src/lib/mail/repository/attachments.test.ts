import { beforeEach, expect, it, vi } from 'vitest';
import type { MailRouteContext } from '../types';
import { copyAttachmentsToDraft } from './attachments';

const inserted = vi.hoisted(() => vi.fn());
const deleted = vi.hoisted(() => vi.fn());
const source = vi.hoisted(() => ({
  contentId: '<logo@example.com>',
  mailboxId: 'mailbox',
  draftStatus: 'draft',
  role: 'owner',
  missingAttachment: '',
}));
const read = vi.hoisted(() => vi.fn(async () => new Uint8Array([1, 2, 3])));
const put = vi.hoisted(() => vi.fn());
vi.mock('./bootstrap', () => ({
  requireMailboxAccess: async (
    _ctx: MailRouteContext,
    mailboxId: string,
    roles?: string[]
  ) =>
    mailboxId === 'mailbox' && (!roles || roles.includes(source.role))
      ? { admin: {} }
      : null,
}));
vi.mock('../storage', () => ({
  getMailR2BucketName: () => 'bucket',
  putMailStoredObject: put,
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
      maybeSingle: async () => {
        const row: Record<string, string> =
          filters.id === 'draft'
            ? { id: 'draft', mailbox_id: 'mailbox', status: source.draftStatus }
            : { id: 'source', mailbox_id: source.mailboxId };
        return {
          data: Object.entries(filters).every(
            ([key, value]) => row[key] === value
          )
            ? row
            : null,
        };
      },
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
  source.mailboxId = 'mailbox';
  source.draftStatus = 'draft';
  source.role = 'owner';
  source.missingAttachment = '';
  source.contentId = '<logo@example.com>';
  inserted.mockClear();
  deleted.mockClear();
  put.mockClear();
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
    'a source message in another mailbox',
    { mailboxId: 'another-mailbox' },
    'source',
  ],
  ['a missing source attachment', { missingAttachment: 'missing' }, 'source'],
  ['a read-only role on the draft mailbox', { role: 'viewer' }, 'source'],
  ['a target that is no longer a draft', { draftStatus: 'sent' }, 'source'],
  ['a source equal to the target draft', {}, 'draft'],
] as const)(
  'rejects %s before reading bytes or copying any files',
  async (_label, scenario, sourceMessageId) => {
    Object.assign(source, scenario);
    await expect(
      copyAttachmentsToDraft({
        attachmentIds: ['image', 'missing'],
        ctx: {} as MailRouteContext,
        draftId: 'draft',
        mailboxId: 'mailbox',
        sourceMessageId,
      })
    ).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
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
