import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useSyncExternalStore } from 'react';
import type { NewTitle, ShownModel } from '../chat/new-title';
import type { ChatDetail, ChatThread } from '../chat/types';
import { api, ApiError } from './api';
import { chatQuery, deleteConversation, removalChannel } from './chat-api';
import { forgetUnread, heldSession } from './components/conversation-session';
import { useI18n } from './i18n';
import type { MessageKey } from './i18n/en';
import { forgetSpoken } from './spoken';
import { keptQuery, removeKept } from './voice-kept-api';

export type NamedChat = Pick<ChatThread, 'id' | 'title' | 'pinned' | 'archived' | 'provider' | 'model'>;
type Change = Partial<Pick<ChatThread, 'title' | 'pinned' | 'archived'>>;

/** The key of each action that has one. The only place that names them. */
export const CHAT_KEYS = { rename: 'F2' } as const;

export const isRenameKey = (event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>) =>
  event.key === CHAT_KEYS.rename && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

/** Every list and the open chat show the same name and pin. */
export function showChange(client: QueryClient, id: string, change: Change) {
  client.setQueriesData<ChatThread[]>({ queryKey: ['chats'] }, (list) => list?.map((chat) => chat.id === id ? { ...chat, ...change } : chat));
  client.setQueryData<ChatDetail>(chatQuery(id).queryKey, (detail) => detail && { ...detail, thread: { ...detail.thread, ...change } });
}

/** Names or pins a chat. It shows at once, and goes back if it could not be saved. */
export function useSaveChat() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  return useMutation({
    mutationFn: ({ chat, change }: { chat: NamedChat; change: Change }) =>
      api<ChatThread>(`/api/chat/${encodeURIComponent(chat.id)}`, { method: 'PATCH', body: change }),
    onMutate: ({ chat, change }) => showChange(client, chat.id, change),
    onSuccess: ({ id, title, pinned, archived }) => showChange(client, id, { title, pinned, archived }),
    onError: (error, { chat: { id, title, pinned, archived } }) => {
      showChange(client, id, { title, pinned, archived });
      toast.error(errorMessage(error));
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: ['chats'] }); },
  });
}

/** Puts a chat out of the list, or back into it. An open one stays open. */
export function useArchiveChat() {
  const save = useSaveChat();
  const { t } = useI18n();
  return (chat: NamedChat) => {
    const archived = !chat.archived;
    const notice = { id: `chat-archive-${chat.id}`, description: chat.title || undefined };
    // Not with `mutate`: of two chats archived one after the other only the second would be told.
    void save.mutateAsync({ chat, change: { archived } }).then(() => {
      if (!archived) return void toast.success(t('chat.broughtBack'), { ...notice, duration: 4_000, action: undefined });
      toast.success(t('chat.archivedDone'), { ...notice, duration: 10_000, action: { label: t('app.undo'),
        onClick: () => save.mutate({ chat: { ...chat, archived }, change: { archived: false } }) } });
    }, () => { /* `useSaveChat` said why. */ });
  };
}

