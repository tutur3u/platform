import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowDown } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type SetStateAction, useEffect, useId, useMemo, useRef, useState } from 'react';
import { type ChatDetail, type ChatObservation, type ChatThread, observedChat, type ThinkingMode } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { askChoice } from '../../generate/chosen-model';
import { api } from '../api';
import { ThreadActivity } from './chat-activity';
import { changeDraft, chatQuery, composerDestination, deleteConversation, removalChannel, replaceDraft, type Destination, needsStudioReview, retainedStudio, useChatPrefill, useOpenChat } from '../chat-api';
import { useI18n } from '../i18n';
import { chatLink } from '../lib/chat-kept';
import { followSettings, pickModel, stillTheModel, useChatPick, windowModel } from '../lib/window-model';
import { metaQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { AddData, type IntakeDraft } from './add-data';
import type { TurnActions } from './chat-answer';
import { ChatComposer, type Draft } from './chat-composer';
import { ChatScopePicker } from './chat-scope';
import { ChatSource } from './chat-source';
import { ChatThreadActions } from './chat-thread-actions';
import { ChatUsage } from './chat-usage';
import './chat.css';
import './conversation.css';
import './chat-short-viewport.css';
import { EmptyConversation } from './conversation-empty';
import { LiveTurn } from './conversation-live';
import { ConversationLog } from './conversation-log';
import { FailedTurn, type FailedMessage } from './conversation-pending';
import { FOLD_HEIGHT, useConversationPreferences } from './conversation-preferences';
import { useFollowEnd } from './conversation-scroll';
import { clearUnsent, type Submission, unsentWords, useChatSession, useOutgoing } from './conversation-session';
import { appendText, composeQuestion, excerpt, QUESTION_LIMIT, questionRoom, splitQuestion, TURN_LIMIT } from './conversation-text';
import { ModelChoices } from './model-choices';
import { localStatusQuery } from './model-picker';
import { PAGE_X } from './page';

/** A question to send: the composer's draft, a stored turn again, or one that failed. */
interface Request {
  question: string;
  replace?: string;
  from: Submission['from'];
}

/** Nobody wants a phone keyboard to open because a button went away. */
const hasPointer = () => window.matchMedia('(hover: hover)').matches;

export function ChatThreadView({ detail, onRemoved }: { detail: ChatDetail; onRemoved: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const openChat = useOpenChat();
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
  const chosen = useQuery(settingsQuery);
  const defaults = chosen.data?.values;
  const providers = meta.data?.providers.filter((item) => item.canAnswer && (item.ready || item.local)) ?? [];
  const [target, setTarget] = useState<Destination>(() => turns.length ? { provider: thread.provider, model: thread.model } : { provider: null, model: null });
  // A chat with answers keeps the model it was using. One without has exactly the model chosen for Ask, or the one picked for it since.
  const answered = turns.length > 0;
  const kept = target.provider ? target : thread;
  const picked = useChatPick(thread.id);
  useEffect(() => { if (answered && !target.provider && thread.provider) setTarget({ provider: thread.provider, model: thread.model }); }, [answered, target, thread]);
  const choice = !answered ? picked : kept.provider ? { provider: kept.provider, model: kept.model ?? '' } : undefined;
  const wanted = windowModel(meta.data?.providers, defaults, choice);
  const localId = 'provider' in wanted && wanted.provider?.local ? wanted.provider.id : '';
  const local = useQuery({ ...localStatusQuery(localId), enabled: Boolean(localId) });
  const current = windowModel(meta.data?.providers, defaults, choice, local.data);
  const provider = 'provider' in current ? providers.find((item) => item.id === current.provider?.id) : undefined;
  const model = current.state === 'ready' ? current.model : current.state === 'unavailable' && provider ? current.name : '';
  const available = current.state === 'ready' && (!current.provider.local || local.data?.state === 'running');
  const needsModel = current.state === 'none' || current.state === 'unavailable';
  useEffect(() => { followSettings(client); }, [client]);

  const planTarget = useMemo(() => available && provider && !scopeChanged
    ? { provider: provider.id, model, scope: reviewedScope } : undefined,
    [available, provider, model, reviewedScope, scopeChanged]);

  const prefill = useChatPrefill(thread.id);
  const [session, sessionState] =
    useChatSession(thread.id, prefill || (turns.length ? '' : unsentWords()));
  const { composer: { draft: storedDraft, failures }, waiting, freshTurnId } = sessionState;
  useEffect(() => { if (!prefill && !turns.length) clearUnsent(); }, []);
  const draft = storedDraft.editing && !turns.some((turn) => turn.id === storedDraft.editing)
    ? { ...storedDraft, editing: undefined } : storedDraft;
  const setDraft = (change: SetStateAction<Draft>) => session.compose((state) =>
    changeDraft(state, typeof change === 'function' ? change(state.draft) : change));
  const discard = (message: FailedMessage) => session.compose((state) =>
    ({ ...state, failures: state.failures.filter((item) => item !== message) }));
  const [thinking, setThinking] = useState<ThinkingMode>('standard');
  const [confirming, setConfirming] = useState<Request & { replace: string; observed: ChatObservation }>();
  const [capture, setCapture] = useState<IntakeDraft>();
  const [source, setSource] = useState<AskSource>();
  const [unseenReply, setUnseenReply] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const compose = useRef<HTMLTextAreaElement>(null);
  const active = useOutgoing(session, sessionState, turns);
  const busy = Boolean(active);
  const scroll = useFollowEnd(turns.length > 0 || failures.length > 0 || busy);
  const foldAt = FOLD_HEIGHT[preferences.longReplies];

  useEffect(() => { if (!scroll.away) setUnseenReply(false); }, [scroll.away]);
  useEffect(() => { if (freshTurnId && !scroll.atEnd.current) setUnseenReply(true); }, [freshTurnId, scroll.atEnd]);

  const setDetail = (updated: ChatDetail) => {
    client.setQueryData(chatQuery(thread.id).queryKey, (cached) => cached ? updated : undefined);
    void client.invalidateQueries({ queryKey: ['chats'] });
  };
  const patch = useMutation({
    mutationFn: (partial: Partial<ChatThread>) => api<ChatThread>(`/api/chat/${thread.id}`, { method: 'PATCH', body: partial }),
    onSuccess: (value, partial) => {
      if (answered) setTarget((current) => composerDestination(current, partial));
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
    if (answered) setTarget(next);
    else pickModel(client, next.provider, next.model, thread.id);
    patch.mutate(next);
  };

  const focusComposer = () => compose.current?.focus();
  /** A pressed button that goes away would leave the keyboard nowhere. */
  const keepFocus = () => {
    if (hasPointer() && page.current?.contains(document.activeElement)) focusComposer();
  };
  const appendToDraft = (text: string) => setDraft((current) => ({ ...current, text: appendText(current.text, text, questionRoom(current.quote)) }));
  const draftAndFocus = (text: string) => { appendToDraft(text); focusComposer(); };
  const editQuestion = (question: string, editing?: string) => {
    const { quote, text } = splitQuestion(question);
    session.compose((state) => replaceDraft(state, { text, quote, editing }));
    focusComposer();
  };

  async function send(request: Request, confirmed?: ChatObservation) {
    const question = request.question.trim();
    const { replace, from } = request;
    if (!question || !provider || !available || locked || session.busy) return;
    if (scopeChanged || studioChanged) {
      toast.error(t(scopeChanged ? 'studio.scopeChanged' : 'studio.selectionChanged'));
      return;
    }
    const observed = confirmed ?? observedChat(detail);
    if (replace && replace !== observed.latest?.id && !confirmed) {
      setConfirming({ ...request, replace, observed });
      return;
    }
    if (from.kind === 'draft') focusComposer();
    else keepFocus();
    const sent = session.send(client, {
      question, replace, from, observed, thinking, provider: provider.id, model, locale: language, chosen: defaults && askChoice((key) => defaults[key]),
      // The model for Ask can be changed in another window, or while this waits for another chat.
      check: answered && kept.provider ? undefined : () => stillTheModel(client, { provider: provider.id, model }, thread.id),
    });
    scroll.toEnd();
    const outcome = await sent;
    if (!outcome) return;
    const failed = outcome.state !== 'done' && outcome.error !== undefined;
    if (!session.viewed) {
      // The reader is somewhere else: say it once, with the way back.
      const link = chatLink(thread.id, !turns.length && failed);
      const back = {
        description: excerpt(question, 80),
        action: { label: t('conversation.openChat'), onClick: () => void navigate({ to: '/chat', search: { thread: link } }) },
      };
      if (failed) toast.error(errorMessage(outcome.error), back);
      else if (outcome.state === 'done') toast(t('conversation.replyReady'), back);
    } else if (outcome.state === 'stale') {
      toast.error(errorMessage(outcome.error));
      if (from.kind === 'draft') focusComposer();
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

  // A new reply stands in for the turns it will replace; they return if it fails.
  const replaced = active?.replace ? turns.findIndex((turn) => turn.id === active.replace) : -1;
  const latestTurn = turns.at(-1);
  // Said once per step, never per piece: the reply itself is not a live region.
  const status = useMemo(() => active ? t(waiting ? 'conversation.waiting' : active.phase === 'sending' ? 'conversation.sending' : 'chat.answering')
    : freshTurnId && freshTurnId === latestTurn?.id ? t('conversation.readyWith', { text: excerpt(latestTurn.answer) }) : '',
    [active, waiting, freshTurnId, latestTurn, t]);
  const full = turns.length >= TURN_LIMIT && !draft.editing && !busy;
  const unreachable = !defaults && chosen.error;

  return (
    <div ref={page} className="chat-surface flex min-h-0 min-w-0 flex-1 flex-col"
      data-chat-motion={preferences.animations ? 'on' : 'off'} data-chat-text={preferences.textSize}>
      <header data-page="" className={`@container flex shrink-0 items-center gap-1 border-b py-2 ${PAGE_X}`}>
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
            <ConversationLog turns={turns} until={replaced < 0 ? turns.length : replaced} open={!failures.length && !active}
              freshTurnId={freshTurnId} threadId={thread.id} actions={actions} foldAt={foldAt} trackViewed={preferences.viewedTimes}
              canRetry={available} busy={busy} saving={patch.isPending || remove.isPending} planTarget={planTarget} />
            {failures.map((message) => (
              <FailedTurn key={message.id} message={message} foldAt={foldAt}
                canRetry={available && !locked && (!message.replace || turns.some((turn) => turn.id === message.replace))}
                onRetry={() => void send({ question: message.question, replace: message.replace, from: { kind: 'failed', id: message.id } })}
                onEdit={() => {
                  discard(message);
                  editQuestion(message.question, turns.some((turn) => turn.id === message.replace) ? message.replace : undefined);
                }}
                onDiscard={() => { keepFocus(); discard(message); }} />
            ))}
            {active && <LiveTurn key={active.id} session={session} foldAt={foldAt} />}
            {!turns.length && !failures.length && !busy && (
              <EmptyConversation scope={thread.scope} hasModel={providers.length > 0 || meta.isPending}
                onChoose={(text) => { session.compose((state) => replaceDraft(state, { text })); focusComposer(); }}
                onAdd={() => setCapture({})} onSetup={() => settings.open('models', 'ask')} />
            )}
          </div>
        </div>
        {scroll.away && (
          <Button type="button" size="sm" variant="outline" className="chat-latest" onClick={() => { keepFocus(); scroll.glideToEnd(); }}>
            <ArrowDown aria-hidden="true" />{t(unseenReply ? 'conversation.newReply' : 'conversation.latest')}
          </Button>
        )}
      </div>
      <div className="chat-dock">
        <p role="status" className="sr-only" data-chat-status="">{status}</p>
        {needsModel && !busy && (providers.length > 0 || turns.length > 0) && <ModelChoices providers={providers} gone={current.state === 'unavailable' ? current.name : undefined}
          onChoose={(id, next) => { changeDestination({ provider: id, model: next }); focusComposer(); }} onSetup={() => settings.open('models', 'ask')} />}
        {waiting && <p className="px-2 py-1 text-muted-foreground text-sm">{t('conversation.waiting')}</p>}
        {unreachable && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-sm">
          <span className="min-w-0 wrap-anywhere">{errorMessage(unreachable)}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void chosen.refetch()}>{t('conversation.retry')}</Button>
        </div>}
        {full && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-sm">
          <span className="min-w-0 flex-1 wrap-anywhere">{t('conversation.full')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => {
            void openChat(thread.scope, undefined, draft.text).then(() => session.compose((state) => ({ ...state, draft: { text: '' } })),
              (error) => toast.error(errorMessage(error)));
          }}>{t('chat.new')}</Button>
        </div>}
        {scopeChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.scopeChanged')}</p>}
        {studioChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.selectionChanged')}</p>}
        <ChatComposer reviewedStudio={reviewedStudio} onStudioReview={setReviewedStudio} threadId={thread.id} thinking={thinking} onThinking={setThinking} ref={compose} id={id} draft={draft} followUp={Boolean(turns.length || busy)} busy={busy} locked={locked}
          canSend={Boolean(available && draft.text.trim() && !patch.isPending && !scopeChanged && !studioChanged && !full)}
          provider={provider} model={model}
          onChange={setDraft} onAppend={appendToDraft} onStop={() => { keepFocus(); session.stop(); }}
          onSend={() => { if (!full) void send({ question: composeQuestion(draft.text, draft.quote), replace: draft.editing, from: { kind: 'draft' } }); }}
          onChoose={(next, name) => changeDestination({ provider: next, model: name })} />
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
        close={() => setCapture(undefined)} onReview={(input) => { setCapture(undefined); void navigate({ to: '/explorer/sources', search: { input } }); }} />
    </div>
  );
}
