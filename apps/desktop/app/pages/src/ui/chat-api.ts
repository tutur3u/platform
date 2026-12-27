import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { ChatDetail, ChatScope, ChatThread } from '../chat/types';
import { api, ApiError } from './api';
import { expectChat } from './chat-early';
import { leaveDraft, openDraft } from './lib/chat-entry';
import { preferenceKey } from './preferences';
import type { Draft } from './components/chat-composer';
import type { FailedMessage } from './components/conversation-pending';
import { appendText } from './components/conversation-text';

export const chatListQuery = (q: string) => queryOptions({
  queryKey: ['chats', q],
  queryFn: () => api<ChatThread[]>(`/api/chat?${new URLSearchParams({ q })}`),
  placeholderData: (before) => before,
});

export const chatQuery = (id: string) => queryOptions({
  queryKey: ['chat', id],
  gcTime: 0,
  retry: (count, error) => !(error instanceof ApiError && ['not_found', 'unauthorized', 'offline'].includes(error.code)) && count < 1,
  queryFn: ({ signal }) => api<ChatDetail>(`/api/chat/${id}`, { signal }),
});

/** Whether what a limited chat's records link to in other datasets goes along, from the next question on. */
export async function chooseLinked(client: QueryClient, thread: string, linked: boolean) {
  const value = await api<ChatThread>(`/api/chat/${thread}`, { method: 'PATCH', body: { linked } });
  client.setQueryData(chatQuery(thread).queryKey, (cached) => cached && { ...cached, thread: value });
  void client.invalidateQueries({ queryKey: ['chats'] });
}

/** Remembers what somebody opened or closed in an answer. If it can't be stored, it stays as it is until the chat is opened again. */
export function keepShown(client: QueryClient, thread: string, turn: string, item: string, open: boolean) {
  client.setQueryData(chatQuery(thread).queryKey, (detail) => detail && { ...detail,
    turns: detail.turns.map((entry) => entry.id === turn ? { ...entry, shown: { ...entry.shown, [item]: open } } : entry) });
  void api(`/api/chat/${encodeURIComponent(thread)}/turns/${encodeURIComponent(turn)}/shown`, { method: 'PUT', body: { item, open } }).catch(() => {});
}

export const removalChannel = preferenceKey('lumen.chat.removed');

export async function deleteConversation(id: string, request = api) {
  try {
    await request('/api/chat/' + encodeURIComponent(id), { method: 'DELETE' });
  } catch (error) {
    // A concurrent delete has already produced the requested state.
    if (!(error instanceof ApiError && error.code === 'not_found')) throw error;
  }
}

export type Destination = Pick<ChatThread, 'provider' | 'model'>;

// Pin the target for the open composer. Pinning, renaming and refreshing a
// conversation must never redirect a draft to another provider or model.
export function composerDestination(current: Destination, patch: Partial<ChatThread>): Destination {
  return patch.provider ? { provider: patch.provider, model: patch.model ?? '' } : current;
}

// Cache refreshes may revoke a selection but must never grant new context to a draft.
export function retainedStudio(reviewed: ChatDetail['studio'], current: ChatDetail['studio']) {
  const retained = reviewed.filter((entry) =>
    current.some((item) => item.id === entry.id && item.updatedAt === entry.updatedAt));
  return retained.length === reviewed.length ? reviewed : retained;
}

export function needsStudioReview(reviewed: ChatDetail['studio'], current: ChatDetail['studio']) {
  return retainedStudio(reviewed, current).length !== current.length;
}

export interface ComposerState {
  draft: Draft;
  /** What was being written when an earlier message took the composer. It returns once that one is sent or dropped. */
  aside?: Draft;
  failures: FailedMessage[];
}

/** Puts an earlier message in the composer without losing the words already there. */
export function replaceDraft(state: ComposerState, draft: Draft): ComposerState {
  const { text, quote, editing, files } = state.draft;
  return { ...state, draft, aside: !editing && (text.trim() || quote || files?.length) ? state.draft : state.aside };
}

/** After sending: empty, or the words that were set aside. */
export const emptyDraft = (state: ComposerState): ComposerState => ({ ...state, draft: state.aside ?? { text: '' }, aside: undefined });

/** Typing keeps going; leaving an edit brings back what it set aside. */
export function changeDraft(state: ComposerState, draft: Draft): ComposerState {
  const left = state.draft.editing && !draft.editing && !draft.text && !draft.quote && !draft.files?.length;
  return left ? emptyDraft(state) : { ...state, draft };
}

// A follow-up can already be in the composer by the time a streamed conflict arrives.
export function recoverStaleSend(state: ComposerState, submitted: Draft | undefined, failed: FailedMessage): ComposerState {
  const { draft } = state;
  if (submitted && !draft.text && !draft.quote && !draft.editing && !draft.files?.length) return { ...state, draft: submitted };
  return { ...state, failures: [...state.failures, failed] };
}

/** What the person wrote goes on in the box, below what stands there. */
export const withWords = (state: ComposerState, words: string): ComposerState => words ? { ...state, draft: { ...state.draft, text: appendText(state.draft.text, words) } } : state;

// Keep drafts out of URLs, chat creation requests and persistent storage.
// Consume after commit so a discarded render cannot lose the question.
const prefills = new Map<string, string>();

export function useChatPrefill(threadId: string) {
  const text = prefills.get(threadId) ?? '';
  useEffect(() => { prefills.delete(threadId); }, [threadId]);
  return text;
}

export function useOpenChat() {
  const navigate = useNavigate();
  return async (scope: ChatScope = { kind: 'all' }, title?: string, prefill?: string, prepare?: (id: string) => Promise<void>) => {
    const arrived = expectChat();
    const thread = await api<ChatThread>('/api/chat', { method: 'POST', body: { scope, title } }).catch((error) => { arrived(); throw error; });
    if (prefill) {
      prefills.set(thread.id, prefill);
      setTimeout(() => prefills.delete(thread.id), 60_000);
    }
    try {
      await prepare?.(thread.id);
      await navigate({ to: '/chat', search: { thread: openDraft(thread.id) } });
    } catch (error) {
      leaveDraft(thread.id);
      prefills.delete(thread.id);
      throw error;
    } finally { arrived(); }
  };
}
