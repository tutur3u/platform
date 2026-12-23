'use client';

import { type Query, useQuery } from '@tanstack/react-query';
import { getWorkspaceChatUnread } from '@tuturuuu/internal-api/chat';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { getMailUnreadCounts } from '@tuturuuu/internal-api/mail';
import { usePageVisibility } from '@tuturuuu/ui/hooks/use-page-visibility';
import { useMemo } from 'react';

const MINUTE_MS = 60_000;
/** The client would send a read again by itself while a server is busy. */
const ONCE = { maxRetries: 0 };

type Answer<T> = { data: T } | { data?: undefined; refused: boolean };

/** A read that fails is an answer too, so it is not asked again at once. */
async function answer<T>(read: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { data: await read() };
  } catch (error) {
    return {
      refused:
        error instanceof InternalApiError &&
        (error.status === 401 || error.status === 403),
    };
  }
}

/**
 * Asks when Home is in view, once a minute at most, and not again after a
 * refusal. Answers stay in memory, per person, and only while Home needs them.
 * Leaving Home does not cancel a read: coming back would then ask again.
 */
function useUnread<T>(
  kind: 'chat' | 'mail',
  { userId, wsId }: { userId?: string; wsId: string },
  read: () => Promise<T>
) {
  const visible = usePageVisibility();
  const inViewSince = useMemo(() => (visible ? Date.now() : 0), [visible]);
  const refused = (query: Query<Answer<T>>) =>
    !!query.state.data && 'refused' in query.state.data
      ? query.state.data.refused
      : false;

  const { data } = useQuery<Answer<T>>({
    queryKey: ['home-unread', kind, userId, wsId],
    queryFn: () => answer(read),
    enabled: visible && !!userId,
    gcTime: MINUTE_MS,
    refetchInterval: (query) => {
      if (refused(query)) return false;
      const { dataUpdatedAt } = query.state;
      // Back on Home before the minute is over: ask when it is.
      return dataUpdatedAt && dataUpdatedAt < inViewSince
        ? Math.max(1000, dataUpdatedAt + MINUTE_MS - Date.now())
        : 5 * MINUTE_MS;
    },
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: (query) => (refused(query) ? Infinity : MINUTE_MS),
  });
  return data?.data;
}

export function useHomeUnread(person: { userId?: string; wsId: string }) {
  const { wsId } = person;
  const chat = useUnread('chat', person, () =>
    getWorkspaceChatUnread(wsId, ONCE)
  );
  // The number for all inboxes; which one it is from stays in Mail.
  const mail = useUnread('mail', person, async () =>
    Object.values(await getMailUnreadCounts(wsId, ONCE)).reduce<number>(
      (sum, count) => sum + (count ?? 0),
      0
    )
  );
  return { chat, mail };
}
