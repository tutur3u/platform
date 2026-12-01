'use client';

import { ChevronDown, ChevronUp } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { CallChatMessage } from '../lib/call-state';
import { proactiveAnswerState } from '../lib/proactive-mira';

/** The label on a Mira answer nobody asked her for. */
export function ProactiveAnswerTag() {
  const t = useTranslations('meet.call.miraSuggest');
  return (
    <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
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
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className="-ml-2 h-7 gap-1 px-2 text-muted-foreground text-xs"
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
