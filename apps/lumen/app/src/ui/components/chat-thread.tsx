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
import { type ChatDetail, type ChatObservation, type ChatThread, type ChatTurn, observedChat, type ThinkingMode } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { askChoice } from '../../generate/chosen-model';
import { api } from '../api';
import { ThreadActivity } from './chat-activity';
import { expectChat, useChatPageKeyboard } from '../chat-early';
import { hasPointer, offerKeyboard } from '../chat-keyboard';
import { changeDraft, chatQuery, composerDestination, deleteConversation, removalChannel, replaceDraft, type Destination, needsStudioReview, retainedStudio, useChatPrefill, useOpenChat } from '../chat-api';
import { type ChatFile, filesOf, isReading, readFiles, takesFiles, useReading, whileReading } from '../chat-files';
import { useGoes } from '../lib/files-go';
import { useI18n } from '../i18n';
import { chatLink } from '../lib/chat-kept';
import { droppedFiles } from '../lib/import-files';
import { opensMidway } from '../lib/same-place';
import { addWritten } from '../lib/typed-text';
import { followSettings, pickModel, stillTheModel, useChatPick, windowModel } from '../lib/window-model';
import { metaQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { takeSpoken } from '../spoken';
import { AddData, type IntakeDraft } from './add-data';
import type { TurnActions } from './chat-answer';
import { lift } from './chat-motion';
import { ChatComposer, type Draft } from './chat-composer';
import { QuoteSelection } from './chat-quote';
import { ChatScopePicker } from './chat-scope';
import { ChatSource } from './chat-source';
import { useStartFrom } from './chat-origin';
import { ChatThreadActions } from './chat-thread-actions';
import { ChatUsage } from './chat-usage';
import './chat.css';
import './conversation.css';
import './chat-short-viewport.css';
import { DictationBar } from './dictation-bar';
import { EmptyConversation } from './conversation-empty';
import { LiveTurn } from './conversation-live';
import { ConversationLog } from './conversation-log';
import { FailedTurn, type FailedMessage } from './conversation-pending';
import { FOLD_HEIGHT, useConversationPreferences } from './conversation-preferences';
import { useFollowEnd } from './conversation-scroll';
import { chatSession, clearUnsent, type Submission, unsentFiles, unsentWords, useChatSession, useOutgoing } from './conversation-session';
import { appendText, composeQuestion, excerpt, QUESTION_LIMIT, questionRoom, splitQuestion, tooMany, TURN_LIMIT, wayBack } from './conversation-text';
import { MessageMenu } from './message-menu';
import { ModelChoices } from './model-choices';
import { localStatusQuery } from './model-picker';
import { PAGE_X } from './page';
import { ReadingBar } from './reading-bar';

/** A question to send: the composer's draft, a stored turn again, or one that failed. */
interface Request {
  question: string;
  replace?: string;
  files?: ChatFile[];
  pictures?: Submission['pictures'];
  from: Submission['from'];
}

export function ChatThreadView({ detail, onRemoved }: { detail: ChatDetail; onRemoved: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const openChat = useOpenChat();
  const preferences = useConversationPreferences();
  const startFrom = useStartFrom();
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
    useChatSession(thread.id, prefill || (turns.length ? '' : unsentWords()), prefill || turns.length ? [] : unsentFiles());
  const { composer: { draft: storedDraft, failures }, waiting, freshTurnId } = sessionState;
  useEffect(() => { if (!prefill && !turns.length) { clearUnsent(); takeSpoken(thread.id); } }, []);
  const draft = storedDraft.editing && !turns.some((turn) => turn.id === storedDraft.editing)
    ? { ...storedDraft, editing: undefined } : storedDraft;
  const setDraft = (change: SetStateAction<Draft>) => session.compose((state) =>
    changeDraft(state, typeof change === 'function' ? change(state.draft) : change));
  const discard = (message: FailedMessage) => session.compose((state) =>
    ({ ...state, failures: state.failures.filter((item) => item !== message) }));
  const [thinking, setThinking] = useState<ThinkingMode>('standard');
  const [confirming, setConfirming] = useState<Request & { replace: string; observed: ChatObservation }>();
  // It holds the question with its quote, which can repeat what was deleted for good. The words are still in the box, without it.
  useEffect(() => { setConfirming(undefined); }, [sessionState.erasures]);
  const [capture, setCapture] = useState<IntakeDraft>();
  const [source, setSource] = useState<AskSource>();
  const [unseenReply, setUnseenReply] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const compose = useRef<HTMLTextAreaElement>(null);
  useChatPageKeyboard(thread.id, compose, (words) => {
    const text = addWritten(session.read().composer.draft.text, words);
    setDraft((current) => ({ ...current, text }));
  });
  const active = useOutgoing(session, sessionState, turns);
  const busy = Boolean(active);
  const [midway] = useState(opensMidway);
  const scroll = useFollowEnd(turns.length > 0 || failures.length > 0 || busy, midway, busy);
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

  const focusComposer = () => compose.current?.focus({ preventScroll: true });
  /** A pressed button that goes away would leave the keyboard nowhere. */
  const keepFocus = () => {
    if (hasPointer() && page.current?.contains(document.activeElement)) focusComposer();
  };
  const appendToDraft = (text: string) => setDraft((current) => ({ ...current, text: appendText(current.text, text) }));
  const draftAndFocus = (text: string) => { appendToDraft(text); focusComposer(); };
  const [over, setOver] = useState(false);
  const goes = useGoes(draft.files ?? [], provider?.id, model);
  const reading = useReading(thread.id);
  const addFiles = async (list: File[] | Promise<File[]>) => {
    const problems = await whileReading(thread.id, async () => {
      const { files, problems } = await readFiles(await list, session.read().composer.draft.files?.length ?? 0);
      // Another file can have been added meanwhile.
      if (files.length) setDraft((current) => ({ ...current, files: [...current.files ?? [], ...files] }));
      return problems;
    });
    for (const { key, name } of problems) toast.error(t(key, { name }));
    // Reading a file takes a while, and the person may be writing somewhere else by now.
    offerKeyboard(compose.current);
  };
  const editQuestion = (question: string, editing?: string, files?: ChatFile[]) => {
    const { quote, text } = splitQuestion(question);
    session.compose((state) => replaceDraft(state, { text, quote, editing, files }));
    focusComposer();
  };

  async function send(request: Request, confirmed?: ChatObservation) {
    const question = request.question.trim();
    const { replace, from, files, pictures } = request;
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
    if (from.kind === 'draft') { focusComposer(); lift(); }
    else keepFocus();
    const sent = session.send(client, {
      question, replace, files, pictures, from, observed, thinking, provider: provider.id, model, locale: language, chosen: defaults && askChoice((key) => defaults[key]),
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
      if (from.kind === 'draft') offerKeyboard(compose.current);
    }
  }

  const handlers = {
    hold: scroll.hold,
    reply: (quote: string) => {
      // Typed words keep their place; a long draft shortens the quote.
      setDraft((current) => ({ ...current, quote: excerpt(quote, Math.max(1, QUESTION_LIMIT - 4 - current.text.length)) }));
      focusComposer();
    },
    edit: (turn: ChatTurn) => editQuestion(turn.question, turn.id, filesOf(turn)),
    // Files go out again only from the box, where the person reads who gets them.
    retry: (turn: ChatTurn) => filesOf(turn).length ? editQuestion(turn.question, turn.id, filesOf(turn)) : void send({ question: turn.question, replace: turn.id, from: { kind: 'turn' } }),
    save: (turn: ChatTurn) => setCapture({ text: turn.answer, chatOrigin: `chat:${thread.id}:${turn.id}` }),
    open: setSource,
    jump: scroll.jump,
    startFrom: (turn: ChatTurn) => void startFrom(thread.id, turn, (next) => navigate({ to: '/chat', search: { thread: next } })).finally(expectChat()),
    draft: draftAndFocus,
  } satisfies TurnActions;
  const latest = useRef(handlers);
  latest.current = handlers;
  const actions = useMemo(() => ({
    hold: () => latest.current.hold(),
    reply: (quote: string) => latest.current.reply(quote),
    edit: (turn: ChatTurn) => latest.current.edit(turn),
    retry: (turn: ChatTurn) => latest.current.retry(turn),
    save: (turn: ChatTurn) => latest.current.save(turn),
    open: (item: AskSource) => latest.current.open(item),
    jump: (turnId: string, mine?: boolean) => latest.current.jump(turnId, mine),
    startFrom: (turn: ChatTurn) => latest.current.startFrom(turn),
    draft: (text: string) => latest.current.draft(text),
  }) satisfies TurnActions, []);

  // A new reply stands in for the turns it will replace; they return if it fails.
  const replaced = active?.replace ? turns.findIndex((turn) => turn.id === active.replace) : -1;
  const latestTurn = turns.at(-1);
  const backFrom = (question: string) => wayBack(replaced < 0 ? turns : turns.slice(0, replaced), question, actions.jump);
  // Said once per step, never per piece: the reply itself is not a live region.
  const status = useMemo(() => active ? t(waiting ? 'conversation.waiting' : active.phase === 'sending' ? 'conversation.sending' : 'chat.answering')
    : freshTurnId && freshTurnId === latestTurn?.id ? t('conversation.readyWith', { text: excerpt(latestTurn.answer) }) : '',
    [active, waiting, freshTurnId, latestTurn, t]);
  const fits = !tooMany(draft.text, questionRoom(draft.quote));
  const full = turns.length >= TURN_LIMIT && !draft.editing && !busy;
  // As in the sidebar: a new chat goes by its first question until its title is stored.
  const title = thread.title || active?.question || failures[0]?.question || t(turns.length ? 'chat.untitled' : 'chat.new');
  const unreachable = !defaults && chosen.error;
  // The box takes the keyboard at once, so the name of the page is said beside it. It has to change to be heard.
  const [arrived, setArrived] = useState('');
  useEffect(() => { setArrived(`${t('chat.title')}: ${title}`); }, []);

  return (
    <div ref={page} className="chat-surface flex min-h-0 min-w-0 flex-1 flex-col"
      data-over={over || undefined}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void addFiles(droppedFiles(event.dataTransfer));
      }}
      data-chat-motion={preferences.animations ? 'on' : 'off'} data-chat-text={preferences.textSize}>
      <header data-page="" className={`@container flex shrink-0 items-center gap-1 border-b py-2 ${PAGE_X}`}>
        <div className="flex min-w-0 flex-1 flex-col items-start @lg:flex-row @lg:items-center @lg:gap-3">
          <h2 className="max-w-full truncate font-semibold text-base tracking-tight @lg:flex-1" title={title}>{title}</h2>
          <div className="-ml-2 max-w-full @lg:ml-0 @lg:max-w-[42%]">
            <ChatScopePicker threadId={thread.id} answers={{ provider, model }} review={scopeChanged ? () => setReviewedScope(thread.scope) : undefined} disabled={locked} scope={thread.scope} change={(scope) => patch.mutate({ scope })} />
          </div>
        </div>
        <div className="flex items-center text-muted-foreground">
          <ThreadActivity turns={turns} />
          {detail.usage.requests > 0 && <ChatUsage value={detail.usage} />}
          <ChatThreadActions detail={detail} locked={locked} update={patch.mutate} remove={remove.mutate} />
        </div>
      </header>
      <div className="chat-stage">
        <div className="chat-viewport" data-chat-viewport="" ref={scroll.view} onScroll={scroll.onScroll}>
          <div className="chat-glide"><div className="chat-log">
            <ConversationLog turns={turns} until={replaced < 0 ? turns.length : replaced} open={!failures.length && !active}
              freshTurnId={freshTurnId} threadId={thread.id} actions={actions} foldAt={foldAt} trackViewed={preferences.viewedTimes}
              canRetry={available} busy={busy} saving={patch.isPending || remove.isPending} planTarget={planTarget} />
            {failures.map((message) => (
              <FailedTurn key={message.id} message={message} foldAt={foldAt} onJump={backFrom(message.question)}
                canRetry={available && !locked && (!message.replace || turns.some((turn) => turn.id === message.replace))}
                onRetry={() => void send({ question: message.question, replace: message.replace, files: message.files, from: { kind: 'failed', id: message.id } })}
                onEdit={() => {
                  discard(message);
                  editQuestion(message.question, turns.some((turn) => turn.id === message.replace) ? message.replace : undefined, message.files);
                }}
                onDiscard={() => { keepFocus(); discard(message); }} />
            ))}
            {active && <LiveTurn key={active.id} session={session} foldAt={foldAt} onJump={backFrom(active.question)} />}
            {!turns.length && !failures.length && !busy && (
              <EmptyConversation scope={thread.scope} answers={{ provider, model }} hasModel={providers.length > 0 || meta.isPending}
                onChoose={(text) => { session.compose((state) => replaceDraft(state, { text })); focusComposer(); }}
                onAdd={() => setCapture({})} onSetup={() => settings.open('models', 'ask')} />
            )}
          </div></div>
        </div>
        <QuoteSelection onQuote={actions.reply} />
        <MessageMenu turns={turns} shown={turns.length > 0 || failures.length > 0 || busy} actions={actions} />
        {scroll.away && (
          <Button type="button" size="sm" variant="outline" className="chat-latest" onClick={() => { keepFocus(); scroll.glideToEnd(); }}>
            <ArrowDown aria-hidden="true" />{t(unseenReply ? 'conversation.newReply' : 'conversation.latest')}
          </Button>
        )}
      </div>
      <div className="chat-dock">
        <p role="status" className="sr-only" data-chat-status="">{status}</p>
        <p role="status" className="sr-only">{arrived}</p>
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
            // The new chat gets the words with their files.
            void openChat(thread.scope, undefined, draft.text, async (next) => { chatSession(next, draft.text, draft.files); }).then(() => session.compose((state) => ({ ...state, draft: { text: '' } })),
              (error) => toast.error(errorMessage(error)));
          }}>{t('chat.new')}</Button>
        </div>}
        {scopeChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.scopeChanged')}</p>}
        {studioChanged && <p role="alert" className="px-2 py-1 text-sm">{t('studio.selectionChanged')}</p>}
        <ReadingBar />
        <DictationBar chat={thread.id} />
        <ChatComposer reviewedStudio={reviewedStudio} onStudioReview={setReviewedStudio} threadId={thread.id} thinking={thinking} onThinking={setThinking} ref={compose} id={id} draft={draft} followUp={Boolean(turns.length || busy)} busy={busy} locked={locked}
          reading={reading}
          canSend={Boolean(available && draft.text.trim() && fits && !reading && goes.ready && !(draft.files?.length && !takesFiles(thread.scope)) && !patch.isPending && !scopeChanged && !studioChanged && !full)}
          provider={provider} model={model}
          scope={thread.scope} onChange={setDraft} onFiles={(files) => void addFiles(files)} onAppend={appendToDraft} onStop={() => { keepFocus(); session.stop(); }}
          onSend={() => { if (!full && fits && goes.ready && !isReading(thread.id)) void send({ question: composeQuestion(draft.text, draft.quote), replace: draft.editing, files: draft.files, pictures: goes.goes?.pictures, from: { kind: 'draft' } }); }}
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