/** Deletes a chat, open or not. Whoever had it open lands on the empty Chat page. */
export function useDeleteChat() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const { errorMessage } = useI18n();
  return useMutation({
    mutationFn: async ({ id, sounds }: NamedChat & { sounds?: boolean }) => {
      await deleteConversation(id);
      // The chat is gone either way. Sound that stays is still in Settings, and the person hears why.
      if (sounds) await removeKept({ chat: id }).then((kept) => client.setQueryData(keptQuery.queryKey, kept), (error) => toast.error(errorMessage(error)));
    },
    onSuccess: async (_, { id }) => {
      const { pathname, search } = router.state.location;
      const open = (search as { thread?: string }).thread?.replace(/^draft-/, '');
      heldSession(id)?.drop();
      forgetUnread([id]);
      forgetSpoken(id);
      if (pathname === '/chat' && open === id) await navigate({ to: '/chat', search: { empty: true }, replace: true });
      for (const queryKey of [['chats'], chatQuery(id).queryKey]) void client.invalidateQueries({ queryKey });
      try {
        const channel = new BroadcastChannel(removalChannel);
        channel.postMessage(id);
        channel.close();
      } catch {
        // Other tabs also revalidate on focus when messaging is unavailable.
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/** The name of a chat as this window shows it. */
const nameNow = (client: QueryClient, id: string) => client.getQueryData(chatQuery(id).queryKey)?.thread.title
  ?? client.getQueriesData<ChatThread[]>({ queryKey: ['chats'] }).flatMap(([, list]) => list ?? []).find((chat) => chat.id === id)?.title;
/** Errors whose own words are about records or about sending a question. */
const NO_TITLE: Partial<Record<string, MessageKey>> = {
  generation_busy: 'chat.titleLater', chat_stale: 'chat.titleLater', generation_empty: 'chat.titleNone', nothing_to_ask: 'chat.titleNone',
  suggest_model_changed: 'chat.titleModel',
};
const titling = new Set<string>();
/** The model that stands with each open chat, on the Chat page or in the window. It stays there when another window picks one, or when a pick could not be saved. */
const onScreen = new Map<string, ShownModel>();
export function showModel(id: string, { provider, model }: ShownModel) {
  const shown = { provider, model };
  onScreen.set(id, shown);
  return () => { if (onScreen.get(id) === shown) onScreen.delete(id); };
}

/** Has the model of a chat name it. A notice says so, can stop it, and offers the old name afterwards. */
export function useNewTitle() {
  const client = useQueryClient();
  const save = useSaveChat();
  const { t, language, errorMessage } = useI18n();
  return async (chat: NamedChat) => {
    if (titling.has(chat.id)) return;
    titling.add(chat.id);
    const stop = new AbortController();
    const notice = { id: `chat-title-${chat.id}` };
    toast(t('chat.titling'), { ...notice, description: chat.title, duration: Infinity, action: { label: t('app.cancel'), onClick: () => stop.abort() } });
    try {
      const { provider, model } = onScreen.get(chat.id) ?? chat;
      const { thread: named, written } = await api<NewTitle>(`/api/chat/${encodeURIComponent(chat.id)}/title`,
        { method: 'POST', body: { locale: language, provider, model }, signal: stop.signal });
      // Named by hand meanwhile: that name stays, so there is nothing to tell or to undo.
      if ((nameNow(client, chat.id) ?? chat.title) !== chat.title) return void toast.dismiss(notice.id);
      showChange(client, chat.id, { title: named.title });
      void client.invalidateQueries({ queryKey: ['chats'] });
      // The same, in another window.
      if (!written) return void toast.dismiss(notice.id);
      if (named.title === chat.title) return void toast(t('chat.titleSame'), { ...notice, description: named.title, duration: 4_000, action: undefined });
      toast.success(t('chat.titled'), { ...notice, description: named.title, duration: 10_000, action: { label: t('app.undo'), onClick: () => {
        // A name given since then is the newer choice.
        if (nameNow(client, chat.id) === named.title) save.mutate({ chat: { ...chat, title: named.title }, change: { title: chat.title } });
      } } });
    } catch (error) {
      if (stop.signal.aborted) return void toast.dismiss(notice.id);
      const own = error instanceof ApiError ? NO_TITLE[error.code] : undefined;
      // The list may still have the model from before.
      void client.invalidateQueries({ queryKey: ['chats'] });
      toast.error(own ? t(own) : errorMessage(error), { ...notice, description: undefined, duration: 6_000, action: undefined });
    } finally {
      titling.delete(chat.id);
    }
  };
}

/** What was asked for a chat and outlives its menu: a dialog, or work of a model. It stands outside the list, which can close meanwhile. */
export type AskedForChat = { kind: 'delete' | 'export' | 'title' | 'archive'; chat: NamedChat };
let asked: AskedForChat | undefined;
const watching = new Set<() => void>();
export function askForChat(next?: AskedForChat) {
  asked = next;
  for (const tell of watching) tell();
}
const watch = (tell: () => void) => { watching.add(tell); return () => { watching.delete(tell); }; };
export const useAskedForChat = () => useSyncExternalStore(watch, () => asked);
