'use client';

import { useQuery } from '@tanstack/react-query';
import { MessageSquare } from '@tuturuuu/icons';
import {
  type InternalAiChatSummary,
  listCurrentUserAiChats,
} from '@tuturuuu/internal-api/ai';
import { useFormatter, useTranslations } from 'next-intl';

export const MIRA_RECENT_CHATS_QUERY_KEY = ['mira-recent-chats'] as const;
export const MIRA_RECENT_CHATS_LIMIT = 5;

/** Newest chats first, untitled and duplicate rows dropped, capped to the limit. */
export function selectRecentChats(
  chats: InternalAiChatSummary[],
  limit = MIRA_RECENT_CHATS_LIMIT
) {
  const seen = new Set<string>();
  const recent: Array<InternalAiChatSummary & { title: string }> = [];
  for (const chat of chats) {
    const title = chat.title?.trim();
    if (!title || seen.has(chat.id)) continue;
    seen.add(chat.id);
    recent.push({ ...chat, title });
    if (recent.length >= limit) break;
  }
  return recent;
}

/**
 * Dense list of the viewer's latest Mira chats on the empty home. Each row
 * restores that chat in place; the section stays hidden while loading, on
 * error and when there is no history so the home never shows a dead block.
 */
export function MiraRecentChats({
  asColumn,
  onOpenChat,
}: {
  /** A column of the desktop app's Home, with a heading like the others. */
  asColumn?: boolean;
  onOpenChat: (chatId: string) => void;
}) {
  const t = useTranslations('dashboard.mira_chat');
  const format = useFormatter();
  const { data } = useQuery({
    queryKey: MIRA_RECENT_CHATS_QUERY_KEY,
    queryFn: () => listCurrentUserAiChats(),
    select: (chats) => selectRecentChats(chats),
    staleTime: 30_000,
  });

  if (!data?.length) return null;

  const now = new Date();
  return (
    <section
      aria-labelledby="mira-recent-chats"
      className={asColumn ? 'min-w-0' : 'mt-4 sm:mt-6'}
    >
      <h3
        id="mira-recent-chats"
        className={
          asColumn
            ? 'mb-2 flex min-h-8 items-center font-bold text-base'
            : 'px-1 pb-1 font-medium text-muted-foreground text-xs'
        }
      >
        {t('recent_chats')}
      </h3>
      <ul className="divide-y divide-border/50">
        {data.map((chat) => (
          <li key={chat.id}>
            <button
              type="button"
              onClick={() => onOpenChat(chat.id)}
              className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-md px-1 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MessageSquare
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
              <time
                dateTime={chat.created_at}
                className="shrink-0 text-muted-foreground text-xs tabular-nums"
              >
                {format.relativeTime(new Date(chat.created_at), now)}
              </time>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
