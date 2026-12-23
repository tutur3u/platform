import { DateText } from './date-text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Reply } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { keepShown } from '../chat-api';
import { filesOf } from '../chat-files';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import { AnswerFoot } from './answer-foot';
import { AnswerGraph } from './answer-graph';
import { type Artifacts, ArtifactContext } from './artifact-frame';
import { PlanActions, type PlanTarget } from './plan-actions';
import { ChatChanges } from './chat-change-card';
import { ChatIdentity } from './chat-identity';
import { useTakingOver } from './chat-motion';
import { selectedIn } from './chat-quote';
import { ChatRepeat } from './chat-repeat';
import { LongMessage } from './conversation-long-message';
import { ChatOrigin } from './chat-origin';
import { DeliveryStatus } from './conversation-pending';
import { MessageQuote } from './conversation-quote';
import { RecordPreview } from './conversation-record';
import { excerpt, splitQuestion } from './conversation-text';
import { useViewed } from './conversation-viewed';
import { SentFiles } from './files/chat-file';
import { LearningCards } from './learning-cards';
import { Markdown } from './markdown';
import { ReadAloudButton } from './read-aloud-button';
import { ReplySteps } from './reply-progress';

/** Stable across renders, so typing in the composer leaves the thread alone. */
export interface TurnActions {
  /** Something in the thread grew or folded; stop following the end. */
  hold: () => void;
  /** Quotes a message above the next question. Absent where the box below cannot hold a quote. */
  reply?: (quote: string) => void;
  edit: (turn: ChatTurn) => void;
  retry: (turn: ChatTurn) => void;
  save: (turn: ChatTurn) => void;
  open: (source: AskSource) => void;
  /** To the answer of a turn, or with `mine` to its question. */
  jump: (turnId: string, mine?: boolean) => void;
  /** A new chat with everything up to this message. */
  startFrom?: (turn: ChatTurn) => void;
  draft: (text: string) => void;
  /** Keeps the question as a note instead of asking it. Only where both are possible. */
  saveQuestion?: (turn: ChatTurn) => void;
}

export const ChatAnswer = memo(function ChatAnswer({ turn, compact = false, planTarget, threadId, last, fresh, showTime, quoted, quotedMine, foldAt, trackViewed, disabled, canRetry, actions }: {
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

  const openCitation = useCallback((index: number) => {
    const source = turn.sources[index - 1];
    if (source) actions.open(source);
  }, [actions, turn.sources]);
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
  const names = useMemo(() => turn.sources.map((source) => source.title), [turn.sources]);

  /** The words selected in that message, or its start. */
  const reply = (box: Element | null, message: string) => {
    const quote = excerpt(selectedIn(box)) || excerpt(message);
    if (quote) actions.reply?.(quote);
  };

  return (
    <article ref={whole} className="chat-turn" data-chat-turn={turn.id} data-last={last || undefined} data-fresh={fresh || undefined}>
      {showTime && <p className="chat-time"><DateText value={turn.createdAt} clock="minutes" /></p>}
      <div className="chat-mine">
        <div className="chat-mine-stack">
          {question.quote && <MessageQuote text={question.quote} onJump={quoted ? () => actions.jump(quoted, quotedMine) : undefined} />}
          {files.length > 0 && <SentFiles files={files} />}
          <div className="chat-bubble chat-bubble-mine" ref={own}>
            <LongMessage limit={foldAt} onToggle={actions.hold}><Markdown text={question.text} /></LongMessage>
          </div>
          {!compact && <ChatRepeat threadId={threadId} text={question.text} />}
        </div>
        {(actions.reply || !compact) && <div className="chat-edit">
          {actions.reply && <Button variant="ghost" size="icon" className="size-8" aria-label={t('conversation.replyOwn')} title={t('conversation.replyHint')}
            onMouseDown={(event) => event.preventDefault()} onClick={() => reply(own.current, question.text)}>
            <Reply aria-hidden="true" />
          </Button>}
          {!compact && <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => actions.edit(turn)} disabled={disabled}>
            <Pencil aria-hidden="true" />
          </Button>}
        </div>}
        <ReadAloudButton id={`${turn.id}:question`} text={question.text} compact={compact} mine />
      </div>
      {last && <DeliveryStatus phase="read" />}
      <div className="chat-theirs">
        <ChatIdentity provider={turn.provider} model={turn.model} />
        {turn.activity && <div className="chat-doing"><ReplySteps activity={turn.activity} who={turn} fresh={fresh} /></div>}
        <div className="chat-bubble chat-bubble-theirs" ref={answer}>
          <LongMessage limit={foldAt} initiallyOpen={fresh} end={end} onToggle={actions.hold}>
            <ArtifactContext value={artifacts}><Markdown text={turn.answer} onCitation={openCitation} citation={citation} names={names} /></ArtifactContext>
          </LongMessage>
        </div>
        {/* What an answer changed or offers stands above its row, so the row is always the end. */}
        <div className="chat-extra">
          <ChatChanges turn={turn} threadId={threadId} fresh={fresh} />
          <PlanActions key={turn.createdAt} target={planTarget} threadId={threadId} turn={turn} onReply={actions.draft} open={planning} setOpen={setPlanning} />
          <LearningCards turn={turn} threadId={threadId} onReply={actions.draft} fresh={looks} />
        </div>
        <div className="chat-foot">
          <ArtifactContext value={artifacts}><AnswerGraph turn={turn} threadId={threadId} onOpen={actions.open} /></ArtifactContext>
          <AnswerFoot turn={turn} threadId={threadId} compact={compact} fresh={looks} disabled={disabled} canRetry={canRetry} viewedAt={viewedAt} citation={citation}
            actions={actions} onReply={() => reply(answer.current, turn.answer)} onPlan={() => { actions.hold(); setPlanning(true); }} />
        </div>
      </div>
      {turn.origin && <ChatOrigin value={turn.origin} />}
    </article>
  );
});
