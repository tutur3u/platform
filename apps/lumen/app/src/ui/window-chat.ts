import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type ChatDetail, type ChatThread, observedChat } from '../chat/types';
import type { Erased } from '../data/erase-types';
import type { Captured } from '../mind/types';
import { api, ApiError } from './api';
import { openBubble } from './bubble';
import { chatQuery } from './chat-api';
import { chatSession, type SessionState } from './components/conversation-session';
import { excerpt, QUESTION_LIMIT } from './components/conversation-text';
import { studioQuery } from './components/studio/api';
import { useI18n } from './i18n';
import { openDraft } from './lib/chat-entry';
import { chatLink } from './lib/chat-kept';
import { modelNow, stillTheModel, type WindowModel } from './lib/window-model';
import { addFile, capture, isZip, useMindChanged } from './mind-api';
import { useDeleteRecords } from './queries';

export type SaveKind = Exclude<Captured['kind'], 'ask'>;
export type Saved = Captured | { kind: 'file' | 'zip'; record?: Captured['record']; cut?: boolean };

/** One thing sent from the window. A question also has a message in the window's chat, under the same ID until it is answered. */
export interface WindowItem {
  id: string;
  text: string;
  state: 'working' | 'done' | 'failed';
  saved?: Saved;
  asked?: boolean;
  /** The stored answer. */
  turnId?: string;
  error?: string;
}

export interface WindowState { items: WindowItem[]; thread?: string }

// Kept outside the page: the window is gone while Chat is open, and what was said in it is not. Memory only.
let state: WindowState = { items: [] };
const listeners = new Set<() => void>();
const update = (change: Partial<WindowState>) => {
  state = { ...state, ...change };
  for (const listener of [...listeners]) listener();
};
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => state;
const patch = (id: string, change: Partial<WindowItem>) =>
  update({ items: state.items.map((item) => item.id === id ? { ...item, ...change } : item) });
const removeItem = (id: string) => update({ items: state.items.filter((item) => item.id !== id) });
/** Covers what happens before the reply itself, which the session stops. */
let starting: AbortController | undefined;
/**
 * What is left after records were deleted for good: not the words saved as one of them, no failed question, and no
 * question of a chat deleted with it. A note that could not be saved is the person's own draft, so it stays.
 */
export function withoutErased({ items, thread }: WindowState, { records, chats }: Erased): WindowState {
  const gone = Boolean(thread && chats.includes(thread));
  return { thread: gone ? undefined : thread,
    items: items.filter(({ saved, asked, state }) => !(saved?.record && records.includes(saved.record.id)) && !(asked && (gone || state === 'failed'))) };
}
export function forgetErasedItems(erased: Erased) {
  // A question on its way to a deleted chat would otherwise start a new one.
  if (state.thread && erased.chats.includes(state.thread)) starting?.abort();
  update(withoutErased(state, erased));
}

const nothing = () => () => {};
const idle: SessionState = { composer: { draft: { text: '' }, failures: [] } };

