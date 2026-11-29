'use client';

import { cn } from '@tuturuuu/utils/format';
import { emptyStateActions, type GreetingKey } from './mira-chat-constants';
import MiraNameBadge from './mira-name-badge';
import { MiraRecentChats } from './mira-recent-chats';

interface MiraChatEmptyStateProps {
  assistantName: string;
  greetingKey: GreetingKey;
  greetingT: (key: GreetingKey) => string;
  onOpenChat?: (chatId: string) => void;
  onQuickAction: (value: string) => void;
  t: (...args: any[]) => string;
  userName?: string;
}

/**
 * Below `sm` the home is one greeting line, one-line quick actions and dense
 * recent chats so the composer and history share a phone screen; wider
 * layouts keep the name heading and two-line action cards.
 */
export function MiraChatEmptyState({
  assistantName,
  greetingKey,
  greetingT,
  onOpenChat,
  onQuickAction,
  t,
  userName,
}: MiraChatEmptyStateProps) {
  const greeting = `${greetingT(greetingKey)}${userName ? `, ${userName}` : ''}`;
  return (
    <div
      data-mira-empty-state=""
      className="flex min-h-0 w-full flex-1 flex-col items-center justify-start overflow-y-auto overflow-x-hidden px-1 py-2 sm:px-6 sm:py-4"
    >
      <div className="relative mx-auto w-full max-w-xl shrink-0 sm:my-auto">
        <div className="relative mx-auto w-full px-1 py-1 sm:px-6 sm:py-8">
          <div className="flex flex-col items-start text-left">
            <div className="max-w-xl space-y-2 sm:mt-4">
              <h2 className="hidden text-2xl tracking-tight sm:block sm:text-3xl">
                <MiraNameBadge currentName={assistantName} className="px-0.5">
                  <span className="bg-linear-to-br from-foreground to-foreground/70 bg-clip-text font-bold text-transparent">
                    {assistantName}
                  </span>
                </MiraNameBadge>
              </h2>
              <p className="truncate font-semibold text-base tracking-tight sm:text-muted-foreground">
                {greeting}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-7">
            {emptyStateActions.map((action) => {
              return (
                <button
                  key={action.titleKey}
                  type="button"
                  onClick={() => onQuickAction(t(action.titleKey))}
                  className={cn(
                    'group flex min-h-11 min-w-0 items-center justify-start gap-3 rounded-lg border border-transparent bg-muted/35 px-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3.5 sm:py-3',
                    'hover:border-border hover:bg-muted/65'
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-sm leading-tight">
                      {t(action.titleKey)}
                    </p>
                    <p className="mt-1 hidden text-muted-foreground text-xs leading-relaxed sm:line-clamp-2">
                      {t(action.descKey)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {onOpenChat ? <MiraRecentChats onOpenChat={onOpenChat} /> : null}
        </div>
      </div>
    </div>
  );
}
