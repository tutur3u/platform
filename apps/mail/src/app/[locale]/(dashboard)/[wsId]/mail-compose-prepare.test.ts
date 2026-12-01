import type { MailMailbox } from '@tuturuuu/internal-api';
import { beforeEach, expect, it, vi } from 'vitest';
import { prepareMailComposeDraft } from './mail-compose-prepare';

const api = vi.hoisted(() => ({
  create: vi.fn(),
  copy: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  createMailDraft: api.create,
  copyMailDraftAttachments: api.copy,
  deleteMailDraft: api.remove,
}));

const attached = { id: 'copied-pdf', filename: 'report.pdf' };
const draft = {
  mailboxId: 'source-box',
  sourceMessageId: 'message',
  sourceAttachmentIds: ['pdf'],
  subject: 'Fwd: Report',
  bodyHtml: '<blockquote>Original mail</blockquote>',
  to: [],
};
const mailboxes = [
  { id: 'different-box', status: 'active', role: 'owner' },
  { id: 'source-box', status: 'active', role: 'owner' },
] as MailMailbox[];
const input = { draft, mailboxes, workspaceId: 'workspace' };

beforeEach(() => {
  vi.resetAllMocks();
  api.create.mockImplementation((_workspace, _mailbox, payload) =>
    Promise.resolve({ message: { id: payload.clientMessageId } })
  );
  api.copy.mockResolvedValue({ attachments: [attached] });
  api.remove.mockResolvedValue(undefined);
});

it('opens a draft only after the original attachment is copied within its mailbox', async () => {
  const prepared = await prepareMailComposeDraft(input);
  expect(api.create).toHaveBeenCalledWith(
    'workspace',
    'source-box',
    expect.objectContaining({ subject: draft.subject, to: [] })
  );
  expect(api.copy).toHaveBeenCalledWith(
    'workspace',
    'source-box',
    prepared?.draftId,
    { attachmentIds: ['pdf'], sourceMessageId: 'message' }
  );
  expect(prepared).toMatchObject({
    mailboxId: 'source-box',
    attachments: [attached],
    bodyHtml: draft.bodyHtml,
  });
  expect(api.remove).not.toHaveBeenCalled();
});

it('aborts if the source mailbox cannot send even when another mailbox can', async () => {
  await expect(
    prepareMailComposeDraft({ ...input, mailboxes: [mailboxes[0]!] })
  ).rejects.toThrow('Source mailbox cannot send mail');
  expect(api.create).not.toHaveBeenCalled();
  expect(api.copy).not.toHaveBeenCalled();
});

it('deletes a draft after a failed or incomplete copy and does not open it', async () => {
  api.copy
    .mockRejectedValueOnce(new Error('Object missing'))
    .mockResolvedValueOnce({ attachments: [] });

  await expect(prepareMailComposeDraft(input)).rejects.toThrow(
    'Object missing'
  );
  await expect(prepareMailComposeDraft(input)).rejects.toThrow(
    'attachment copy was incomplete'
  );
  for (const [, , payload] of api.create.mock.calls) {
    expect(api.remove).toHaveBeenCalledWith(
      'workspace',
      'source-box',
      payload.clientMessageId
    );
  }
});
