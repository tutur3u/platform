'use client';

import { ChevronDown, ChevronUp, Sparkles } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { CallChatMessage } from '../lib/call-state';
import { proactiveAnswerState } from '../lib/proactive-mira';
import { useProactivePending } from '../lib/proactive-pending';

/** The label on a Mira answer nobody asked her for. */
export function ProactiveAnswerTag() {
  const t = useTranslations('meet.call.miraSuggest');
  return (
    <Badge variant="secondary" size="sm">
      {t('ai_answer')}
    </Badge>
  );
}

/**
 * A proactive answer folds to one line once a person answers or corrects
 * the same question, and opens again on request.
 */
export function ProactiveAnswer({
  chat,
  message,
  children,
}: {
  chat: readonly CallChatMessage[];
  message: CallChatMessage;
  children: ReactNode;
}) {
  const t = useTranslations('meet.call.miraSuggest');
  const [open, setOpen] = useState(false);
  const state = proactiveAnswerState(chat, message);
  if (!message.proactive) return children;
  if (!state.collapsed)
    return (
      <div data-testid="meet-mira-proactive-answer" data-collapsed="false">
        {children}
      </div>
    );
  return (
    <div
      className="min-w-0"
      data-testid="meet-mira-proactive-answer"
      data-collapsed="true"
      data-corrected={state.correctedBy ? 'true' : 'false'}
    >
      <Button
        variant="muted"
        size="compact"
        aria-expanded={open}
        className="-ml-2"
        onClick={() => setOpen(!open)}
      >
        {state.correctedBy
          ? t('corrected_by', { name: state.correctedBy })
          : t('answered')}
        <span aria-hidden>·</span>
        {open ? t('collapse') : t('expand')}
        {open ? (
          <ChevronUp aria-hidden className="size-3" />
        ) : (
          <ChevronDown aria-hidden className="size-3" />
        )}
      </Button>
      {open && children}
    </div>
  );
}

/** Under the asker's own question while Mira prepares her answer. */
export function ProactivePendingNote({
  meetingId,
  messageId,
}: {
  meetingId: string;
  messageId: string;
}) {
  const t = useTranslations('meet.call.miraSuggest');
  const waiting = useProactivePending(meetingId, messageId);
  if (!waiting) return null;
  return (
    <p
      role="status"
      data-testid="meet-mira-proactive-pending"
      className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs"
    >
      <Sparkles aria-hidden className="size-3 animate-pulse" />
      {t('answering')}
    </p>
  );
}
