import { SkillMenu } from './skill-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { TitleActions } from '../../app/title-actions';
import { ApiError } from '../../api';
import { QuoteSelection } from '../../components/chat-quote';
import { MiraStage } from './stage';
import { startsSession } from '../../components/conversation-text';
import { DateText } from '../../components/date-text';
import { Markdown } from '../../components/markdown';
import { Button } from '@tuturuuu/ui/button';
import { ArrowDown, CircleAlert, WifiOff } from '@tuturuuu/icons/lucide';
import { AppLogo } from '../apps/app-logo';
import { useI18n } from '../../i18n';
import { useExpandedActivity } from './activity-line';
import {
  beginChat,
  chatKeys,
  chatQuery,
  chatsQuery,
  modelsHereQuery,
  modelsQuery,
  preferredQuery,
  type SentFiles,
  warm,
} from './calls';
import { canGetModel, firstChoice, isSame, shortName } from './choose';
import { Composer, MOST } from './composer';
import { IconButton } from './copy-button';
import { DictationBar, SpeechDownload, useDictation } from './dictation';
import { drafts } from './drafts';
import { EditQuestion } from './edit-question';
import { Message, Unfinished } from './messages';
import { FileRow, FILES_NOTE } from './files';
import { ModelMenu, recentModels } from './model-menu';
import { ReadFailure } from './read-failure';
import { quoteDraft, replyDraft } from './reply';
import { SearchLine, ValLine } from './search-line';
import { turnsShown } from './turns-shown';
import { messageLimit } from '../../../../../src/shared/val/conversation';
import type { Chosen, Source, Turn } from './types';
import { LearnedUnder } from '../remembered/learned';
import { arrived, awaitingReview, remember, rememberUnknown, useAnswer } from './use-answer';
import { useFiles } from './use-files';
import { VAL, valModels, valModelsQuery } from './val-models';
import { useWhy } from './why';
import './chat.css';
import './box.css';

const onLine = {
  subscribe(run: () => void) {
    addEventListener('online', run);
    addEventListener('offline', run);
    return () => {
      removeEventListener('online', run);
      removeEventListener('offline', run);
    };
  },
  now: () => navigator.onLine,
};
/** One thing at a time stands above the field. */
interface Note {
  text: string;
  /** Something went wrong just now, so it is read out at once. */
  isAlert?: boolean;
  icon?: typeof CircleAlert;
  button?: { text: string; press: () => void };
}

