import { DateText, useDates } from './date-text';
import { useQuery } from '@tanstack/react-query';
import { Archive, Copy, NotebookText, Pencil, Reply, RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { memo, useCallback, useRef } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { collectionsQuery } from '../queries';
import { AnswerStats } from './answer-stats';
import { PlanActions, type PlanTarget } from './plan-actions';
import { ChatIdentity } from './chat-identity';
import { ChatRepeat } from './chat-repeat';
import { ChatUsage } from './chat-usage';
import { ChatSources } from './chat-sources';
import { LongMessage } from './conversation-long-message';
import { DeliveryStatus } from './conversation-pending';
import { MessageQuote } from './conversation-quote';
import { RecordPreview } from './conversation-record';
import { excerpt, splitQuestion } from './conversation-text';
import { useViewed } from './conversation-viewed';
import { LearningCards } from './learning-cards';
import { Markdown } from './markdown';
import { ReplySteps, ReplyThinking } from './reply-progress';

/** Stable across renders, so typing in the composer leaves the thread alone. */
export interface TurnActions {
  /** Something in the thread grew or folded; stop following the end. */
  hold: () => void;
  reply: (quote: string) => void;
  edit: (turn: ChatTurn) => void;
  retry: (turn: ChatTurn) => void;
  save: (turn: ChatTurn) => void;
  open: (source: AskSource) => void;
  jump: (turnId: string) => void;
  draft: (text: string) => void;
  /** Keeps the question as a note instead of asking it. Only where both are possible. */
  saveQuestion?: (turn: ChatTurn) => void;
}

export const ChatAnswer = memo(function ChatAnswer({ turn, compact = false, planTarget, threadId, last, fresh, showTime, quoted, foldAt, trackViewed, disabled, canRetry, actions }: {
  turn: ChatTurn;
  /** In the small window: reading, sources and the few actions that fit. */
  compact?: boolean;
  planTarget?: PlanTarget;
  threadId: string;
  last: boolean;
  /** The reply finished in this visit, rather than loading with the thread. */
  fresh: boolean;
  showTime: boolean;
  /** The turn this question quotes. */
  quoted?: string;
  foldAt?: number;
  trackViewed: boolean;
  disabled: boolean;
  canRetry: boolean;
  actions: TurnActions;
}) {
  const { t, collectionName } = useI18n();
  const dates = useDates();
  const collections = useQuery(collectionsQuery).data;
  const answer = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const viewedAt = useViewed(turn.id, end, trackViewed);
  const question = splitQuestion(turn.question);
  // The window has room for the words of its few tools; the page has more tools than room.
  const tool = compact ? { size: 'sm', className: 'h-8 px-2 font-normal text-xs' } as const : { size: 'icon', className: 'size-8' } as const;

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
      preview: <RecordPreview source={source} />,
      label: collection
        ? t('chat.citationIn', { n: index, name, collection: collectionName(collection) })
        : t('chat.citation', { n: index, name }),
    };
  }, [collectionName, collections, t, turn.sources]);

  const reply = () => {
    const selection = window.getSelection();
    const within = selection && !selection.isCollapsed
      && answer.current?.contains(selection.anchorNode) && answer.current.contains(selection.focusNode);
    const quote = excerpt(within ? selection.toString() : '') || excerpt(turn.answer);
    if (quote) actions.reply(quote);
  };

  return (
    <article className="chat-turn" data-chat-turn={turn.id} data-last={last || undefined}>
      {showTime && <p className="chat-time"><DateText value={turn.createdAt} clock="minutes" /></p>}
      <div className="chat-mine">
        <div className="chat-mine-stack">
          {question.quote && <MessageQuote text={question.quote} onJump={quoted ? () => actions.jump(quoted) : undefined} />}
          <div className="chat-bubble chat-bubble-mine">
            <LongMessage limit={foldAt} onToggle={actions.hold}><Markdown text={question.text} /></LongMessage>
          </div>
          {!compact && <ChatRepeat threadId={threadId} text={question.text} />}
        </div>
        {!compact && <Button variant="ghost" size="icon" className="chat-edit size-8" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => actions.edit(turn)} disabled={disabled}>
          <Pencil aria-hidden="true" />
        </Button>}
      </div>
      {last && !compact && <DeliveryStatus phase="sent" />}
      <div className="chat-theirs">
        <ChatIdentity provider={turn.provider} model={turn.model} />
        {turn.activity && <div className="chat-doing"><ReplySteps activity={turn.activity} /><ReplyThinking activity={turn.activity} /></div>}
        <div className="chat-bubble chat-bubble-theirs" ref={answer}>
          <LongMessage limit={foldAt} initiallyOpen={fresh} end={end} onToggle={actions.hold}>
            <Markdown text={turn.answer} onCitation={openCitation} citation={citation} />
          </LongMessage>
        </div>
        <div className="chat-foot">
          {turn.sources.length > 0 && <ChatSources sources={turn.sources} citation={citation} onOpen={actions.open} onGrow={actions.hold} />}
          <div className="chat-actions">
            {!compact && <Button variant="ghost" size="icon" className="size-8" aria-label={t('conversation.reply')} title={t('conversation.replyHint')}
              // Pressing the button would otherwise clear the selected text it quotes.
              onMouseDown={(event) => event.preventDefault()} onClick={reply}>
              <Reply aria-hidden="true" />
            </Button>}
            <Button variant="ghost" {...tool} aria-label={compact ? undefined : t('chat.copy')} title={t('chat.copy')} onClick={() => {
              void copyText(turn.answer).then((copied) => copied
                ? toast.success(t('markdown.copied'), { position: 'top-center' })
                : toast.error(t('error.clipboard'), { position: 'top-center' }));
            }}>
              <Copy aria-hidden="true" />{compact && t('conversation.copy')}
            </Button>
            {(!compact || canRetry) && <Button variant="ghost" {...tool} aria-label={compact ? undefined : t('chat.regenerate')} title={t('chat.regenerate')} onClick={() => actions.retry(turn)} disabled={disabled || !canRetry}>
              <RotateCcw aria-hidden="true" />{compact && t('conversation.retry')}
            </Button>}
            {!compact && <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.saveToData')} title={t('chat.saveToData')} onClick={() => actions.save(turn)}>
              <Archive aria-hidden="true" />
            </Button>}
            {actions.saveQuestion && <Button type="button" variant="ghost" {...tool} disabled={disabled} onClick={() => actions.saveQuestion!(turn)}>
              <NotebookText aria-hidden="true" />{t('bubble.saveInstead')}
            </Button>}
            {turn.activity?.speed ? <AnswerStats activity={turn.activity} usage={turn.usage} provider={turn.provider} model={turn.model} /> : turn.usage && <ChatUsage value={turn.usage} />}
            {viewedAt !== undefined && (
              <span className="chat-viewed" title={t('conversation.viewedHint', { time: dates.exact(viewedAt, 'seconds') })}>
                {t('conversation.viewed', { time: dates.full(viewedAt, 'minutes') })}
              </span>
            )}
          </div>
        </div>
        <div className="chat-extra">
          {!compact && <PlanActions key={turn.createdAt} target={planTarget} threadId={threadId} turn={turn} onReply={actions.draft} />}
          {!compact && <LearningCards turn={turn} threadId={threadId} onReply={actions.draft} fresh={fresh} />}
        </div>
      </div>
    </article>
  );
});
