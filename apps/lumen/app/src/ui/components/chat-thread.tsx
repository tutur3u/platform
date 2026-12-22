import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowDown } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type RefObject, type SetStateAction, useLayoutEffect, useEffect, useId, useMemo, useRef, useState } from 'react';
import { type ChatDetail, type ChatObservation, type ChatStreamEvent, type ChatThread, observedChat, type ThinkingMode } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { ApiError, api, apiStream } from '../api';
import { ThreadActivity } from './chat-activity';
import { chatQuery, composerDestination, deleteConversation, removalChannel, type ComposerState, type Destination, needsStudioReview, recoverStaleSend, retainedStudio, useChatPrefill } from '../chat-api';
import { setupQuery } from '../guide-api';
import { useI18n } from '../i18n';
import { rememberedModel } from '../lib/model-memory';
import { metaQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { AddData, type IntakeDraft } from './add-data';
import { ChatAnswer, type TurnActions } from './chat-answer';
import { ChatComposer, type Draft } from './chat-composer';
import { ChatScopePicker } from './chat-scope';
import { ChatSource } from './chat-source';
import { ChatThreadActions } from './chat-thread-actions';
import { ChatUsage } from './chat-usage';
import './chat.css';
import './conversation.css';
import './chat-short-viewport.css';
import { EmptyConversation } from './conversation-empty';
import { FailedTurn, PendingTurn, type FailedMessage, type OutgoingMessage } from './conversation-pending';
import { FOLD_HEIGHT, useConversationPreferences } from './conversation-preferences';
import { useFollowEnd } from './conversation-scroll';
import { appendText, composeQuestion, excerpt, QUESTION_LIMIT, questionRoom, quotedTurn, splitQuestion, startsSession } from './conversation-text';
import { localStatusQuery } from './model-picker';

/** A question to send: the composer's draft, a stored turn again, or one that failed. */
interface Request {
  question: string;
  replace?: string;
  from: { kind: 'draft' } | { kind: 'turn' } | { kind: 'failed'; id: string };
}

export function ChatThreadView({ detail, draftText, onRemoved }: { detail: ChatDetail; draftText: RefObject<string>; onRemoved: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const preferences = useConversationPreferences();
  const id = useId();
  const { thread, turns } = detail;
  const [reviewedStudio, setReviewedStudio] = useState(detail.studio);
  const [reviewedScope, setReviewedScope] = useState(thread.scope);
  const scopeChanged = JSON.stringify(reviewedScope) !== JSON.stringify(thread.scope);
  const studioChanged = needsStudioReview(reviewedStudio, detail.studio);
  useEffect(() => {
    setReviewedStudio((approved) => retainedStudio(approved, detail.studio));
  }, [detail.studio]);
  const meta = useQuery(metaQuery);
  const defaults = useQuery(settingsQuery).data?.values;
  const providers = meta.data?.providers.filter((item) => item.canAnswer && (item.ready || item.local)) ?? [];
  const [target, setTarget] = useState<Destination>(() => ({ provider: thread.provider, model: thread.model }));
  const preferred = target.provider ?? defaults?.['default.ask.provider'];
  const provider = providers.find((item) => item.id === preferred) ?? providers[0];
  const modelFor = (item: typeof providers[number]) =>
    (defaults?.['default.ask.provider'] === item.id && defaults['default.ask.model'])
    || rememberedModel(item.id) || item.defaultModel;
  const model = provider ? (target.provider === provider.id ? target.model ?? modelFor(provider) : modelFor(provider)) : '';
  const fallback = Boolean(provider && preferred && preferred !== provider.id);
  const resolved = Boolean(provider && defaults && model && !fallback);
  useEffect(() => {
    if (!provider || !resolved || (target.provider && target.model)) return;
    setTarget({ provider: provider.id, model });
  }, [provider, resolved, target, model]);
  // Observe the picker's existing status without issuing another local probe.
  const local = useQuery({ ...localStatusQuery(provider?.id ?? ''), enabled: false });
  const available = Boolean(resolved && provider && target.provider === provider.id && target.model === model && (!provider.local || local.data?.state === 'running'));

  const planTarget = useMemo(() => available && provider && !scopeChanged
    ? { provider: provider.id, model, scope: reviewedScope } : undefined,
    [available, provider, model, reviewedScope, scopeChanged]);

  const prefill = useChatPrefill(thread.id);
  const [{ draft: storedDraft, failures }, setComposer] = useState<ComposerState>({ draft: { text: prefill }, failures: [] });
  const draft = storedDraft.editing && !turns.some((turn) => turn.id === storedDraft.editing)
    ? { ...storedDraft, editing: undefined } : storedDraft;
  useLayoutEffect(() => { draftText.current = draft.text; }, [draftText, draft.text]);
  const setDraft = (change: SetStateAction<Draft>) => setComposer((state) => ({
    ...state, draft: typeof change === 'function' ? change(state.draft) : change,
  }));
  const setFailures = (change: (items: FailedMessage[]) => FailedMessage[]) =>
    setComposer((state) => ({ ...state, failures: change(state.failures) }));
  const [thinking, setThinking] = useState<ThinkingMode>('standard');
  const [outgoing, setOutgoing] = useState<OutgoingMessage>();
  const [confirming, setConfirming] = useState<Request & { replace: string; observed: ChatObservation }>();
  const [capture, setCapture] = useState<IntakeDraft>();
  const [source, setSource] = useState<AskSource>();
  const [freshTurnId, setFreshTurnId] = useState<string>();
  const [unseenReply, setUnseenReply] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const compose = useRef<HTMLTextAreaElement>(null);
  const scroll = useFollowEnd();
  // The sent message stays until the thread holds its stored turn, so neither is missing for a frame.
  const active = outgoing?.replyId && turns.some((turn) => turn.id === outgoing.replyId) ? undefined : outgoing;
  // Retire the streaming placeholder permanently when the stored reply takes over.
  useLayoutEffect(() => {
    if (outgoing && !active) setOutgoing(undefined);
  }, [active, outgoing]);
  const busy = Boolean(active);
  const foldAt = FOLD_HEIGHT[preferences.longReplies];

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (!scroll.away) setUnseenReply(false); }, [scroll.away]);

  const setDetail = (updated: ChatDetail) => {
    client.setQueryData(chatQuery(thread.id).queryKey, (cached) => cached ? updated : undefined);
    void client.invalidateQueries({ queryKey: ['chats'] });
  };
  const patch = useMutation({
    mutationFn: (partial: Partial<ChatThread>) => api<ChatThread>(`/api/chat/${thread.id}`, { method: 'PATCH', body: partial }),
    onSuccess: (value, partial) => {
      setTarget((current) => composerDestination(current, partial));
      if (partial.scope) setReviewedScope(partial.scope);
      // Changing the scope revokes the selection on the server in the same transaction.
      const changed = JSON.stringify(detail.thread.scope) !== JSON.stringify(value.scope);
      setDetail({ ...detail, thread: value, studio: changed ? [] : detail.studio });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => deleteConversation(thread.id),
    onSuccess: async () => {
      try {
        const channel = new BroadcastChannel(removalChannel);
        channel.postMessage(thread.id);
        channel.close();
      } catch {
        // Other tabs also revalidate on focus when messaging is unavailable.
      }
      onRemoved();
      await navigate({ to: '/chat', search: { empty: true }, replace: true });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const locked = busy || patch.isPending || remove.isPending;
  const changeDestination = (next: { provider: string; model: string }) => {
    if (locked) return;
    // Switch immediately, including when a local server has no model yet.
    // A failed preference save must not re-enable the former cloud target.
    setTarget(next);
    patch.mutate(next);
  };

  const focusComposer = () => compose.current?.focus();
  const appendToDraft = (text: string) => setDraft((current) => ({ ...current, text: appendText(current.text, text, questionRoom(current.quote)) }));
  const draftAndFocus = (text: string) => { appendToDraft(text); focusComposer(); };
  const editQuestion = (question: string, editing?: string) => {
    const { quote, text } = splitQuestion(question);
    setDraft({ text, quote, editing });
    focusComposer();
  };

  async function send(request: Request, confirmed?: ChatObservation) {
    const question = request.question.trim();
    const { replace, from } = request;
    if (!question || !provider || !available || locked || controller.current) return;
    if (scopeChanged || studioChanged) {
      toast.error(t(scopeChanged ? 'studio.scopeChanged' : 'studio.selectionChanged'));
      return;
    }
    const observed = confirmed ?? observedChat(detail);
    if (replace && replace !== observed.latest?.id && !confirmed) {
      setConfirming({ ...request, replace, observed });
      return;
    }
    if (from.kind === 'draft') {
      setDraft({ text: '' });
      focusComposer();
    }
    if (from.kind === 'failed') setFailures((items) => items.filter((item) => item.id !== from.id));
    const current = new AbortController();
    controller.current = current;
    // Kept beside the state so a failure reports what had really arrived.
    let message: OutgoingMessage = { id: crypto.randomUUID(), question, replace, provider: provider.id, model, phase: 'sending', text: '' };
    const show = (change: Partial<OutgoingMessage>) => {
      message = { ...message, ...change };
      setOutgoing(message);
    };
    show({});
    scroll.toEnd();
    let completed = false;
    try {
      await apiStream<ChatStreamEvent>(`/api/chat/${thread.id}/send`, {
        body: { question, thinking, provider: provider.id, model, locale: language, replace, observed },
        signal: current.signal,
        // The server answers the request before the model replies, which is what makes it sent.
        fetch: (async (...input: Parameters<typeof fetch>) => {
          const response = await fetch(...input);
          if (response.ok && !current.signal.aborted) show({ phase: 'sent' });
          return response;
        }) as typeof fetch,
        onEvent: (event) => {
          if (completed || current.signal.aborted) return;
          if (event.type === 'step') {
            show({ steps: [...(message.steps ?? []), event.step] });
          } else if (event.type === 'done') {
            completed = true;
            setDetail(event.detail);
            const replyId = event.detail.turns.at(-1)?.id;
            show({ replyId });
            setFreshTurnId(replyId);
            if (!scroll.atEnd.current) setUnseenReply(true);
            // A rewritten turn takes the later ones with it, so nothing can still be editing them.
            setDraft((value) => value.editing && !event.detail.turns.some((turn) => turn.id === value.editing)
              ? { ...value, editing: undefined } : value);
          } else if (event.type === 'delta') show({ text: message.text + event.text });
        },
      });
      if (!completed) throw new ApiError('offline');
    } catch (error) {
      if (completed) return;
      if (error instanceof ApiError && (error.code === 'chat_stale' || error.code === 'chat_studio_stale')) {
        toast.error(errorMessage(error));
        if (from.kind !== 'turn') {
          setComposer((state) => recoverStaleSend(state, from.kind === 'draft' ? draft : undefined, { ...message, error }));
        }
        void client.invalidateQueries({ queryKey: ['studio', 'chat', thread.id] });
        void client.invalidateQueries({ queryKey: ['chats'] });
        void client.invalidateQueries({ queryKey: chatQuery(thread.id).queryKey });
        void client.invalidateQueries({ queryKey: ['usage'] });
        if (from.kind === 'draft') focusComposer();
      } else {
        setFailures((items) => [...items, { ...message, error: current.signal.aborted ? undefined : error }]);
      }
      setOutgoing(undefined);
    } finally {
      controller.current = null;
      if (completed) {
        void client.invalidateQueries({ queryKey: ['usage'] });
        void client.invalidateQueries({ queryKey: setupQuery.queryKey });
      }
    }
  }

  const handlers: TurnActions = {
    hold: scroll.hold,
    reply: (quote) => {
      // Typed words keep their place; a long draft shortens the quote.
      setDraft((current) => ({ ...current, quote: excerpt(quote, Math.max(1, QUESTION_LIMIT - 4 - current.text.length)) }));
      focusComposer();
    },
    edit: (turn) => editQuestion(turn.question, turn.id),
    retry: (turn) => void send({ question: turn.question, replace: turn.id, from: { kind: 'turn' } }),
    save: (turn) => setCapture({ text: turn.answer, chatOrigin: `chat:${thread.id}:${turn.id}` }),
    open: setSource,
    jump: scroll.jump,
    draft: draftAndFocus,
  };
  const latest = useRef(handlers);
  latest.current = handlers;
  const actions = useMemo<TurnActions>(() => ({
    hold: () => latest.current.hold(),
    reply: (quote) => latest.current.reply(quote),
    edit: (turn) => latest.current.edit(turn),
    retry: (turn) => latest.current.retry(turn),
    save: (turn) => latest.current.save(turn),
    open: (item) => latest.current.open(item),
    jump: (turnId) => latest.current.jump(turnId),
    draft: (text) => latest.current.draft(text),
  }), []);

  const quotes = useMemo(() => turns.map((turn, index) => {
    const { quote } = splitQuestion(turn.question);
    return quote ? quotedTurn(turns, index, quote) : undefined;
  }), [turns]);
  // A new reply stands in for the turns it will replace; they return if it fails.
  const replaced = active?.replace ? turns.findIndex((turn) => turn.id === active.replace) : -1;
  const shown = replaced < 0 ? turns : turns.slice(0, replaced);
  const status = active ? t(active.phase === 'sending' ? 'conversation.sending' : 'chat.answering')
    : freshTurnId && freshTurnId === turns.at(-1)?.id ? t('conversation.replyReady') : '';


  return (
    <div className="chat-surface flex min-h-0 min-w-0 flex-1 flex-col"
      data-chat-motion={preferences.animations ? 'on' : 'off'} data-chat-text={preferences.textSize}>
      <header className="@container flex shrink-0 items-center gap-1 border-b px-3 py-2 md:px-5">
        <div className="flex min-w-0 flex-1 flex-col items-start @lg:flex-row @lg:items-center @lg:gap-3">
          <h2 className="max-w-full truncate font-semibold text-base tracking-tight @lg:flex-1" title={thread.title}>{thread.title || t('chat.untitled')}</h2>
          <div className="-ml-2 max-w-full @lg:ml-0 @lg:max-w-[42%]">
            <ChatScopePicker threadId={thread.id} review={scopeChanged ? () => setReviewedScope(thread.scope) : undefined} disabled={locked} scope={thread.scope} change={(scope) => patch.mutate({ scope })} />
          </div>
        </div>
        <div className="flex items-center text-muted-foreground">
          <ThreadActivity turns={turns} />
          {detail.usage.requests > 0 && <ChatUsage thread value={detail.usage} />}
          <ChatThreadActions detail={detail} locked={locked} update={patch.mutate} remove={remove.mutate} />
        </div>
      </header>
      <div className="chat-stage">
        <div className="chat-viewport" data-chat-viewport="" ref={scroll.view} onScroll={scroll.onScroll}>
          <div className="chat-log">
            {shown.map((turn, index) => (
              <ChatAnswer key={turn.id} turn={turn} planTarget={locked ? undefined : planTarget} threadId={thread.id} actions={actions}
                last={index === turns.length - 1 && !failures.length && !active} fresh={freshTurnId === turn.id}
                showTime={startsSession(turn.createdAt, turns[index - 1]?.createdAt)} quoted={quotes[index]}
                foldAt={foldAt} trackViewed={preferences.viewedTimes} canRetry={available} disabled={locked} />
            ))}
            {failures.map((message) => (
              <FailedTurn key={message.id} message={message} foldAt={foldAt}
                canRetry={available && !locked && (!message.replace || turns.some((turn) => turn.id === message.replace))}
                onRetry={() => void send({ question: message.question, replace: message.replace, from: { kind: 'failed', id: message.id } })}
                onEdit={() => {
                  setFailures((items) => items.filter((item) => item !== message));
                  editQuestion(message.question, turns.some((turn) => turn.id === message.replace) ? message.replace : undefined);
                }}
                onDiscard={() => setFailures((items) => items.filter((item) => item !== message))} />
            ))}
            {active && <PendingTurn key={active.id} message={active} foldAt={foldAt} />}
            {!turns.length && !failures.length && !busy && (
              <EmptyConversation scope={thread.scope} hasModel={Boolean(provider) || meta.isPending}
                onChoose={(text) => { setDraft({ text }); focusComposer(); }}
                onAdd={() => setCapture({})} onSetup={() => settings.open('models')} />
            )}
          </div>
        </div>
        {scroll.away && (
          <Button type="button" size="sm" variant="outline" className="chat-latest" onClick={scroll.glideToEnd}>
            <ArrowDown aria-hidden="true" />{t(unseenReply ? 'conversation.newReply' : 'conversation.latest')}
          </Button>
        )}
      </div>
      <div className="chat-dock">
        <p role="status" className="sr-only">{status}</p>
        {fallback && provider && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-sm">
          <span className="min-w-0 wrap-anywhere">{t('studio.modelUnavailable', { name: preferred ?? '' })}</span>
          <Button type="button" variant="outline" size="sm" disabled={locked}
            onClick={() => changeDestination({ provider: provider.id, model })}>
            {t('studio.useProvider', { name: provider.label })}
          </Button>
        </div>}
        {scopeChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.scopeChanged')}</p>}
        {studioChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.selectionChanged')}</p>}
        <ChatComposer reviewedStudio={reviewedStudio} onStudioReview={setReviewedStudio} threadId={thread.id} thinking={thinking} onThinking={setThinking} ref={compose} id={id} draft={draft} followUp={Boolean(turns.length || busy)} busy={busy} locked={locked}
          canSend={Boolean(available && draft.text.trim() && !patch.isPending && !scopeChanged && !studioChanged)}
          providers={providers} provider={provider} model={model}
          onChange={setDraft} onAppend={appendToDraft} onStop={() => controller.current?.abort()}
          onSend={() => void send({ question: composeQuestion(draft.text, draft.quote), replace: draft.editing, from: { kind: 'draft' } })}
          onProvider={(next) => {
            const item = providers.find((entry) => entry.id === next);
            if (item) changeDestination({ provider: next, model: modelFor(item) });
          }}
          onModel={(next) => { if (provider) changeDestination({ provider: provider.id, model: next }); }}
          onSetup={() => settings.open('models')} />
      </div>
      <ChatSource source={source} close={() => setSource(undefined)} />
      <AlertDialog open={Boolean(confirming)} onOpenChange={(open) => { if (!open) setConfirming(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('chat.replaceTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('chat.replaceWarning')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (confirming) void send(confirming, confirming.observed);
            }}>{t('chat.replaceConfirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AddData draft={capture} collection={thread.scope.kind === 'collections' && thread.scope.ids.length === 1 ? thread.scope.ids[0] : undefined}
        close={() => setCapture(undefined)} onReview={(input) => { setCapture(undefined); void navigate({ to: '/data', search: { layer: 'raw', input } }); }} />
    </div>
  );
}
