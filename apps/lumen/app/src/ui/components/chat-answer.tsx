import { DateText } from './date-text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Reply } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { type AskCard, cardOf } from '../../chat-asks/types';
import type { ChatTurn } from '../../chat/types';
import { keepShown } from '../chat-api';
import { filesOf } from '../chat-files';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import { AnswerBubbles } from './answer-bubbles';
import { AnswerFoot } from './answer-foot';
import { AnswerGraph } from './answer-graph';
import { type Artifacts, ArtifactContext } from './artifact-frame';
import { PlanActions, type PlanTarget } from './plan-actions';
import { type AnswerAsk, AskAnswers, ChatAsk } from './chat-ask-card';
import { WebOfferCard } from './web-switch';
import { ChatChanges } from './chat-change-card';
import { ChatIdentity } from './chat-identity';
import { useTakingOver } from './chat-motion';
import { ChatOpening } from './chat-opening';
import { selectedIn } from './chat-quote';
import { ChatRepeat } from './chat-repeat';
import { LongMessage } from './conversation-long-message';
import { ChatOrigin } from './chat-origin';
import { AnswerApart, LinkedElsewhere } from './chat-elsewhere';
import { DeliveryStatus } from './conversation-pending';
import { MessageQuote } from './conversation-quote';
import { RecordPreview } from './conversation-record';
import { excerpt, splitQuestion } from './conversation-text';
import { useViewed } from './conversation-viewed';
import { SentFiles } from './files/chat-file';
import { MessageRecordings } from './kept-recordings';
import { LearningCards } from './learning-cards';
import { Markdown } from './markdown';
import { ReadAloudButton } from './read-aloud-button';
import { ReplySteps } from './reply-progress';
import { SourceCards } from './chat-sources';
import type { CitedSource } from './source-card';
import { saidWith } from '../lib/cited-spot';
import { QuestionText, SentTags, TagsLeft } from './sent-tags';
import { WebPages } from './web-pages';

/** Stable across renders, so typing in the composer leaves the thread alone. */
export interface TurnActions {
  /** Something in the thread grew or folded; stop following the end. */
  hold: () => void;
  /** Quotes a message above the next question. Absent where the box below cannot hold a quote. */
  reply?: (quote: string) => void;
  edit: (turn: ChatTurn) => void;
  retry: (turn: ChatTurn) => void;
  save: (turn: ChatTurn) => void;
  open: (source: CitedSource) => void;
  /** To the answer of a turn, and there to the bubble with the quoted words, or with `mine` to its question. */
  jump: (turnId: string, mine?: boolean, quote?: string) => void;
  /** A new chat with everything up to this message. With `quote` the next question there is a reply to these words. */
  startFrom?: (turn: ChatTurn, quote?: string) => void;
  /** Uses linked records from other datasets from now on. Only there while the chat leaves them out. */
  includeLinked?: () => void;
  draft: (text: string) => void;
  /** Sends what was chosen on a card, as the next message or in the place of the one that answered it before. */
  answer?: AnswerAsk;
  /** Keeps the question as a note instead of asking it. Only where both are possible. */
  /** Not for an answer to a card, which says most of it in the model's words. */
  saveQuestion?: (turn: ChatTurn) => void;
}

