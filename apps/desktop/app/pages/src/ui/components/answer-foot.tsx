import { useQuery } from '@tanstack/react-query';
import { Archive, BookOpen, Copy, Ellipsis, EyeOff, Info, MessageSquarePlus, NotebookText, Reply, RotateCcw, Sparkles, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { useOneAtATime } from '../lib/one-at-a-time';
import { useShowOnGraph } from '../lib/show-on-graph';
import './answer-foot.css';
import { AnswerInfo } from './answer-stats';
import type { TurnActions } from './chat-answer';
import { OlderChats } from './chat-older';
import { CutFiles, FactsLeftOut, LeftOut, SourceList } from './chat-sources';
import { LearningItems } from './learning-cards';
import type { Citation } from './markdown';
import { PageUsed } from './page-used';
import { turnPlanQuery } from './plan-actions';
import type { CitedSource } from './source-card';
import { ReadAloudButton } from './read-aloud-button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

/** Under an answer: one line when something was left out, and one quiet row for everything that can be done with it. */
export function AnswerFoot({ turn, sources, cards = 0, threadId, compact, fresh, disabled, canRetry, viewedAt, citation, actions, onReply, onPlan }: {
  turn: ChatTurn;
  /** Those of the turn, each with what the answer says from it. */
  sources: CitedSource[];
  /** How many of them stand as cards above this row. */
  cards?: number;
  threadId: string;
  /** In the small and large chat, where only the latest answer can be tried again. */
  compact: boolean;
  /** Its question was already looked through for things to remember. */
  fresh: boolean;
  disabled: boolean;
  canRetry: boolean;
  viewedAt?: number;
  citation: (index: number) => Citation | undefined;
  actions: TurnActions;
  onReply: () => void;
  onPlan: () => void;
}) {
  const { t, language } = useI18n();
  const used = useOneAtATime();
  const trigger = useRef<HTMLButtonElement>(null);
  const facts = turn.activity?.steps.find(({ kind }) => kind === 'facts')?.count ?? 0;
  const left = useLeftOut(turn, facts);
  const count = sources.length - cards;
  const listed = Boolean(count > 0 || turn.page || turn.olderChats || left);
  const open = (source: CitedSource) => {
    // The keyboard returns to the row once the record is closed again.
    trigger.current?.focus();
    used.onOpenChange(false);
    actions.open(source);
  };
  return (
    <>
      {left && (
        <button type="button" className="answer-left" onClick={() => used.onOpenChange(true)}>
          <EyeOff aria-hidden="true" /><span>{left}</span>
        </button>
      )}
      <div className="answer-row">
        {listed && (
          <Popover {...used}>
            <PopoverTrigger asChild>
              <Button ref={trigger} type="button" variant="ghost" size="sm" className="answer-used h-8 px-2 font-normal text-xs">
                <BookOpen aria-hidden="true" />
                {count ? t(cards ? count === 1 ? 'answer.moreSource' : 'answer.moreSources' : count === 1 ? 'answer.source' : 'answer.sources', { n: new Intl.NumberFormat(language).format(count) }) : t('answer.used')}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} aria-label={t('answer.used')} className="answer-used-list">
              {sources.length > 0 && <SourceList sources={sources} from={cards} citation={citation} mapped={Boolean(trigger.current?.closest('.chat-foot')?.querySelector('[data-answer-graph]'))} onOpen={open} onLeave={() => used.onOpenChange(false)} />}
              {turn.page && <PageUsed value={turn.page} onOpen={open} />}
              {turn.olderChats && <OlderChats chats={turn.olderChats} onLeave={() => used.onOpenChange(false)} />}
              {turn.leftOut && <LeftOut value={turn.leftOut} onOpen={open} />}
              {facts > 0 && <FactsLeftOut count={facts} />}
              {turn.cut && <CutFiles files={turn.cut} onOpen={open} />}
            </PopoverContent>
          </Popover>
        )}
        <div className="chat-actions">
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('chat.copy')} title={t('chat.copy')} onClick={() => {
            void copyText(turn.answer).then((copied) => copied
              ? toast.success(t('markdown.copied'), { position: 'top-center' })
              : toast.error(t('error.clipboard'), { position: 'top-center' }));
          }}>
            <Copy aria-hidden="true" />
          </Button>
          <ReadAloudButton id={turn.id} text={turn.answer} compact={compact} />
          {actions.reply && <Button type="button" variant="ghost" size="sm" className="h-8 px-2 font-normal text-xs" title={t('conversation.replyHint')}
            // Pressing the button would otherwise clear the selected text it quotes.
            onMouseDown={(event) => event.preventDefault()} onClick={onReply}>
            <Reply aria-hidden="true" />{t('conversation.reply')}
          </Button>}
          <More {...{ turn, threadId, compact, fresh, disabled, canRetry, viewedAt, actions, onPlan }} graph={!listed && sources.length > 0 ? sources : undefined} />
        </div>
      </div>
    </>
  );
}

