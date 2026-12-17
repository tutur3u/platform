'use client';

import { Loader2, ShieldAlert } from '@tuturuuu/icons';
import type { MailMessageDetail } from '@tuturuuu/internal-api';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import {
  isInSpam,
  useCanReportMailSpam,
  useMailSpamFeedback,
} from './use-mail-spam-feedback';

/** Marks a received message in Spam; owners and admins can move it back. */
export function MailSpamBanner({
  message,
  workspaceId,
}: {
  message: MailMessageDetail;
  workspaceId: string;
}) {
  const t = useTranslations('mail.spam_filter');
  const canReport = useCanReportMailSpam(workspaceId, message.mailboxId);
  const feedback = useMailSpamFeedback(workspaceId, message.mailboxId);
  if (message.direction !== 'inbound' || !isInSpam(message)) return null;

  return (
    <Alert className="mx-4 mt-3 w-auto md:mx-6" role="status">
      <ShieldAlert className="size-4" />
      <div className="flex flex-wrap items-center gap-2">
        <AlertDescription className="min-w-0 flex-1">
          {t('in_spam')}
        </AlertDescription>
        {canReport ? (
          <Button
            className="h-7 shrink-0"
            disabled={feedback.isPending}
            onClick={() =>
              feedback.mutate({ messageId: message.id, verdict: 'not_spam' })
            }
            size="sm"
            variant="outline"
          >
            {feedback.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : null}
            {t('not_spam')}
          </Button>
        ) : null}
      </div>
    </Alert>
  );
}
