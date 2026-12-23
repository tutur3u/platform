import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { ChangeItem, DirectChange, ThreadChanges } from '../chat-changes/types';
import { api } from './api';
import { useInvalidateLinks } from './learning-api';
import { useInvalidate } from './queries';

export type { ChangeItem, DirectChange, ThreadChanges };
/** What a press says besides the card it is on: the record or day that was picked, or the older connection it is about. */
export interface PressBody { choice?: string; connection?: { id: string; updatedAt: number } }
const base = '/api/chat-changes';
/** How often a message that is being read is looked at again. */
const LOOK_MS = 1_500;

export const chatChangesSettingsQuery = queryOptions({ queryKey: ['chat-changes', 'settings'], queryFn: () => api<{ on: boolean }>(`${base}/settings`) });

/** One request for a whole chat, shared by its messages. It is asked again only while a message is being read. */
export const chatChangesQuery = (threadId: string) => queryOptions({
  queryKey: ['chat-changes', 'thread', threadId],
  queryFn: ({ signal }) => api<ThreadChanges>(`${base}/threads/${threadId}`, { signal }),
  refetchInterval: ({ state }) => state.data?.reading.length ? LOOK_MS : false,
});

export function useSaveChatChanges() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => api<{ on: boolean }>(`${base}/settings`, { method: 'PUT', body: { on } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['chat-changes'] }),
  });
}

/** Everything that shows records reads again after a change was made or taken back. */
function useAfterChange(threadId: string) {
  const client = useQueryClient();
  const [links, records] = [useInvalidateLinks(), useInvalidate()];
  return (...changed: ChangeItem[]) => {
    if (changed.length) client.setQueryData<ThreadChanges>(chatChangesQuery(threadId).queryKey, (current) => current && {
      ...current, items: [...current.items.map((each) => changed.find(({ id }) => id === each.id) ?? each), ...changed.filter(({ id }) => !current.items.some((each) => each.id === id))],
    });
    return Promise.all([client.invalidateQueries({ queryKey: chatChangesQuery(threadId).queryKey }), links(), records()]);
  };
}

/** What a message could change or did change, and the buttons for it. `answeredAt` moves on with each new answer, which can bring something new. */
export function useTurnChanges(threadId: string, turnIds: string[], answeredAt: number) {
  const query = useQuery(chatChangesQuery(threadId));
  const after = useAfterChange(threadId);
  const { refetch, data, dataUpdatedAt } = query;
  // What was fetched before this answer came cannot know its message yet, whether the answer is new here or took another's place.
  const old = dataUpdatedAt > 0 && dataUpdatedAt <= answeredAt;
  useEffect(() => { if (old) void refetch(); }, [old, answeredAt, refetch]);
  const reading = Boolean(data && turnIds.some((id) => data.reading.includes(id)));
  const before = useRef(reading);
  useEffect(() => {
    // Records can be on screen beside the chat, and Lumen may just have changed one.
    if (before.current && !reading) void after();
    before.current = reading;
  });
  const act = useMutation({
    mutationFn: ({ item: { id, updatedAt }, action, body }: { item: ChangeItem; action: 'apply' | 'skip' | 'show' | 'undo' | 'end' | 'keep'; body?: PressBody }) =>
      api<ChangeItem>(`${base}/threads/${threadId}/items/${id}/${action}`, { method: 'POST', body: { ...body, updatedAt } }),
    onSuccess: (item) => after(item),
    // The card may show something that is no longer so.
    onError: () => void refetch(),
  });
  const all = useMutation({
    mutationFn: ({ turnId, action, items }: { turnId: string; action: 'apply' | 'skip'; items: ChangeItem[] }) =>
      api<ChangeItem[]>(`${base}/threads/${threadId}/turns/${turnId}/all`, { method: 'POST', body: { action, items: items.map(({ id, updatedAt }) => ({ id, updatedAt })) } }),
    onSuccess: (items) => after(...items),
    onError: () => void refetch(),
  });
  return { items: data?.items.filter((item) => turnIds.includes(item.turnId)) ?? [], note: data?.notes[turnIds[0]!], act, all };
}

/**
 * For a button in an answer, such as Connect or Add task. It opens a card under the message, where Save writes the change.
 * Each call is one press: a repeated request for it makes no second card.
 */
export function useChatChange(threadId: string, turnId: string) {
  const after = useAfterChange(threadId);
  return useMutation({
    mutationFn: ({ ref, change }: { ref: string; change: DirectChange }) => api<ChangeItem>(`${base}/threads/${threadId}/turns/${turnId}/act`, { method: 'POST', body: { ref, change } }),
    onSuccess: (item) => after(item),
  });
}
