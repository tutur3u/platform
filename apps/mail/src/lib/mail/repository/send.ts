import { EmailService, sendWorkspaceEmail } from '@tuturuuu/email-service';
import type { SendMailMessagePayload } from '@tuturuuu/internal-api';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { sanitizeMailHtml } from '../html';
import { replaceMailInlineAttachmentUrls } from '../inline-images';
import { MailSendError } from '../send-error';
import { safeErrorFields, safeLogUuid, safeStackFrames } from '../log-safety';
import type { MailRouteContext } from '../types';
import { loadOutboundAttachments } from './attachments';
import { requireMailboxAccess } from './bootstrap';
import { createMailDraft, updateMailDraft } from './drafts';
import { getMailMessage } from './messages';
import { mailMessageTable, privateTable } from './shared';

export async function sendMailMessage(
  args: Parameters<typeof sendClaimedMailMessage>[0]
) {
  try {
    return await sendClaimedMailMessage(args);
  } catch (error) {
    console.warn('[mail] send failed', {
      error: safeErrorFields(error),
      frames: safeStackFrames(error),
    });
    throw new MailSendError();
  }
}

async function sendClaimedMailMessage({
  ctx,
  mailboxId,
  payload,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  payload: SendMailMessagePayload;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId, [
    'admin',
    'owner',
    'sender',
  ]);
  if (!access) return null;

  if (payload.draftId) {
    const previous = await getMailMessage({
      ctx,
      mailboxId,
      messageId: payload.draftId,
    });
    if (previous && previous.status !== 'draft') return previous;
  }
  if (payload.clientMessageId) {
    const previous = await getMailMessage({
      ctx,
      mailboxId,
      messageId: payload.clientMessageId,
    });
    if (previous && previous.status !== 'draft') return previous;
  }

  const message =
    payload.draftId != null
      ? await updateMailDraft({
          ctx,
          draftId: payload.draftId,
          mailboxId,
          // A send names every recipient; an omitted list means nobody.
          payload: { ...payload, bcc: payload.bcc ?? [], cc: payload.cc ?? [] },
        })
      : await createMailDraft({ ctx, mailboxId, payload });

  if (!message) return null;
  if (message.status !== 'draft') return message;

  const { data: mailboxProvider, error: mailboxProviderError } =
    await privateTable(access.admin, 'mail_mailboxes')
      .select('domain_id, outbound_provider_override')
      .eq('id', mailboxId)
      .single();
  if (mailboxProviderError) {
    throw new Error(
      `Failed to load mailbox provider: ${mailboxProviderError.message}`
    );
  }
  const { data: domain, error: domainError } = await privateTable(
    access.admin,
    'mail_domains'
  )
    .select('cloudflare_account_id, outbound_provider, status')
    .eq('id', mailboxProvider.domain_id)
    .single();
  if (domainError) {
    throw new Error(`Failed to load mail domain: ${domainError.message}`);
  }
  if (domain.status !== 'active') {
    throw new Error('Mail domain is not active');
  }
  const outboundProvider =
    mailboxProvider.outbound_provider_override ?? domain.outbound_provider;

  const { data: claimed, error: queueError } = await mailMessageTable(
    access,
    ctx
  )
    .update({ status: 'sending' })
    .eq('id', message.id)
    .eq('status', 'draft')
    .select('id')
    .maybeSingle();

  if (queueError) {
    throw new Error(`Failed to queue message: ${queueError.message}`);
  }
  if (!claimed)
    return getMailMessage({ ctx, mailboxId, messageId: message.id });

  const { data: outboundJob, error: jobError } = await privateTable(
    access.admin,
    'mail_outbound_jobs'
  )
    .insert({
      mailbox_id: mailboxId,
      message_id: message.id,
      recipients: {
        bcc: payload.bcc ?? [],
        cc: payload.cc ?? [],
        to: payload.to,
      },
      provider: outboundProvider,
      status: 'sending',
    })
    .select('*')
    .single();

  if (jobError) {
    throw new Error(`Failed to create outbound job: ${jobError.message}`);
  }

  const attachments = await loadOutboundAttachments(
    access.admin,
    mailboxId,
    message.id
  );
  const outboundHtml = replaceMailInlineAttachmentUrls(
    message.sanitizedHtml ?? sanitizeMailHtml(message.bodyHtml ?? ''),
    attachments
  );
  const replyHeaders = {
    ...(payload.inReplyTo ? { 'In-Reply-To': payload.inReplyTo } : {}),
    ...(payload.references?.length
      ? { References: payload.references.join(' ') }
      : {}),
  };
  const senderDomain = access.mailbox.address.split('@')[1] ?? 'tuturuuu.com';
  const sesInternetMessageId = `<${message.id}@${senderDomain}>`;
  if (outboundProvider === 'ses') {
    await mailMessageTable(access, ctx)
      .update({ internet_message_id: sesInternetMessageId })
      .eq('id', message.id)
      .eq('mailbox_id', mailboxId);
  }
  const sendParams = {
    content: {
      attachments,
      // Cloudflare controls Message-ID and rejects attempts to set it. SES raw
      // MIME accepts the deterministic ID, which lets inbound replies resolve
      // authoritatively without relying on normalized subjects.
      headers:
        outboundProvider === 'ses'
          ? { 'Message-ID': sesInternetMessageId, ...replyHeaders }
          : replyHeaders,
      html: outboundHtml,
      subject: message.subject,
      text: message.bodyText ?? undefined,
    },
    metadata: {
      attachments: attachments.map((attachment) => ({
        contentType: attachment.contentType,
        fileName: attachment.filename,
        sizeBytes: attachment.data.byteLength,
      })),
      entityId: message.id,
      entityType: 'mail_message',
      templateType: 'mail',
      userId: ctx.user.id,
    },
    recipients: {
      bcc: payload.bcc,
      cc: payload.cc,
      to: payload.to,
    },
    source: {
      email: access.mailbox.address,
      name:
        access.mailbox.senderName ||
        access.mailbox.displayName ||
        access.mailbox.address,
    },
  };
  const workspaceId = ctx.normalizedWsId || ROOT_WORKSPACE_ID;
  const result =
    outboundProvider === 'cloudflare'
      ? await (async () => {
          const apiToken = process.env.MAIL_CLOUDFLARE_API_TOKEN;
          const accountId =
            domain.cloudflare_account_id ??
            process.env.MAIL_CLOUDFLARE_ACCOUNT_ID;
          if (!apiToken || !accountId) {
            return {
              error: 'Cloudflare mail provider is not configured',
              deliveryOutcome: 'rejected' as const,
              success: false,
            };
          }
          return EmailService.create(
            {
              accountId,
              apiToken,
              type: 'cloudflare',
            },
            sendParams.source
          ).send({
            ...sendParams,
            metadata: { ...sendParams.metadata, wsId: workspaceId },
          });
        })()
      : await sendWorkspaceEmail(workspaceId, sendParams, {
          // Managed Mail domains share the platform SES account. The service
          // still uses workspaceId above for rate limits, audits, and abuse
          // controls; only the credential lookup is delegated to root.
          credentialWorkspaceId: ROOT_WORKSPACE_ID,
        });

  // Retain the durable sending claim unless delivery succeeded or was definitively refused.
  if (!result.success && result.deliveryOutcome !== 'rejected') {
    throw new MailSendError();
  }
  const nextStatus = result.success ? 'sent' : 'failed';
  const now = new Date().toISOString();

  const writes = await Promise.all([
    mailMessageTable(access, ctx)
      .update({
        provider: outboundProvider,
        provider_message_id: result.messageId ?? null,
        sent_at: result.success ? now : null,
        status: nextStatus,
      })
      .eq('id', message.id),
    privateTable(access.admin, 'mail_outbound_jobs')
      .update({
        error_message: result.success ? null : 'Email delivery rejected',
        provider_message_id: result.messageId ?? null,
        sent_at: result.success ? now : null,
        status: nextStatus,
      })
      .eq('id', outboundJob.id),
  ]);

  if (writes.some((write) => write.error)) throw new MailSendError();

  if (!result.success) {
    console.warn('[mail] outbound send failed', {
      error: safeErrorFields({ code: 'MAIL_PROVIDER_REJECTED' }),
      mailboxId: safeLogUuid(mailboxId),
      messageId: safeLogUuid(message.id),
      wsId: safeLogUuid(ctx.normalizedWsId),
    });
  }

  return getMailMessage({ ctx, mailboxId, messageId: message.id });
}
