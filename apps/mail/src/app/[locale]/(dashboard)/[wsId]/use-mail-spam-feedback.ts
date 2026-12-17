'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type MailMailboxRole,
  type MailMessageDetail,
  type MailSpamVerdict,
  reportMailSpam,
} from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { saveHeldMailAction } from './mail-undo-window';
import { useMailBootstrap } from './use-mail-bootstrap';

/** Keyboard shortcut event; the open thread's Report spam control handles it. */
export const MAIL_REPORT_SPAM_EVENT = 'mail-report-spam';

/**
 * Reporting moves mail for every member, so only owners and admins see it. The
 * server applies the same rule.
 */
export function canReportMailSpam(role: MailMailboxRole | undefined) {
  return role === 'owner' || role === 'admin';
}

export function useCanReportMailSpam(
  wsId: string | undefined,
  mailboxId: string | undefined
) {
  const bootstrap = useMailBootstrap(wsId ?? '');
  const role = bootstrap.data?.mailboxes.find(
    (mailbox) => mailbox.id === mailboxId
  )?.role;
  return canReportMailSpam(role);
}

export function latestInboundMessage(
  messages: readonly MailMessageDetail[]
): MailMessageDetail | undefined {
  return messages.findLast((message) => message.direction === 'inbound');
}

/** The status decides the folder; a Spam label alone leaves mail in Inbox. */
export function isInSpam(message: Pick<MailMessageDetail, 'status'>) {
  return message.status === 'quarantined';
}

/**
 * Mark as spam / Not spam. Refreshes the mailbox's lists and counts since the
 * thread moves between Inbox and Spam.
 */
export function useMailSpamFeedback(wsId: string, mailboxId: string) {
  const t = useTranslations('mail.spam_filter');
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['mail', wsId, mailboxId, 'spam-feedback'],
    mutationFn: ({
      messageId,
      verdict,
    }: {
      messageId: string;
      verdict: MailSpamVerdict;
    }) => {
      // The reload below would bring back a row whose Archive or Delete still
      // waits for Undo.
      saveHeldMailAction();
      return reportMailSpam(wsId, mailboxId, messageId, verdict);
    },
    onSuccess: async (_data, { verdict }) => {
      toast.success(t(verdict === 'spam' ? 'reported' : 'restored'));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mail', wsId, mailboxId] }),
        queryClient.invalidateQueries({
          queryKey: ['mail', wsId, 'bootstrap-counts'],
        }),
      ]);
    },
    onError: () => toast.error(t('failed')),
  });
}