export const ChatAnswer = memo(function ChatAnswer({ turn, compact = false, planTarget, threadId, last, fresh, showTime, quoted, quotedMine, asked, next, later = 0, going = false, foldAt, trackViewed, disabled, canRetry, actions }: {
  turn: ChatTurn;
  /** In the small and large chat. An earlier question is not rewritten there, and nothing is looked for in it unasked. */
  compact?: boolean;
  planTarget?: PlanTarget;
  threadId: string;
  last: boolean;
  /** The reply finished in this visit, rather than loading with the thread. */
  fresh: boolean;
  showTime: boolean;
  /** The turn this question quotes, and whether it quotes the question there. */
  quoted?: string;
  quotedMine?: boolean;
  /** The card this message answers. */
  asked?: AskCard;
  /** The message after a card in this one. */
  next?: ChatTurn;
  /** How many messages follow after that one. */
  later?: number;
  /** The next message is on its way. */
  going?: boolean;
  foldAt?: number;
  trackViewed: boolean;
  disabled: boolean;
  canRetry: boolean;
  actions: TurnActions;
}) {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const answer = useRef<HTMLDivElement>(null);
  const own = useRef<HTMLDivElement>(null);
  const whole = useTakingOver(fresh);
  const end = useRef<HTMLSpanElement>(null);
  const [planning, setPlanning] = useState(false);
  const looks = fresh && !compact;
  const viewedAt = useViewed(turn.id, end, trackViewed);
  const question = splitQuestion(turn.question);
  const files = useMemo(() => filesOf(turn), [turn]);
  const card = useMemo(() => cardOf(turn.activity?.ask), [turn]);
  const answers = turn.activity?.answers;
  // Whoever wrote something else instead of answering sees the questions as the text they are.
  const asks = actions.answer && card && (!next || next.activity?.answers) ? card : undefined;

  const sources = useMemo<CitedSource[]>(() => turn.sources.map((source, index) => ({ ...source, said: saidWith(turn.answer, index + 1) })), [turn.answer, turn.sources]);
  // Every card reads its record, so only the answer that was the latest has them. It keeps them when the next one comes.
  const [shown] = useState(last);
  const cards = shown ? Math.min(compact ? 2 : 3, sources.length) : 0;
  const openCitation = useCallback((index: number) => {
    const source = sources[index - 1];
    if (source) actions.open(source);
  }, [actions, sources]);
  const citation = useCallback((index: number) => {
    const source = turn.sources[index - 1];
    if (!source) return undefined;
    const collection = collections?.find((entry) => entry.id === source.collectionId);
    const name = source.title || t('records.untitled');
    return {
      collection,
      record: source,
      preview: <RecordPreview source={source} />,
      label: collection
        ? t('chat.citationIn', { n: index, name, collection: collectionName(collection) })
        : t('chat.citation', { n: index, name }),
    };
  }, [collectionName, collections, t, turn.sources]);

  const client = useQueryClient();
  const artifacts = useMemo<Artifacts>(() => ({ shown: turn.shown, hold: actions.hold, keep: (item, open) => keepShown(client, threadId, turn.id, item, open) }),
    [actions, client, threadId, turn.id, turn.shown]);
  const pages = turn.activity?.web?.pages;
  const web = useMemo(() => pages && { pages }, [pages]);
  const names = useMemo(() => turn.sources.map((source) => source.title), [turn.sources]);

  /** The words selected in that message, or its start. */
  const reply = (box: Element | null, message: string) => {
    const quote = excerpt(selectedIn(box)) || excerpt(message);
    if (quote) actions.reply?.(quote);
  };

  // The questions stand on the card, so the bubble leaves out their text.
  const said = asks ? turn.answer.slice(0, asks.tail ? -asks.tail : undefined).trim() || t('chatAsk.lead') : turn.answer;
  const words = (text: string, last: boolean) => (
    <LongMessage limit={foldAt} initiallyOpen={fresh} end={last ? end : undefined} onToggle={actions.hold}>
      <Markdown text={text} onCitation={openCitation} citation={citation} names={names} web={web} />
    </LongMessage>
  );
  return (
    <article ref={whole} className="chat-turn" data-chat-turn={turn.id} data-last={last || undefined} data-fresh={fresh || undefined}>
      {showTime && <p className="chat-time"><DateText value={turn.createdAt} clock="minutes" /></p>}
      <div className="chat-mine">
        <div className="chat-mine-stack">
          {question.quote && !(asked && answers) && <MessageQuote text={question.quote} onJump={quoted ? () => actions.jump(quoted, quotedMine, question.quote) : undefined} />}
          {files.length > 0 && <SentFiles files={files} />}
          <SentTags question={turn.question} tags={turn.tags} />
          <div className="chat-bubble chat-bubble-mine" ref={own}>
            <LongMessage limit={foldAt} onToggle={actions.hold}>{asked && answers ? <AskAnswers card={asked} answers={answers} /> : <QuestionText question={turn.question} text={question.text} tags={turn.tags} />}</LongMessage>
          </div>
          <TagsLeft tags={turn.tags} />
          <MessageRecordings turn={turn.id} />
          {!compact && <ChatRepeat threadId={threadId} text={question.text} />}
        </div>
        {(actions.reply || !compact) && <div className="chat-edit">
          {actions.reply && <Button variant="ghost" size="icon" className="size-8" aria-label={t('conversation.replyOwn')} title={t('conversation.replyHint')}
            onMouseDown={(event) => event.preventDefault()} onClick={() => reply(own.current, question.text)}>
            <Reply aria-hidden="true" />
          </Button>}
          {/* An answer to a card is changed on the card. As text its words would be the person's. */}
          {!compact && !answers && <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => actions.edit(turn)} disabled={disabled}>
            <Pencil aria-hidden="true" />
          </Button>}
        </div>}
        <ReadAloudButton id={`${turn.id}:question`} text={question.text} compact={compact} mine />
      </div>
      {last && <DeliveryStatus phase="read" />}
      <div className="chat-theirs">
        <ChatIdentity provider={turn.provider} model={turn.model} />
        <ChatOpening text={turn.activity?.opening} />
        {turn.activity && <div className="chat-doing"><ReplySteps activity={turn.activity} who={turn} fresh={fresh} /></div>}
        <ArtifactContext value={artifacts}>
          {/* Answers from before there were several bubbles keep their look. */}
          {turn.activity?.bubbles ? <AnswerBubbles text={said} all={answer}>{words}</AnswerBubbles>
            : <div className="chat-bubble chat-bubble-theirs" ref={answer}>{words(said, true)}</div>}
        </ArtifactContext>
        {/* What an answer changed or offers stands above its row, so the row is always the end. */}
        <div className="chat-extra">
          {cards > 0 && <SourceCards sources={sources.slice(0, cards)} citation={citation} onOpen={actions.open} />}
          {turn.activity?.web && <WebPages key={`web ${turn.createdAt}`} web={turn.activity.web} threadId={threadId} onAgain={last && canRetry && !disabled ? () => actions.retry(turn) : undefined} />}
          {asks && <ChatAsk turn={turn} card={asks} next={next && { turn: next, later }} going={going} threadId={threadId} disabled={disabled} fixed={compact} onAnswer={actions.answer!} />}
          {last && turn.activity?.webOffer && !going && <WebOfferCard key={`offer ${turn.createdAt}`} threadId={threadId} target={planTarget} disabled={disabled || !canRetry} onAgain={() => actions.retry(turn)} />}
          <ChatChanges turn={turn} threadId={threadId} fresh={fresh} />
          <PlanActions key={turn.createdAt} target={planTarget} threadId={threadId} turn={turn} onReply={actions.draft} open={planning} setOpen={setPlanning} />
          <LearningCards turn={turn} threadId={threadId} onReply={actions.draft} fresh={looks} />
        </div>
        <div className="chat-foot">
          <ArtifactContext value={artifacts}><AnswerGraph turn={turn} threadId={threadId} onOpen={actions.open} /></ArtifactContext>
          {/* One button for both lines. */}
          {turn.activity?.apart && <AnswerApart disabled={disabled} onInclude={last && !turn.activity.elsewhere ? actions.includeLinked : undefined} />}
          {turn.activity?.elsewhere && <LinkedElsewhere counts={turn.activity.elsewhere} disabled={disabled} onInclude={last ? actions.includeLinked : undefined} />}
          <AnswerFoot turn={turn} sources={sources} cards={cards} threadId={threadId} compact={compact} fresh={looks} disabled={disabled} canRetry={canRetry} viewedAt={viewedAt} citation={citation}
            actions={actions} onReply={() => reply(answer.current, turn.answer)} onPlan={() => { actions.hold(); setPlanning(true); }} />
        </div>
      </div>
      {turn.origin && <ChatOrigin value={turn.origin} />}
    </article>
  );
});
