'use client';

import { List } from '@tuturuuu/icons';
import type {
  MailMessageDetail,
  MailThreadDetail,
  MailThreadSummary,
} from '@tuturuuu/internal-api';
import { Accordion } from '@tuturuuu/ui/accordion';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { FloatingBar } from '@tuturuuu/ui/floating-bar';
import { useTranslations } from 'next-intl';
import { useCallback, useLayoutEffect, useState } from 'react';
import { MailAttachmentCard } from './mail-attachment-card';
import { MailBlockedSenderBanner } from './mail-blocked-sender-banner';
import { MailContentState } from './mail-content-state';
import type { MailFolder } from './mail-folders';
import { MailIconButton } from './mail-icon-button';
import { MailReportSpamButton } from './mail-report-spam-button';
import { MailThreadActionBar } from './mail-thread-action-bar';
import { MailThreadHeader } from './mail-thread-header';
import { markMailThreadContentCommitted } from './mail-thread-switch-timing';
import { visibleMailLabels } from './mail-visible-labels';
import { ThreadMessageCard } from './thread-message-card';

export function ThreadDetail({
  folder,
  workspaceId,
  actionPending,
  isDraft,
  error,
  onRetry,
  loading,
  onArchive,
  onBack,
  onEditDraft,
  onForward,
  onOrganized,
  onReply,
  onReplyAll,
  onRestore,
  onStar,
  onRead,
  onTrash,
  thread,
  summary,
}: {
  folder?: MailFolder;
  workspaceId?: string;
  actionPending: boolean;
  isDraft: boolean;
  error?: boolean;
  onRetry?: () => void;
  loading: boolean;
  onArchive: () => void;
  onBack: () => void;
  onEditDraft?: (message: MailMessageDetail) => void;
  onForward: (message: MailMessageDetail) => void;
  /** Refreshes the mailbox after a label or snooze change. */
  onOrganized?: () => Promise<unknown>;
  onReply: (message: MailMessageDetail) => void;
  onReplyAll: (message: MailMessageDetail) => void;
  /** Moves an archived or trashed conversation back to the inbox. */
  onRestore?: () => void;
  onStar: () => void;
  onRead?: () => void;
  onTrash: () => void;
  thread: MailThreadDetail | null;
  summary?: MailThreadSummary | null;
}) {
  const t = useTranslations('mail');
  const [replyMessageId, setReplyMessageId] = useState<string | null>(null);
  const [deleteDraftOpen, setDeleteDraftOpen] = useState(false);
  const [filesThreadId, setFilesThreadId] = useState<string | null>(null);
  const [subjectHidden, setSubjectHidden] = useState(false);
  // The subject takes one slim line once its heading has scrolled away.
  const watchSubject = useCallback((header: HTMLElement | null) => {
    if (!header || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) =>
      setSubjectHidden(entry ? !entry.isIntersecting : false)
    );
    observer.observe(header);
    return () => {
      observer.disconnect();
      setSubjectHidden(false);
    };
  }, []);
  const contentId = thread?.thread.id;
  useLayoutEffect(() => {
    if (contentId) markMailThreadContentCommitted();
  }, [contentId]);

  const draft = thread?.messages.findLast(
    (message) => message.status === 'draft'
  );
  const newest = thread?.messages.at(-1);
  const threadInfo = thread?.thread ?? summary;
  const replyMessage =
    thread?.messages.find((message) => message.id === replyMessageId) ?? newest;
  const canReply = !isDraft && Boolean(replyMessage);
  const hasHtml = Boolean(
    thread?.messages.some((message) => message.sanitizedHtml)
  );
  const actionBar = threadInfo ? (
    <MailThreadActionBar
      actionPending={actionPending || (isDraft && !thread)}
      canRestore={folder === 'archive' || folder === 'trash'}
      canTrash={folder !== 'trash'}
      hasHtml={hasHtml}
      isDraft={isDraft}
      onArchive={onArchive}
      onBack={onBack}
      onEditDraft={draft && onEditDraft ? () => onEditDraft(draft) : undefined}
      onForward={
        canReply && replyMessage ? () => onForward(replyMessage) : undefined
      }
      onRead={onRead}
      onReply={
        canReply && replyMessage ? () => onReply(replyMessage) : undefined
      }
      onReplyAll={
        canReply && replyMessage ? () => onReplyAll(replyMessage) : undefined
      }
      onRestore={onRestore}
      onStar={onStar}
      onTrash={() => (isDraft ? setDeleteDraftOpen(true) : onTrash())}
      organize={
        workspaceId && onOrganized
          ? {
              mailboxId: threadInfo.mailboxId,
              onChanged: onOrganized,
              threadId: threadInfo.id,
              workspaceId,
            }
          : undefined
      }
      spamAction={
        workspaceId && thread && !isDraft ? (
          <MailReportSpamButton
            disabled={actionPending}
            messages={thread.messages}
            threadId={thread.thread.id}
            workspaceId={workspaceId}
          />
        ) : null
      }
      starred={newest?.starred ?? summary?.starred ?? false}
      unread={Boolean(
        thread?.thread.unreadCount ||
        summary?.unreadCount ||
        thread?.messages.some((message) => message.unread)
      )}
    />
  ) : null;

  if (!thread)
    return (
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [--bar-clearance:calc(max(1rem,env(safe-area-inset-bottom))+6rem)] pb-(--bar-clearance)">
          {threadInfo ? (
            <MailThreadHeader
              messageCount={threadInfo.messageCount}
              subject={threadInfo.subject}
            />
          ) : null}
          <MailContentState
            kind={loading ? 'loading' : error ? 'error' : 'reader'}
            onAction={error ? onRetry : undefined}
          />
        </div>
        {actionBar ?? (
          <div className="pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex justify-center px-3 lg:hidden">
            <FloatingBar
              aria-label={t('message_actions')}
              className="pointer-events-auto pointer-coarse:[--bar-control-height:2.75rem]"
            >
              <MailIconButton
                aria-label={t('back_to_messages')}
                onClick={onBack}
              >
                <List className="size-4" />
              </MailIconButton>
            </FloatingBar>
          </div>
        )}
      </div>
    );

  const attachments = thread.messages.flatMap((message) =>
    message.attachments.map((attachment) => ({ attachment, message }))
  );
  // Each open message lists its own files. The overview only helps when they
  // are spread over several messages, most of them folded.
  const overview = thread.messages.length > 1 ? attachments.length : 0;
  const showFiles = filesThreadId === thread.thread.id && overview > 0;
  // As in the list, the newest message's labels stand for the conversation.
  const threadLabels = visibleMailLabels(newest?.labels ?? [], folder);

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background md:bg-muted/20">
      {subjectHidden ? (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 z-10 truncate border-b bg-background/95 px-4 py-2.5 font-medium text-sm backdrop-blur md:px-5"
          data-mail-collapsed-subject
        >
          {thread.thread.subject || t('no_subject')}
        </div>
      ) : null}
      <div
        className="min-h-0 min-w-0 max-w-full flex-1 overflow-y-auto overflow-x-hidden"
        data-mail-thread-scroll
        key={thread.thread.id}
      >
        {/* A readable line and room for designed mail on a wide screen. */}
        <div
          className="mx-auto w-full max-w-4xl [--bar-clearance:calc(max(1rem,env(safe-area-inset-bottom))+6rem)] pb-(--bar-clearance)"
          data-mail-thread-content
        >
          <MailThreadHeader
            attachmentCount={overview}
            attachmentsOpen={showFiles}
            labels={threadLabels}
            messageCount={thread.messages.length}
            onToggleAttachments={() =>
              setFilesThreadId(showFiles ? null : thread.thread.id)
            }
            ref={watchSubject}
            subject={thread.thread.subject}
          />
          {workspaceId ? (
            <MailBlockedSenderBanner
              mailboxId={thread.thread.mailboxId}
              senders={thread.messages
                .filter((message) => message.direction !== 'outbound')
                .map((message) => message.fromAddress)}
              workspaceId={workspaceId}
            />
          ) : null}
          {showFiles ? (
            <div className="grid gap-3 p-4 sm:grid-cols-2 md:p-5 xl:grid-cols-3">
              {attachments.map(({ attachment }) => (
                <MailAttachmentCard
                  attachment={attachment}
                  key={attachment.id}
                />
              ))}
            </div>
          ) : null}
          <Accordion
            className="w-full min-w-0 md:space-y-2 md:px-3"
            defaultValue={newest ? [newest.id] : []}
            hidden={showFiles}
            onValueChange={(ids) => setReplyMessageId(ids.at(-1) ?? null)}
            type="multiple"
          >
            {thread.messages.map((message) => (
              <ThreadMessageCard
                folder={folder}
                key={message.id}
                message={message}
                shownLabels={threadLabels}
                workspaceId={workspaceId}
              />
            ))}
          </Accordion>
        </div>
        {/* Where the bar's fade hides the message, a near miss must not open
            a link nobody can see. Inside the scroller, so it still scrolls. */}
        <div aria-hidden className="sticky bottom-0 z-10" data-mail-bar-guard>
          <div className="absolute inset-x-0 bottom-0 h-[calc(max(1rem,env(safe-area-inset-bottom))+3.625rem)] pointer-coarse:h-[calc(max(1rem,env(safe-area-inset-bottom))+4.625rem)]" />
        </div>
      </div>
      {actionBar}
      <AlertDialog onOpenChange={setDeleteDraftOpen} open={deleteDraftOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete_draft')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('delete_draft_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={onTrash}>
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