/** What the small window shows and does. Its questions are an ordinary chat, answered the way the Chat page does it. */
export function useWindowChat(target: WindowModel) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const changed = useMindChanged();
  const remove = useDeleteRecords();
  const { items, thread } = useSyncExternalStore(watch, read);
  const session = thread ? chatSession(thread) : undefined;
  const reply = useSyncExternalStore(session?.watch ?? nothing, session?.read ?? (() => idle));
  const query = useQuery({ ...chatQuery(thread ?? ''), enabled: Boolean(thread) });
  const gone = query.error instanceof ApiError && query.error.code === 'not_found';
  useEffect(() => {
    // The chat was deleted on the Chat page, with its answers.
    if (gone && !starting) update({ thread: undefined, items: state.items.filter((item) => !item.asked) });
  }, [gone]);
  const latest = useRef(target);
  latest.current = target;

  async function ask(id: string, question: string, replace?: string) {
    const shown = latest.current;
    patch(id, { state: 'working', saved: undefined, asked: true, turnId: undefined, error: undefined });
    if (question.length > QUESTION_LIMIT) return patch(id, { state: 'failed', error: t('bubble.long') });
    const { signal } = starting = new AbortController();
    const stopped = new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true }); });
    try {
      // Asked again now: nothing leaves, not even the chat's own start, before a model somebody picked is known to be there.
      const { found } = await Promise.race([modelNow(client), stopped]);
      if (found.state === 'unavailable') return patch(id, { state: 'failed', error: t('bubble.modelGone', { name: found.name }) });
      if (found.state !== 'ready') return patch(id, { state: 'failed', error: t('bubble.needsModel') });
      const model = { provider: found.provider.id, model: found.model };
      // The header named something else when this was sent. Let the new one be seen first.
      const named = shown.state === 'ready' ? { provider: shown.provider.id, model: shown.model } : shown.state === 'unavailable' ? { provider: shown.provider?.id, model: shown.name } : model;
      if (named.provider !== model.provider || named.model !== model.model) return patch(id, { state: 'failed', error: t('bubble.modelChanged', { name: model.model }) });
      let chat = state.thread;
      let detail: ChatDetail | undefined;
      if (chat) detail = await client.fetchQuery({ ...chatQuery(chat), staleTime: 0 }).catch((error) => {
        if (error instanceof ApiError && error.code === 'not_found') return undefined;
        throw error;
      });
      if (!detail) {
        chat = (await api<ChatThread>('/api/chat', { method: 'POST', body: { scope: { kind: 'all' } }, signal })).id;
        update({ thread: chat });
        detail = await client.fetchQuery(chatQuery(chat));
      }
      if (signal.aborted) return patch(id, { state: 'failed' });
      starting = undefined;
      const current = chatSession(chat!);
      const failed = current.read().composer.failures.some((item) => item.id === id);
      const outcome = await current.send(client, {
        id, question, thinking: 'standard', ...model, locale: language, observed: observedChat(detail),
        replace: detail.turns.some((turn) => turn.id === replace) ? replace : undefined,
        check: () => stillTheModel(client, model),
        from: failed ? { kind: 'failed', id } : { kind: 'turn' },
      });
      if (outcome?.state === 'done') patch(id, { state: 'done', turnId: current.read().freshTurnId });
      else patch(id, { state: 'failed', error: outcome?.error === undefined ? undefined : errorMessage(outcome.error) });
      if (current.viewed || !outcome) return;
      const failure = outcome.state === 'done' ? undefined : outcome.error;
      const back = {
        description: excerpt(question, 80),
        action: { label: t('conversation.openChat'), onClick: () => void navigate({ to: '/chat', search: { thread: chatLink(chat!, !detail.turns.length && Boolean(failure)) } }) },
      };
      if (failure !== undefined) toast.error(errorMessage(failure), back);
      else if (outcome.state === 'done') toast(t('conversation.replyReady'), back);
    } catch (error) {
      patch(id, { state: 'failed', error: signal.aborted ? undefined : errorMessage(error) });
    } finally {
      if (starting?.signal === signal) starting = undefined;
    }
  }

  async function save(id: string, text: string, as?: SaveKind) {
    patch(id, { state: 'working', asked: false, error: undefined });
    try {
      const saved = await capture(text, as);
      if (saved.kind === 'ask') return void await ask(id, text);
      patch(id, { state: 'done', saved });
      if (saved.kind === 'memory') void client.invalidateQueries({ queryKey: studioQuery.queryKey });
      void changed();
    } catch (error) {
      patch(id, { state: 'failed', error: errorMessage(error) });
    }
  }

  async function takeBack({ saved }: WindowItem) {
    if (saved?.record) await remove.mutateAsync([saved.record.id]);
    else if (saved && 'memoryId' in saved && saved.memoryId) {
      const library = await client.fetchQuery({ ...studioQuery, staleTime: 0 });
      await api(`/api/studio/entries/${saved.memoryId}?revision=${encodeURIComponent(library.revision)}`, { method: 'DELETE' });
      void client.invalidateQueries({ queryKey: studioQuery.queryKey });
    }
    await changed();
  }
  const forget = (id: string) => session?.compose((composer) => ({ ...composer, failures: composer.failures.filter((item) => item.id !== id) }));

  return {
    items, thread, session, reply, turns: query.data?.turns,
    busy: items.some((item) => item.state === 'working'),
    /** Saving takes a moment and is undone afterwards; only an answer can be stopped. */
    stoppable: items.some((item) => item.state === 'working' && item.asked),
    /** Until its first answer is stored the chat is a draft of this window. */
    openFull: () => void navigate({ to: '/chat', search: { thread: thread && (query.data?.turns.length ? thread : openDraft(thread)) } }),
    submit(text: string) {
      const id = crypto.randomUUID();
      update({ items: [...state.items, { id, text, state: 'working' }] });
      void save(id, text);
    },
    async attach(files: File[]) {
      openBubble();
      for (const file of files) {
        const id = crypto.randomUUID();
        update({ items: [...state.items, { id, text: file.name, state: 'working' }] });
        try {
          const added = await addFile(file);
          patch(id, { state: 'done', saved: { kind: isZip(file) ? 'zip' : 'file', ...added } });
        } catch (error) {
          patch(id, { state: 'failed', error: errorMessage(error) });
        }
      }
      void changed();
    },
    retry: (item: WindowItem) => void ask(item.id, item.text, item.turnId),
    keep(item: WindowItem) { forget(item.id); void save(item.id, item.text, 'note'); },
    async change(item: WindowItem, to: SaveKind | 'ask') {
      try {
        await takeBack(item);
        if (to === 'ask') await ask(item.id, item.text);
        else await save(item.id, item.text, to);
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
    undo: (item: WindowItem) => void takeBack(item).then(() => removeItem(item.id), (error) => toast.error(errorMessage(error))),
    discard(item: WindowItem) { forget(item.id); removeItem(item.id); },
    stop() { starting?.abort(); session?.stop(); },
    clear() { update({ items: [], thread: undefined }); },
  };
}

export type WindowChat = ReturnType<typeof useWindowChat>;