export function Talk({
  chat,
  wakes = 0,
  picked,
  onPick,
  onOpen,
  onSource,
  actions,
}: {
  /** Missing for a new one, which begins with its first question. */
  chat?: string;
  /** Another number: the field gets the keyboard again. */
  wakes?: number;
  picked: Chosen | null;
  onPick: (model: Chosen) => void;
  onOpen: (chat: string) => void;
  /** Opens a record. Without it a source is only named. */
  onSource?: (source: Source) => void;
  actions?: ReactNode;
}) {
  const { t, language } = useI18n();
  const why = useWhy();
  const client = useQueryClient();
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** Made for the first question. When that question was refused, the next one uses it. */
  const made = useRef<{ chat: string; seen: string }>(undefined);
  const draft = () => drafts.of(chat);
  const { text, isUnsaved, isAside } = useSyncExternalStore(
    drafts.subscribe,
    draft,
    draft
  );
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [isChoosing, setChoosing] = useState(false);
  const [isSkill, setSkill] = useState(false);
  const [isAway, setAway] = useState(false);
  /** The question that is being changed. It stays until Lumen has taken it. */
  const [edited, setEdited] = useState<{ id: string; text: string }>();
  const isOnLine = useSyncExternalStore(
    onLine.subscribe,
    onLine.now,
    () => true
  );
  const open = useQuery({ ...chatQuery(chat ?? ''), enabled: Boolean(chat) });
  const models = useQuery(modelsQuery);
  const here = useQuery(modelsHereQuery);
  const chats = useQuery({ ...chatsQuery(''), enabled: isChoosing });
  const preferred = useQuery(preferredQuery);
  const val = useQuery(valModelsQuery);
  const expanded = useExpandedActivity();
  const answer = useAnswer(chat);
  const { pending } = answer;
  const samples =
    models.error instanceof ApiError &&
    models.error.code === 'not_with_samples';
  // The menu brings all of them. Until then only those of this Mac are known.
  const list = [
    ...(models.data?.models ?? here.data ?? []),
    ...valModels(val.data),
  ];
  const hasModel = list.length > 0;
  // Only a list that was read again says that a model is there. The one from
  // before still names a model that has just gone.
  useEffect(() => {
    if (models.dataUpdatedAt && hasModel)
      setNotice((now) => (now === t('chat.app.needsModel') ? '' : now));
  }, [models.dataUpdatedAt, hasModel, t]);
  const called = (used: { provider: string; model: string }) => {
    const known = list.find((item) => isSame(item, used));
    return known ? shortName(known) : used.model;
  };
  const { provider: lastProvider, model: lastModel } = open.data?.thread ?? {};
  const before =
    picked ??
    (lastProvider && lastModel
      ? { provider: lastProvider, model: lastModel }
      : preferred.data ?? undefined);
  const model = before
    ? list.find((item) => isSame(item, before) && (!picked || item.place === picked.place))
    : firstChoice(
        { more: [], search: { place: 'unknown' }, usual: null, models: list },
        null,
        undefined
      );
  /** What was used before and isn't there now, or runs somewhere else now. It is never replaced quietly. */
  const gone = !model && models.data && before ? called(before) : undefined;
  const isCut = model?.place === 'cloud' && !isOnLine;
  const added = useFiles(model ?? before, ({ key, name }) => setNotice(t(key, { name })));
  const dictation = useDictation(chat, samples || sending);
  const turns = turnsShown(open.data?.turns ?? [], pending);
  const isMixed = turns.some((turn) => !isSame(turn, turns[0]!));
  const hasLearned = (turn: Turn, index: number) =>
    !samples &&
    turn.provider !== VAL &&
    (index === turns.length - 1 || Boolean(turn.hasLearningReceipt));
  const hasVal = turns.some(({ provider }) => provider === VAL);

  // Only what runs on this Mac is loaded early, and only for the chat that is open.
  const early = model?.place === 'device' ? model : undefined;
  useEffect(() => {
    if (early && !samples) void warm(early);
  }, [early?.provider, early?.model, samples]);

  useLayoutEffect(() => drafts.show(chat), [chat]);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, [wakes]);
  useLayoutEffect(() => {
    if (atEnd.current) end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length, pending]);

  // Late Markdown layout changes follow the newest line only while the reader is there.
  useLayoutEffect(() => {
    const column = end.current?.parentElement;
    if (!column || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current && box.current)
        box.current.scrollTop = box.current.scrollHeight;
    });
    observer.observe(column);
    return () => observer.disconnect();
  }, []);
  const putQuote = useCallback(
    (words: string, add: typeof quoteDraft) => {
      const draft = drafts.of(chat).text;
      const next = add(words, draft);
      if (next === undefined) {
        setNotice(t('chat.app.noQuoteRoom'));
        return;
      }
      if (next !== draft) drafts.write(chat, next);
      field.current?.focus({ preventScroll: true });
    },
    [chat, t]
  );
  const reply = useCallback(
    (answer: string) => putQuote(answer, replyDraft),
    [putQuote]
  );
  const quote = useCallback(
    (words: string) => putQuote(words, quoteDraft),
    [putQuote]
  );

  async function send(question: string, replace?: string) {
    if (sending || awaitingReview(pending)) return;
    if (isCut) return;
    if (!replace && added.files.length && !added.isReady) return;
    setNotice('');
    setSending(true);
    atEnd.current = true;
    const person = drafts.person();
    const at = Date.now();
    const chosen = picked ?? (before && !isVal ? null : (model ?? null));
    try {
      const files: SentFiles | undefined = replace
        ? undefined
        : await added.take();
      if (person !== drafts.person()) return;
      const input = {
        question,
        locale: language,
        ...(files && { files }),
        // Nobody chose the first one of this Mac, but the box names it, so no other one may answer.
        picked: chosen && {
          provider: chosen.provider,
          model: chosen.model,
          place: chosen.place,
        },
      };
      if (chat && !open.data) {
        void open.refetch();
        setNotice(t('chat.app.stale'));
        return;
      }
      if (!replace) drafts.hold(chat, question, person);
      let id: string;
      let code: string | undefined;
      const existing = chat && open.data ? { chat, seen: open.data.seen } : made.current;
      if (existing) {
        id = existing.chat;
        code = await answer.send({ ...input, ...existing, replace, resolve: true });
      } else {
        try {
          const result = await beginChat(input);
          if (person !== drafts.person()) return;
          id = result.chat;
          made.current = { chat: id, seen: result.seen };
          code = result.code;
          if (result.run)
            remember(
              id,
              question,
              undefined,
              files?.list.map(({ name }) => name),
              at
            );
          void client.invalidateQueries({ queryKey: chatKeys.lists });
          void client.invalidateQueries({ queryKey: chatKeys.running });
        } catch (error) {
          if (person === drafts.person()) drafts.putBack(chat, question, person);
          void client.invalidateQueries({ queryKey: chatKeys.lists });
          throw error;
        }
      }
      if (person !== drafts.person()) return;
      if (code === undefined || code === 'unknown') {
        if (code === undefined) {
          setEdited(undefined);
          // A model has it, so a list without any is an old one.
          if (client.getQueryData(modelsQuery.queryKey)?.models.length === 0)
            void client.resetQueries({ queryKey: modelsQuery.queryKey, exact: true });
        }
        if (!replace) added.clear();
        // Nobody knows yet whether it was taken, so its words stay with its chat.
        if (code === 'unknown' && !replace && !chat) {
          rememberUnknown(id, question);
          drafts.hold(id, question, person);
        }
        if (!replace && (code === undefined || !chat))
          drafts.release(chat, person);
        if (!chat) onOpen(id);
        return;
      }
      // Nothing was asked, so the words go back into the field.
      if (!replace) drafts.putBack(chat, question, person);
      if (code === 'stale') {
        made.current = undefined;
        setNotice(t('chat.app.stale'));
        await client.invalidateQueries({ queryKey: chatKeys.chat(id) });
      } else if (code === 'no_model') setNotice(t('chat.app.needsModel'));
      else if (code !== 'cancelled')
        setNotice(t('chat.app.notSent', { why: why(new ApiError(code)) }));
      if (code === 'files_changed' || code === 'file_unread') added.look();
      if (code === 'place_changed') {
        setNotice(t('chat.app.noneChosen'));
        void preferred.refetch();
      }
    } catch (error) {
      setNotice(why(error));
    } finally {
      setSending(false);
    }
  }
  /** The chat itself says whether the question arrived. If not, its words go back into the field. */
  async function lookAgain() {
    const question = pending?.replace ? undefined : pending?.question;
    if (!chat) return answer.forget();
    const person = drafts.person();
    try {
      const now = await client.fetchQuery({ ...chatQuery(chat), staleTime: 0 });
      if (person !== drafts.person()) return;
      const isThere = arrived(pending, turns, now.turns);
      if (question && !isThere) drafts.putBack(chat, question, person);
      else drafts.release(chat, person);
      answer.forget();
    } catch (error) {
      setNotice(why(error));
    }
  }
  const again = (turn: Turn) => void send(turn.question, turn.id);
  // The same one each time, so a long chat isn't drawn again with every letter.
  const edit = useCallback(
    ({ id, question }: Turn) => setEdited({ id, text: question }),
    []
  );
  const busy = Boolean(pending && pending.failed === undefined);
  const canAsk = !pending && !samples;
  const canSkill = !busy && !sending && !edited;
  const editedAt = edited ? turns.findIndex(({ id }) => id === edited.id) : -1;
  const isVal = (model ?? before)?.provider === VAL;
  const most = isVal ? messageLimit : MOST;
  const over = text.trim().length - most;
  const local = list.find(({ place }) => place === 'device');
  const choose = {
    text: t(gone ? 'chat.app.chooseOther' : 'chat.app.choose'),
    press: () => {
      setChoosing(true);
      void models.refetch();
    },
  };
  const needsModel = {
    text: t('chat.app.needsModel'),
    button: { text: t('chat.app.showHow'), press: choose.press },
  };
  const note = ((): Note | undefined => {
    if (notice === needsModel.text)
      return isChoosing ? undefined : { ...needsModel, isAlert: true };
    if (notice === t('chat.app.noneChosen'))
      return { text: notice, isAlert: true, button: choose };
    if (notice) return { text: notice, isAlert: true };
    if (isUnsaved && text) return { text: t('chat.app.unsaved') };
    if (models.data && !list.length)
      return isChoosing
        ? undefined
        : canGetModel(models.data)
          ? needsModel
          : { text: t('chat.app.noModels') };
    if (gone)
      return { text: t('chat.app.gone', { model: gone }), button: choose };
    if (models.data && !model && text.trim())
      return { text: t('chat.app.noneChosen'), button: choose };
    if (isCut)
      return {
        text: t('chat.app.noInternet'),
        icon: WifiOff,
        button: local && {
          text: t('chat.app.useHere', { model: shortName(local) }),
          press: () => onPick(local),
        },
      };
    if (over > 0)
      return {
        text: t('chat.app.tooLong', { n: over.toLocaleString(language) }),
      };
    return !isUnsaved && isAside ? { text: t('chat.app.aside') } : undefined;
  })();
  const NoteIcon = note?.icon ?? CircleAlert;
  const isEmpty = !chat && !pending;

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      aria-label={open.data?.thread.title || t('chat.app.untitled')}
    >
      <TitleActions>
        <div className="chat-top">
          {actions}
        </div>
      </TitleActions>
      {/* A new chat has its field a little above the middle. It is the same field, so nothing that is typed is lost when it moves. */}
      <div
        className={`relative min-h-0 ${isEmpty ? 'flex-[0_1_34%]' : 'flex-1'}`}
      >
        <div
          ref={box}
          data-chat-scroll=""
          className="h-full overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
          onScroll={() => {
            const { scrollHeight, scrollTop, clientHeight } = box.current!;
            atEnd.current = scrollHeight - scrollTop - clientHeight < 80;
            setAway(!atEnd.current);
          }}
        >
          <div className="chat-column chat-log flex min-h-full flex-col pt-6 pb-2">
            {isEmpty && (
              <div className="mt-auto grid justify-items-center pb-4">
                <AppLogo app="lumen" className="size-12" />
                <h1 className="mt-3 text-center font-semibold text-xl">
                  {t('chat.app.start')}
                </h1>
              </div>
            )}
            {chat && open.error && (
              <ReadFailure
                error={open.error}
                isBusy={open.isFetching}
                again={() => void open.refetch()}
              />
            )}
            {turns.map((turn, index) => {
              const by =
                turn.provider === VAL
                  ? `${called(turn)} · RMIT Val`
                  : isMixed || (models.data && !(model && isSame(turn, model)))
                    ? called(turn)
                    : undefined;
              if (edited && index === editedAt && !pending)
                return (
                  <div key={turn.id} className="chat-turn">
                    <EditQuestion
                      text={edited.text}
                      before={turn.question}
                      most={most}
                      onText={(value) =>
                        setEdited({ id: turn.id, text: value })
                      }
                      onCancel={() => setEdited(undefined)}
                      onSend={() => void send(edited.text.trim(), turn.id)}
                    />
                    <div className="chat-answer chat-later" inert>
                      <Markdown text={turn.answer} pressable={NONE} />
                    </div>
                  </div>
                );
              const isLater = editedAt >= 0 && index > editedAt && !pending;
              return (
                <div
                  key={turn.id}
                  data-chat-turn={turn.id}
                  className={isLater ? 'chat-turn chat-later' : 'chat-turn'}
                  inert={isLater}
                >
                  {startsSession(
                    turn.createdAt,
                    turns[index - 1]?.createdAt
                  ) && (
                    <p className="mb-4 text-center text-muted-foreground text-xs tabular-nums">
                      <DateText value={turn.createdAt} clock="minutes" />
                    </p>
                  )}
                  <Message
                    onReply={canAsk && !sending && !edited ? reply : undefined}
                    turn={turn}
                    isLast={index === turns.length - 1 && !pending}
                    hasLearned={hasLearned(turn, index)}
                    expanded={expanded}
                    by={by}
                    onSource={onSource}
                    onEdit={canAsk ? edit : undefined}
                    onAgain={
                      index === turns.length - 1 && canAsk ? again : undefined
                    }
                  />
                  {hasLearned(turn, index) && (
                    <div className="chat-learned">
                      <LearnedUnder turn={turn.id} />
                    </div>
                  )}
                  {!samples &&
                    turn.priorReceipts?.map(({ id }) => (
                      <div key={id} className="chat-learned">
                        <LearnedUnder turn={id} isEarlier />
                      </div>
                    ))}
                </div>
              );
            })}
            {pending && (
              <div className="chat-turn">
                <Unfinished
                  pending={pending}
                  expanded={expanded}
                  model={model && shortName(model)}
                  isHere={model?.place === 'device'}
                  onAgain={
                    pending.failed !== 'unknown' && pending.question && model
                      ? () => void send(pending.question!, pending.replace)
                      : undefined
                  }
                  onLook={() => void lookAgain()}
                />
              </div>
            )}
            <div ref={end} />
          </div>
        </div>
        {canAsk && !sending && !edited && turns.length > 0 && (
          <QuoteSelection onQuote={quote} />
        )}
        {isAway && (
          <IconButton
            name={t('chat.app.toEnd')}
            className="chat-to-end"
            onClick={() => {
              atEnd.current = true;
              setAway(false);
              end.current?.scrollIntoView({ block: 'end' });
            }}
          >
            <ArrowDown aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <MiraStage pending={pending} />
      <div className="chat-column flex-none pt-4 pb-5">
        {samples ? (
          <p role="status" className="chat-note">
            {t('chat.app.samples')}
          </p>
        ) : (
          <>
            {note && (
              <div
                id="chat-note"
                role={note.isAlert ? 'alert' : 'status'}
                className="chat-note"
              >
                <NoteIcon aria-hidden="true" />
                <span className="min-w-0 flex-1">{note.text}</span>
                {note.button && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={note.button.press}
                  >
                    {note.button.text}
                  </Button>
                )}
              </div>
            )}
            <SkillMenu
              key={language}
              chat={chat}
              text={text}
              focus={() => field.current?.focus()}
              open={isSkill && canSkill}
              onOpen={setSkill}
            />
            <Composer
              text={text}
              onText={(value) => drafts.write(chat, value)}
              field={field}
              most={most}
              isOff={isCut || busy || sending || Boolean(dictation.now) || awaitingReview(pending) || !added.isReady}
              describedBy={
                [note && 'chat-note', added.files.length && FILES_NOTE]
                  .filter(Boolean)
                  .join(' ') || undefined
              }
              onStop={busy && pending?.run ? answer.stop : undefined}
              onSend={() => {
                if (!busy && !dictation.now && !awaitingReview(pending)) void send(text.trim());
              }}
              files={
                <>
                  <FileRow
                    {...added}
                    isSending={sending}
                    onRemove={added.remove}
                  />
                  {dictation.now ? (
                    <DictationBar
                      now={dictation.now}
                      onDone={() => field.current?.focus({ preventScroll: true })}
                    />
                  ) : (
                    <SpeechDownload model={dictation.model} />
                  )}
                </>
              }
              onFiles={(files) => {
                setNotice('');
                added.add(files);
              }}
              onDictate={dictation.press}
              onSkill={canSkill ? () => setSkill(true) : undefined}
              picker={
                <ModelMenu
                  models={list}
                  recent={recentModels(chats.data ?? [], list)}
                  more={models.data?.more}
                  isLoading={models.isFetching}
                  model={model}
                  gone={before?.model}
                  open={isChoosing}
                  onOpen={(open) => {
                    setChoosing(open);
                    if (open) void models.refetch();
                  }}
                  onChoose={(next) => {
                    setNotice('');
                    onPick(next);
                  }}
                />
              }
            />
            {isVal ? <ValLine /> : <SearchLine search={models.data?.search} />}
            {hasVal && !isVal && model && (
              <ValLine other={shortName(model)} />
            )}
            {isEmpty && (
              <p className="mt-3 text-center text-muted-foreground text-xs">
                {t('chat.app.shared')}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const NONE: readonly string[] = [];
