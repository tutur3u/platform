'use client';

import { MessagesSquare, Paperclip } from '@tuturuuu/icons';
import type { MailLabel } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { MailLabelBadges } from './mail-label-badges';

/**
 * The conversation's heading: its subject, then only the facts the page does
 * not already show. It scrolls away with the messages.
 */
export function MailThreadHeader({
  attachmentCount = 0,
  attachmentsOpen = false,
  labels = [],
  messageCount,
  onToggleAttachments,
  ref,
  subject,
}: {
  /** Files across the conversation; zero hides the control. */
  attachmentCount?: number;
  attachmentsOpen?: boolean;
  labels?: MailLabel[];
  messageCount: number;
  onToggleAttachments?: () => void;
  ref?: Ref<HTMLElement>;
  subject: string;
}) {
  const t = useTranslations('mail');
  const meta = messageCount > 1 || labels.length > 0 || attachmentCount > 0;
  return (
    <header className="px-4 pt-4 pb-3 md:px-5" ref={ref}>
      <h1 className="text-pretty break-words font-semibold text-lg leading-tight md:text-xl">
        {subject || t('no_subject')}
      </h1>
      {meta ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {messageCount > 1 ? (
            <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 font-medium text-muted-foreground text-xs tabular-nums">
              {t('message_count', { count: messageCount })}
            </span>
          ) : null}
          <MailLabelBadges labels={labels} />
          {attachmentCount > 0 ? (
            <Button
              className="pointer-coarse:h-11"
              onClick={onToggleAttachments}
              size="sm"
              variant="secondary"
            >
              {attachmentsOpen ? (
                <MessagesSquare className="size-3.5" />
              ) : (
                <Paperclip className="size-3.5" />
              )}
              {attachmentsOpen
                ? t('conversation')
                : `${t('attachments')} (${attachmentCount})`}
            </Button>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
