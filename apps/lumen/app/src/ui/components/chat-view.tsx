import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { leaveDraft, ownsDraft, rememberConversation } from '../lib/chat-entry';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { ApiError, api } from '../api';
import { chatRoute } from '../router';
import { carrySpoken, forgetSpoken, spokenWords } from '../spoken';
import { chatQuery, removalChannel } from '../chat-api';
import { chatLoads, noChat } from '../chat-early';
import type { MindStatus } from '../../mind/types';
import { mindStatusQuery } from '../mind-api';
import { useI18n } from '../i18n';
import { useCreateChat } from './chat-list';
import { ChatThreadView } from './chat-thread';
import { ConversationHero } from './conversation-empty';
import { TypingDots } from './conversation-pending';
import { useConversationPreferences } from './conversation-preferences';
import { askedWords, dropAsks } from '../lib/ask-drafts';
import { forgetUnread, heldSession, keepUnsent, keepUnsentFiles } from './conversation-session';
import { preloadMarkdown } from './markdown';

/**
 * Chats last seen without a message, and the start of Lumen they lived in. They end with it, although nobody deleted them.
 * Kept here because the page and its data go away while Lumen does not answer.
 */
const blank = new Map<string, string>();

/** What was typed and said in a chat that goes away unsent waits for the next new one. */
function handOn(chat: string) {
  const session = heldSession(chat);
  keepUnsent(session?.words() ?? '', session?.files(), session?.tags());
  session?.drop();
  carrySpoken(chat);
}

/** The open thread; the thread list lives in the shell's sidebar while Chat is open. */
export function ChatView() {
  const { thread } = chatRoute.useSearch();
  const id = thread?.replace(/^draft-/, '');
  return <Conversation key={id} thread={id} draftLink={thread !== id} />;
}

