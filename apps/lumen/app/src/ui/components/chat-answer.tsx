import { useQuery } from '@tanstack/react-query';
import { Archive, ChevronDown, Copy, Files, Pencil, Reply, RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { memo, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { collectionsQuery } from '../queries';
import { TurnActivity } from './chat-activity';
import { PlanActions, type PlanTarget } from './plan-actions';
import { ChatIdentity } from './chat-identity';
import { ChatUsage } from './chat-usage';
import { CollectionIcon } from './collection-icon';
import { LongMessage } from './conversation-long-message';
import { DeliveryStatus } from './conversation-pending';
import { MessageQuote } from './conversation-quote';
import { RecordPreview } from './conversation-record';
import { excerpt, splitQuestion } from './conversation-text';
import { useViewed } from './conversation-viewed';
import { LearningCards } from './learning-cards';
import { Markdown } from './markdown';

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
}

export const ChatAnswer = memo(function ChatAnswer({ turn, planTarget, threadId, last, fresh, showTime, quoted, foldAt, trackViewed, disabled, canRetry, actions }: {
  turn: ChatTurn;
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
  const { t, language, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const [expanded, setExpanded] = useState(false);
  const sources = useRef<HTMLOListElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const viewedAt = useViewed(turn.id, end, trackViewed);
  const listId = useId();
  const question = splitQuestion(turn.question);

  useLayoutEffect(() => {
    const list = sources.current;
    if (!expanded || !list) return;
    const viewport = list.closest('[data-chat-viewport]');
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const top = list.getBoundingClientRect().top;
    const preview = list.children[Math.min(2, list.children.length - 1)];
    if (!preview) return;
    // Keep the toggle within reach even when the first title wraps on a phone.
    const overflow = preview.getBoundingClientRect().bottom - bounds.bottom;
    viewport.scrollTop += Math.max(0, Math.min(overflow, top - bounds.top - 56));
  }, [expanded]);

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

  const time = (at: number) => {
    const date = new Date(at);
    const today = date.toDateString() === new Date().toDateString();
    return new Intl.DateTimeFormat(language, today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  };
  const reply = () => {
    const selection = window.getSelection();
    const within = selection && !selection.isCollapsed
      && answer.current?.contains(selection.anchorNode) && answer.current.contains(selection.focusNode);
    const quote = excerpt(within ? selection.toString() : '') || excerpt(turn.answer);
    if (quote) actions.reply(quote);
  };

  return (
    <article className="chat-turn" data-chat-turn={turn.id} data-last={last || undefined}>
      {showTime && <p className="chat-time"><time dateTime={new Date(turn.createdAt).toISOString()}>{time(turn.createdAt)}</time></p>}
      <div className="chat-mine">
        <div className="chat-mine-stack">
          {question.quote && <MessageQuote text={question.quote} onJump={quoted ? () => actions.jump(quoted) : undefined} />}
          <div className="chat-bubble chat-bubble-mine">
            <LongMessage limit={foldAt} onToggle={actions.hold}><Markdown text={question.text} /></LongMessage>
          </div>
        </div>
        <Button variant="ghost" size="icon" className="chat-edit size-8" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => actions.edit(turn)} disabled={disabled}>
          <Pencil aria-hidden="true" />
        </Button>
      </div>
      {last && <DeliveryStatus phase="sent" />}
      <div className="chat-theirs">
        <ChatIdentity provider={turn.provider} model={turn.model} />
        {turn.activity && <TurnActivity activity={turn.activity} />}
        <div className="chat-bubble chat-bubble-theirs" ref={answer}>
          <LongMessage limit={foldAt} initiallyOpen={fresh} end={end} onToggle={actions.hold}>
            <Markdown text={turn.answer} onCitation={openCitation} citation={citation} />
          </LongMessage>
        </div>
        <div className="chat-foot">
          {turn.sources.length > 0 && (
            <Button type="button" size="sm" variant="secondary" className="chat-sources-toggle"
              aria-expanded={expanded} aria-controls={listId}
              onClick={() => { actions.hold(); setExpanded(!expanded); }}>
              <Files aria-hidden="true" />
              {t('chat.sources')} <span className="tabular-nums">{turn.sources.length}</span>
              <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
            </Button>
          )}
          <div className="chat-actions">
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('conversation.reply')} title={t('conversation.replyHint')}
              // Pressing the button would otherwise clear the selected text it quotes.
              onMouseDown={(event) => event.preventDefault()} onClick={reply}>
              <Reply aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.copy')} title={t('chat.copy')} onClick={() => {
              void copyText(turn.answer).then((copied) => copied
                ? toast.success(t('markdown.copied'), { position: 'top-center' })
                : toast.error(t('error.clipboard'), { position: 'top-center' }));
            }}>
              <Copy aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.regenerate')} title={t('chat.regenerate')} onClick={() => actions.retry(turn)} disabled={disabled || !canRetry}>
              <RotateCcw aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('chat.saveToData')} title={t('chat.saveToData')} onClick={() => actions.save(turn)}>
              <Archive aria-hidden="true" />
            </Button>
            {turn.usage && <ChatUsage value={turn.usage} />}
            {viewedAt !== undefined && (
              <span className="chat-viewed" title={t('conversation.viewedHint', { time: new Date(viewedAt).toLocaleString(language) })}>
                {t('conversation.viewed', { time: time(viewedAt) })}
              </span>
            )}
          </div>
        </div>
        <div className="chat-extra">
          {turn.sources.length > 0 && (
            <ol ref={sources} id={listId} hidden={!expanded} aria-label={t('chat.sources')} className="chat-sources">
              {expanded && turn.sources.map((item, index) => (
                <li key={item.id}>
                  <Button type="button" variant="ghost" size="sm" className="h-auto min-h-9 w-full justify-start gap-3 rounded-lg py-2 text-left whitespace-normal"
                    onClick={() => actions.open(item)}>
                    <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{index + 1}</span>
                    <CollectionIcon collection={collections?.find((entry) => entry.id === item.collectionId)} className="shrink-0 text-muted-foreground" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{item.title || t('records.untitled')}</span>
                  </Button>
                </li>
              ))}
            </ol>
          )}
          <PlanActions key={turn.createdAt} target={planTarget} threadId={threadId} turn={turn} onReply={actions.draft} />
          <LearningCards turn={turn} threadId={threadId} onReply={actions.draft} fresh={fresh} />
        </div>
      </div>
    </article>
  );
});