function More({ turn, threadId, compact, fresh, disabled, canRetry, viewedAt, actions, onPlan, graph }: {
  /** The sources, when no list of them has its own way to the graph. */
  graph?: CitedSource[];
  turn: ChatTurn; threadId: string; compact: boolean; fresh: boolean; disabled: boolean; canRetry: boolean; viewedAt?: number; actions: TurnActions; onPlan: () => void;
}) {
  const { t } = useI18n();
  const info = useOneAtATime();
  const trigger = useRef<HTMLButtonElement>(null);
  const next = useRef<() => void>(undefined);
  const files = turn.page?.kind === 'files';
  return (
    <Popover {...info}>
      <DropdownMenu>
        <PopoverAnchor asChild>
          {/* The menu is gone by then, but the details still hang here. */}
          <span className="inline-flex" data-menu-open={info.open || undefined}>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} type="button" variant="ghost" size="icon" className="size-8" aria-label={t('answer.more')} title={t('answer.more')}><Ellipsis aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
          </span>
        </PopoverAnchor>
        <DropdownMenuContent align="start" collisionPadding={12} onCloseAutoFocus={(event) => {
          // The details open once the menu has let go of the keyboard, or its return would close them.
          if (!next.current) return;
          event.preventDefault();
          next.current();
          next.current = undefined;
        }}>
          {(!compact || canRetry) && <DropdownMenuItem disabled={disabled || !canRetry} onSelect={() => {
            // With files, or a tag that the box has to say something about, the question goes into the box, which then takes the keyboard.
            if (files || turn.tags?.some(({ type, ended }) => ended || type === 'chat')) next.current = () => actions.retry(turn);
            else actions.retry(turn);
          }}><RotateCcw aria-hidden="true" />{t(files ? 'files.again' : 'conversation.retry')}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => actions.save(turn)}><Archive aria-hidden="true" />{t('chat.saveToData')}</DropdownMenuItem>
          {actions.startFrom && <DropdownMenuItem onSelect={() => { next.current = () => actions.startFrom!(turn); }}><MessageSquarePlus aria-hidden="true" />{t('message.startFrom')}</DropdownMenuItem>}
          {actions.saveQuestion && !turn.activity?.answers && <DropdownMenuItem disabled={disabled} onSelect={() => actions.saveQuestion!(turn)}><NotebookText aria-hidden="true" />{t('bubble.saveInstead')}</DropdownMenuItem>}
          {graph && <GraphItem sources={graph} />}
          <DropdownMenuItem onSelect={() => { next.current = () => info.onOpenChange(true); }}><Info aria-hidden="true" />{t('stats.title')}</DropdownMenuItem>
          <DraftItem turn={turn} threadId={threadId} onPlan={onPlan} />
          <LearningItems turn={turn} threadId={threadId} fresh={fresh} />
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent align="start" collisionPadding={12} aria-label={t('stats.title')} className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-auto p-3 text-sm"
        onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
        <AnswerInfo turn={turn} viewedAt={viewedAt} />
      </PopoverContent>
    </Popover>
  );
}

function GraphItem({ sources }: { sources: CitedSource[] }) {
  const { t } = useI18n();
  const showOnGraph = useShowOnGraph();
  return <DropdownMenuItem onSelect={() => void showOnGraph(sources)}><Waypoints aria-hidden="true" />{t('graph.showIn')}</DropdownMenuItem>;
}

/** Once there is a draft, its own card stands above the row. */
function DraftItem({ turn, threadId, onPlan }: { turn: ChatTurn; threadId: string; onPlan: () => void }) {
  const { t } = useI18n();
  const plans = useQuery({ ...turnPlanQuery(threadId, turn.id), enabled: false });
  if (!turn.answer.trim() || !plans.isSuccess || plans.data) return null;
  return <DropdownMenuItem onSelect={onPlan}><Sparkles aria-hidden="true" />{t('plan.start')}</DropdownMenuItem>;
}

/** What the question kept out, in a few words. Everything about it stands in the list. */
function useLeftOut(turn: ChatTurn, facts: number) {
  const { t, language } = useI18n();
  const count = (n: number) => new Intl.NumberFormat(language).format(n);
  const { leftOut, page, cut } = turn;
  const [first, ...others] = leftOut?.organizations ?? [];
  const some = Object.values(page?.left ?? {}).reduce((sum, n) => sum + (n ?? 0), 0);
  const unread = page && !page.skipped && !page.records.length && !page.deleted && (page.kind !== 'calendar' || page.total > 0);
  const parts = [
    first ? t(others.length ? 'answer.left.aboutMore' : 'answer.left.about', { name: first.title || t('records.untitled'), n: count(others.length) })
      : leftOut && t('answer.left.other'),
    facts > 0 && t(facts === 1 ? 'answer.left.fact' : 'answer.left.facts', { n: count(facts) }),
    page?.kind === 'files' ? unread ? t('files.left') : some > 0 && t(some === 1 ? 'files.leftOne' : 'files.leftSome', { n: count(some) })
      : page && (page.skipped || unread ? t('answer.left.page') : some > 0 && t(some === 1 ? 'answer.left.pageOne' : 'answer.left.pageSome', { n: count(some) })),
    page?.cut && t('answer.left.search'),
    cut && t(cut.length === 1 ? 'answer.left.file' : 'answer.left.files', { n: count(cut.length) }),
  ].filter(Boolean);
  return parts.length ? `${t('answer.left')} ${parts.join(' · ')}` : '';
}
