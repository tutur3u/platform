'use client';

import { ShieldAlert, ShieldCheck } from '@tuturuuu/icons';
import type { MailMessageDetail } from '@tuturuuu/internal-api';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { MailIconButton } from './mail-icon-button';
import { useMailKeyboardPreference } from './mail-keyboard-preference';
import {
  isInSpam,
  latestInboundMessage,
  MAIL_REPORT_SPAM_EVENT,
  useCanReportMailSpam,
  useMailSpamFeedback,
} from './use-mail-spam-feedback';

/**
 * Thread action: Report spam, or Not spam once the thread is in Spam. Also
 * answers the `!` shortcut for the open thread.
 */
export function MailReportSpamButton({
  messages,
  disabled,
  threadId,
  workspaceId,
}: {
  messages: readonly MailMessageDetail[];
  disabled?: boolean;
  threadId: string;
  workspaceId: string;
}) {
  const t = useTranslations('mail.spam_filter');
  const target = latestInboundMessage(messages);
  const mailboxId = target?.mailboxId ?? '';
  const canReport = useCanReportMailSpam(workspaceId, mailboxId);
  const [shortcutsEnabled] = useMailKeyboardPreference();
  const feedback = useMailSpamFeedback(workspaceId, mailboxId);
  const inSpam = target ? isInSpam(target) : false;
  const report = useRef<() => void>(() => {});
  report.current = () => {
    if (!target || !canReport || feedback.isPending || inSpam) return;
    feedback.mutate({ messageId: target.id, verdict: 'spam' });
  };

  // Subscribes to the keyboard command; no data is fetched here.
  useEffect(() => {
    const onReport = (event: Event) => {
      // The phone and desktop panels can both mount this control; the first one
      // to answer cancels the event for the other.
      if (
        event.defaultPrevented ||
        (event as CustomEvent<{ threadId?: string }>).detail?.threadId !==
          threadId
      )
        return;
      event.preventDefault();
      report.current();
    };
    window.addEventListener(MAIL_REPORT_SPAM_EVENT, onReport);
    return () => window.removeEventListener(MAIL_REPORT_SPAM_EVENT, onReport);
  }, [threadId]);

  if (!target || !canReport) return null;
  const label = inSpam ? t('not_spam') : t('report_spam');
  return (
    <MailIconButton
      aria-label={label}
      disabled={disabled || feedback.isPending}
      onClick={() =>
        feedback.mutate({
          messageId: target.id,
          verdict: inSpam ? 'not_spam' : 'spam',
        })
      }
      shortcut={shortcutsEnabled && !inSpam ? '!' : undefined}
    >
      {inSpam ? (
        <ShieldCheck className="size-4" />
      ) : (
        <ShieldAlert className="size-4" />
      )}
    </MailIconButton>
  );
}
