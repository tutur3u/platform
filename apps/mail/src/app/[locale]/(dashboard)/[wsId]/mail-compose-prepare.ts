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
  snapshot: ComposeInitialDraft & Parameters<typeof createMailDraft>[2],
  images: DraftImages
) {
  snapshot = { ...snapshot, bodyHtml: images.rewrite(snapshot.bodyHtml ?? '') };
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
    const next = images.copy(
      refused.id,
      refused.attachmentIds,
      draft.draftId,
      draft.attachments
    );
    const bodyHtml = next.rewrite(snapshot.bodyHtml ?? '');
    if (bodyHtml !== snapshot.bodyHtml) {
      try {
        await updateMailDraft(workspaceId, mailboxId, draft.draftId, {
          ...snapshot,
          bodyHtml,
        });
      } catch (error) {
        await deleteMailDraft(workspaceId, mailboxId, draft.draftId).catch(
          () => {}
        );
        throw error;
      }
    }
    return { id: draft.draftId, copies: draft.attachments, images: next };
  }
  const { message } = currentId
    ? await updateMailDraft(workspaceId, mailboxId, currentId, snapshot)
    : await createMailDraft(workspaceId, mailboxId, snapshot);
  return { id: message.id, copies: null, images };
}

export class DraftImages {
  constructor(private readonly paths = new Map<string, string>()) {}
  copy(oldId: string, ids: string[], id: string, files: { id: string }[]) {
    const paths = new Map(this.paths);
    files.forEach((file, i) => {
      const from = '/drafts/' + oldId + '/attachments/' + ids[i];
      const to = '/drafts/' + id + '/attachments/' + file.id;
      for (const [key, value] of paths) if (value === from) paths.set(key, to);
      paths.set(from, to);
    });
    return new DraftImages(paths);
  }
  source = (src: string) =>
    src.replace(
      /(\/drafts\/[^/]+\/attachments\/[^?]+)(?=\?|$)/u,
      (path) => this.paths.get(path) ?? path
    );
  rewrite = (html: string) =>
    html.replace(
      /(<img\b[^>]*?\bsrc\s*=\s*["'](?:\/mail)?\/api\/v1\/workspaces\/[^/]+\/mail\/mailboxes\/[^/]+)(\/drafts\/[^/]+\/attachments\/[^?"']+)(?=[?"'])/giu,
      (_, prefix: string, path: string) =>
        prefix + (this.paths.get(path) ?? path)
    );
}

export function composerLimits(
  activeMailbox: MailMailbox | undefined,
  recipients: number,
  parts: string[],
  attachments: { sizeBytes: number }[]
) {
  const recipientLimit = activeMailbox?.providerLimits.maxRecipients ?? 50;
  const messageLimit =
    activeMailbox?.providerLimits.maxMessageBytes ?? 5 * 1024 * 1024;
  const estimatedBytes =
    new Blob(parts).size +
    2048 +
    attachments.reduce(
      (total, attachment) =>
        total + Math.ceil(attachment.sizeBytes / 3) * 4 + 512,
      0
    );
  return {
    recipientLimit,
    messageLimit,
    estimatedBytes,
    withinLimits:
      recipients > 0 &&
      recipients <= recipientLimit &&
      estimatedBytes <= messageLimit,
  };
}
