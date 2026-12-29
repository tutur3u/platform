import {
  copyMailDraftAttachments,
  createMailDraft,
  updateMailDraft,
  deleteMailDraft,
  type MailMailbox,
} from '@tuturuuu/internal-api';
import type { ComposeInitialDraft } from './mail-composer-types';
import {
  buildComposerInitialBody,
  getSendableMailboxes,
} from './mail-composer-utils';

export async function prepareMailComposeDraft({
  draft,
  mailboxes,
  workspaceId,
}: {
  draft: ComposeInitialDraft | null;
  mailboxes: MailMailbox[];
  workspaceId: string;
}): Promise<ComposeInitialDraft | null> {
  if (!draft?.sourceMessageId || !draft.sourceAttachmentIds?.length)
    return draft;

  const sourceMailbox = getSendableMailboxes(mailboxes).find(
    (mailbox) => mailbox.id === draft.mailboxId
  );
  if (!sourceMailbox) throw new Error('Source mailbox cannot send mail');

  const { sourceAttachmentIds, sourceMessageId, ...compose } = draft;
  const body = buildComposerInitialBody(compose, sourceMailbox);
  const clientMessageId = crypto.randomUUID();
  try {
    const { message } = await createMailDraft(workspaceId, sourceMailbox.id, {
      clientMessageId,
      bcc: compose.bcc,
      bodyHtml: body.html,
      bodyText: body.text,
      cc: compose.cc,
      inReplyTo: compose.inReplyTo,
      recipientDisplayNames: compose.recipientDisplayNames,
      references: compose.references,
      subject: compose.subject ?? '',
      to: compose.to ?? [],
    });
    const { attachments } = await copyMailDraftAttachments(
      workspaceId,
      sourceMailbox.id,
      message.id,
      { attachmentIds: sourceAttachmentIds, sourceMessageId }
    );
    if (attachments.length !== sourceAttachmentIds.length)
      throw new Error('The attachment copy was incomplete');

    return {
      ...compose,
      draftId: message.id,
      bodyHtml: body.html,
      bodyText: body.text,
      attachments,
    };
  } catch (error) {
    // The client-selected ID also covers a draft creation whose response was lost.
    await deleteMailDraft(workspaceId, sourceMailbox.id, clientMessageId).catch(
      () => {}
    );
    throw error;
  }
}

export function isRefusedSend(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'MAIL_DELIVERY_REJECTED' &&
    'status' in error &&
    error.status === 422
  );
}

export async function saveComposerDraft(
  workspaceId: string,
  mailboxId: string,
  mailboxes: MailMailbox[],
  currentId: string | null,
  refused: { id: string; attachmentIds: string[] } | null,
  snapshot: ComposeInitialDraft & Parameters<typeof createMailDraft>[2]
) {
  if (refused?.attachmentIds.length) {
    const draft = await prepareMailComposeDraft({
      draft: {
        ...snapshot,
        mailboxId,
        draftId: refused.id,
        sourceMessageId: refused.id,
        sourceAttachmentIds: refused.attachmentIds,
      },
      mailboxes,
      workspaceId,
    });
    if (!draft?.draftId || !draft.attachments)
      throw new Error('Draft copy failed');
    return { id: draft.draftId, copies: draft.attachments };
  }
  const { message } = currentId
    ? await updateMailDraft(workspaceId, mailboxId, currentId, snapshot)
    : await createMailDraft(workspaceId, mailboxId, snapshot);
  return { id: message.id, copies: null };
}