function Conversation({ thread, draftLink }: { thread?: string; draftLink: boolean }) {
  useEffect(() => { void preloadMarkdown(); }, []);
  const [owned] = useState(() => Boolean(thread && draftLink && ownsDraft(thread)));
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (!owned || !thread || !draftLink) return;
    const onHide = (event: PageTransitionEvent) => {
      if (!event.persisted) leaveDraft(thread);
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      mounted.current = false;
      // React may immediately remount the effect in Strict Mode, and a first reply turns the draft into a chat.
      queueMicrotask(() => {
        if (mounted.current) return;
        // Lumen is still writing here; the chat stays until its reply is seen.
        if (heldSession(thread)?.busy) return;
        handOn(thread);
        leaveDraft(thread);
      });
    };
  }, [owned, thread, draftLink]);
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const [recovery, setRecovery] = useState<{ text: string }>();
  const { animations } = useConversationPreferences();
  const create = useCreateChat();
  const detail = useQuery({ ...chatQuery(thread ?? ''), enabled: Boolean(thread) && !recovery, refetchOnWindowFocus: 'always' });
  // A chat deleted with a record leaves no words behind, not even here.
  const erased = useQuery(mindStatusQuery).data?.erased.chats.includes(thread ?? '');
  const client = useQueryClient();
  const missing = detail.error instanceof ApiError && detail.error.code === 'not_found';
  const forget = useCallback((id: string) => {
    const session = heldSession(id);
    // Another window deleted the chat. Its words are shown below, and files that wait here go to the next new chat.
    if (id === thread) keepUnsentFiles(session?.files().filter(({ record }) => !record) ?? []);
    if (id === thread) setRecovery({ text: [session?.words(), askedWords(id), spokenWords(id)].filter(Boolean).join('\n\n') });
    session?.drop();
    // Also for a chat this window holds nothing else of.
    dropAsks(id);
    forgetUnread([id]);
    forgetSpoken(id, (words) => { if (id === thread) setRecovery((now) => now && { text: [now.text, words].filter(Boolean).join('\n\n') }); });
    // A removal is final even if this tab cannot reach the server to refetch.
    client.removeQueries({ queryKey: chatQuery(id).queryKey });
    client.removeQueries({ queryKey: ['plans', id] });
    client.removeQueries({ queryKey: ['studio', 'chat', id] });
    void client.invalidateQueries({ queryKey: ['chats'] });
  }, [client, thread]);
  const run = detail.data?.turns.length ? '' : detail.data?.run;
  useEffect(() => {
    if (!thread || run === undefined) return;
    if (run) blank.set(thread, run); else blank.delete(thread);
  }, [thread, run]);
  useEffect(() => {
    if (!thread || !missing || recovery || (draftLink && !owned)) return;
    const before = blank.get(thread);
    if (!before || erased) return forget(thread);
    let here = true;
    const look = async () => {
      const status = await api<MindStatus>('/api/mind/status').catch(() => undefined);
      if (!here) return;
      // Nothing is forgotten or handed on before Lumen says which of the two it is.
      if (!status) return void setTimeout(look, 1_000);
      client.setQueryData(mindStatusQuery.queryKey, status);
      if (status.run === before || status.erased.chats.includes(thread)) return forget(thread);
      // Lumen started again and nobody deleted this chat. What was typed and said in it waits for the next new one.
      handOn(thread);
      forgetUnread([thread]);
      void navigate({ to: '/chat', search: { empty: true }, replace: true });
    };
    void look();
    return () => { here = false; };
  }, [client, forget, navigate, thread, missing, recovery, draftLink, owned, erased]);
  const abandoned = draftLink && !owned && (missing || detail.data?.turns.length === 0);
  const current = missing || recovery || abandoned ? undefined : detail.data;
  useEffect(() => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(removalChannel);
    } catch {
      return;
    }
    channel.onmessage = ({ data }) => {
      if (typeof data === 'string' && data) forget(data);
    };
    return () => channel.close();
  }, [forget]);
  const hasTurns = Boolean(current?.turns.length);
  const shows = Boolean(current);
  const loads = !shows && !recovery && !detail.error && thread;
  // What is typed until the box is there waits for it.
  useEffect(() => { if (loads) chatLoads(loads); else if (!shows) noChat(); }, [loads, shows]);
  useEffect(() => {
    if (thread && hasTurns) {
      rememberConversation(thread);
      if (draftLink) void navigate({ to: '/chat', search: { thread }, replace: true });
    } else if (abandoned) {
      void navigate({ to: '/chat', search: { empty: true }, replace: true });
    }
  }, [thread, hasTurns, draftLink, abandoned, navigate]);
  if (recovery) return <div className="mx-auto flex w-full max-w-xl flex-col gap-3 p-5">
      <p role="alert">{t('studio.chatRemoved')}</p>
      {recovery.text && !erased && <textarea readOnly rows={5} aria-label={t('chat.question')} value={recovery.text}
        className="rounded-lg border bg-background p-3" onFocus={(event) => event.target.select()} />}
      <Button variant="outline" onClick={() => void navigate({ to: '/chat', search: { empty: true }, replace: true })}>
        {t('chat.back')}
      </Button>
    </div>;
  const start = <Button disabled={create.isPending} onClick={() => create.mutate()}><Plus aria-hidden="true" />{t('chat.new')}</Button>;
  return (
    <div id="guide-chat" className="relative flex h-full min-h-0 flex-col overflow-clip">
      {current ? <ChatThreadView detail={current} />
        : <div className="chat-surface grid min-h-0 flex-1 content-center overflow-y-auto p-5" data-chat-motion={animations ? 'on' : 'off'}>
          {detail.error
            ? <div role="alert" className="chat-hero"><h2>{errorMessage(detail.error)}</h2>
                <div className="flex flex-wrap justify-center gap-2">
                  {!missing && <Button variant="outline" disabled={detail.isFetching} onClick={() => void detail.refetch()}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button>}
                  {start}
                </div>
              </div>
            : thread
              ? <p role="status" className="justify-self-center"><TypingDots /><span className="sr-only">{t('app.loading')}</span></p>
              : <ConversationHero title={t('conversation.startTitle')}>{start}</ConversationHero>}
        </div>}
    </div>
  );
}
