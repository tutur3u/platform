import { ArrowDown, Brain, FileText, Link2, ListChecks, NotebookText, RotateCcw, UserRound } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { isMapOpen, lightUp, showOnMap } from '../graph-ask';
import { type ChatFile, filesOf } from '../chat-files';
import { useI18n } from '../i18n';
import { returnToPlace } from '../large-chat';
import type { Saved, SaveKind, WindowChat, WindowItem } from '../window-chat';
import { AddData, type IntakeDraft } from './add-data';
import { ChatAnswer, type TurnActions } from './chat-answer';
import { useStartFrom } from './chat-origin';
import { useArrival } from './chat-motion';
import { QuoteSelection } from './chat-quote';
import { ChatSource } from './chat-source';
import { LiveTurn } from './conversation-live';
import { FailedTurn, QuestionBubble, TypingDots } from './conversation-pending';
import { useFollowEnd } from './conversation-scroll';
import { useOutgoing } from './conversation-session';
import { excerpt, quotedTurn, splitQuestion, wayBack } from './conversation-text';
import { SendFilesAgain } from './files/chat-file';
import { MessageMenu } from './message-menu';
import type { PlanTarget } from './plan-actions';
import { RecordLink } from './record-link';

const ICONS = { note: NotebookText, task: ListChecks, memory: Brain, link: Link2, contact: UserRound, file: FileText, zip: FileText };
const SWITCH = ['note', 'task', 'memory'] as const;
const NO_TURNS: never[] = [];
/** Enough to fill a tall window. The rest of a long chat follows right after the first frame. */
const FIRST = 20;

/** Everything sent from the small window: answers as on the Chat page, and what was saved instead. */
export function ChatWindowLog({ chat, large, needsModel, empty, dropping, planTarget, onSetup, onEdit, onReply, onDraft, onPick }: {
  chat: WindowChat;
  /** Nearly the whole screen, so the map behind is out of sight. */
  large: boolean;
  needsModel: boolean;
  empty: ReactNode;
  dropping: ReactNode;
  /** Choosing in Settings instead of in the window. */
  onSetup: (item: WindowItem) => void;
  /** A question that failed goes back into the box, with what it replied to and its files. */
  onEdit: (text: string, files?: ChatFile[]) => void;
  onReply: (quote: string) => void;
  onDraft: (text: string) => void;
  /** Shows another chat in the window. */
  onPick: (thread: string) => void;
  planTarget?: PlanTarget;
}) {
  const { t } = useI18n();
  const { items, session, reply, busy } = chat;
  const turns = chat.turns ?? NO_TURNS;
  const active = useOutgoing(session, reply, turns);
  const scroll = useFollowEnd(items.length > 0, false, busy);
  const [source, setSource] = useState<AskSource>();
  const [capture, setCapture] = useState<IntakeDraft>();
  const navigate = useNavigate();
  const startFrom = useStartFrom();
  // At another size the message that was being read stays where it is. At the end the window follows the end.
  useLayoutEffect(() => returnToPlace(scroll.atEnd.current ? null : scroll.view.current), [large]);
  // Sending always brings the new message into view.
  const sent = items.at(-1)?.id;
  useEffect(() => { if (sent) scroll.toEnd(); }, [sent]);

  const handlers = {
    hold: scroll.hold,
    // Over the map a source is shown there. Its details open from the map.
    open: (item: AskSource) => isMapOpen() && !large ? showOnMap([item]) : setSource(item),
    retry: (turn: ChatTurn) => {
      const files = filesOf(turn);
      if (files.length) return onEdit(turn.question, files);
      const item = items.find((entry) => entry.turnId === turn.id);
      if (item) chat.retry(item);
    },
    keep: (turnId: string) => { const item = items.find((entry) => entry.turnId === turnId); if (item) chat.keep(item); },
    reply: onReply,
    draft: onDraft,
    save: (turn: ChatTurn) => setCapture({ text: turn.answer, chatOrigin: `chat:${chat.thread}:${turn.id}` }),
    jump: scroll.jump,
    startFrom: (turn: ChatTurn) => void startFrom(chat.thread!, turn, onPick),
  };
  const latest = useRef(handlers);
  latest.current = handlers;
  const actions = useMemo<TurnActions>(() => ({
    hold: () => latest.current.hold(),
    open: (item) => latest.current.open(item),
    retry: (turn) => latest.current.retry(turn),
    saveQuestion: (turn) => latest.current.keep(turn.id),
    reply: (quote) => latest.current.reply(quote),
    save: (turn) => latest.current.save(turn),
    jump: (turnId, mine) => latest.current.jump(turnId, mine),
    startFrom: (turn) => latest.current.startFrom(turn),
    draft: (text) => latest.current.draft(text),
    edit: () => {},
  }), []);

  // What failed before the window was opened again has been said already.
  const old = useRef(new Set(items.filter((item) => item.state === 'failed').map((item) => item.id)));
  useEffect(() => { for (const item of items) if (item.state === 'working') old.current.delete(item.id); }, [items]);
  const from = useDeferredValue(0, Math.max(0, items.length - FIRST));
  // Every message has buttons that rest during an answer. The sent question comes first.
  const resting = useDeferredValue(busy);
  const stored = useMemo(() => new Map(turns.map((turn) => [turn.id, turn])), [turns]);
  const claimed = new Set(items.map((item) => item.turnId));
  const quotes = useMemo(() => new Map(turns.flatMap((turn, index) => {
    const { quote } = splitQuestion(turn.question);
    const found = quote && quotedTurn(turns, index, quote);
    return found ? [[turn.id, found] as const] : [];
  })), [turns]);
  const last = items.at(-1);
  const answered = last?.state === 'done' && last.asked ? stored.get(last.turnId ?? '') : undefined;
  // An answer that arrives over the map lights up the records it used there.
  const written = useRef<number>(undefined);
  useEffect(() => {
    if (active) { written.current ??= performance.now(); return; }
    // Only one that was written in sight: opening the window again must not move the map.
    if (!answered || written.current === undefined) return;
    const since = written.current;
    written.current = undefined;
    if (!large) lightUp(answered.sources, since);
  }, [active, answered]);
  const status = active ? t(reply.waiting ? 'conversation.waiting' : 'chat.answering') : busy ? t('conversation.sending')
    : answered ? t('conversation.readyWith', { text: excerpt(answered.answer) })
      : last?.saved && last.saved.kind !== 'ask' ? t(`bubble.kind.${last.saved.kind}`) : '';

  // Only to a message that stands in the window as well.
  const backFrom = (question: string) => wayBack(turns.filter((turn) => claimed.has(turn.id)), question, actions.jump);

  const show = (item: WindowItem) => {
    if (active?.id === item.id) return <LiveTurn key={item.id} session={session!} onJump={backFrom(item.text)} />;
    if (item.asked) {
      // The reply is stored a moment before its item hears of it.
      const id = item.turnId ?? (item.state === 'working' && !claimed.has(reply.freshTurnId) ? reply.freshTurnId : undefined);
      const turn = id && stored.get(id);
      if (turn) return (
        <ChatAnswer key={item.id} compact turn={turn} threadId={chat.thread!} actions={actions} last={item === last && turn === turns.at(-1)} fresh
          showTime={false} trackViewed={false} canRetry={!needsModel && turn === turns.at(-1)} disabled={resting}
          planTarget={resting ? undefined : planTarget} quoted={claimed.has(quotes.get(turn.id)?.id) ? quotes.get(turn.id)?.id : undefined} quotedMine={quotes.get(turn.id)?.mine} />
      );
      const failed = reply.composer.failures.find((entry) => entry.id === item.id);
      if (failed) return (
        <div key={item.id} className="space-y-1">
          <FailedTurn message={failed} onJump={backFrom(failed.question)} canRetry={!busy && !needsModel} onRetry={() => chat.retry(item)}
            onEdit={() => { chat.discard(item); onEdit(item.text, item.files); }} onDiscard={() => chat.discard(item)} />
          {!item.files && <div className="flex justify-end"><Keep disabled={busy} onClick={() => chat.keep(item)} /></div>}
        </div>
      );
    }
    return (
      <article key={item.id} className="chat-turn" data-last={item === last || undefined}>
        <OwnMessage id={item.state === 'working' ? item.id : undefined} text={item.files && item.asked === false ? '' : item.text} files={item.files} onJump={item.asked ? backFrom(item.text) : undefined} />
        {(item.state === 'working' || (item.asked && item.state === 'done')) && <div className="mt-2 pl-1"><TypingDots /></div>}
        {item.state === 'done' && item.saved && item.saved.kind !== 'ask' && <SavedCard saved={item.saved} busy={busy} onUndo={() => chat.undo(item)} onChange={(to) => void chat.change(item, to)} />}
        {item.state === 'failed' && (
          <div role={item === last && !old.current.has(item.id) ? 'alert' : undefined} className="mt-2 space-y-1">
            {item.error && (needsModel || item.error !== t('bubble.needsModel')) && <p>{item.error}</p>}
            <div className="flex flex-wrap gap-1">
              {item.asked && needsModel ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onSetup(item)}>{t('bubble.setup')}</Button>
                : item.files ? <SendFilesAgain disabled={busy} onClick={() => { chat.discard(item); onEdit(item.asked ? item.text : '', item.files); }} />
                : item.asked && <Button size="sm" variant="secondary" disabled={busy} onClick={() => chat.retry(item)}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button>}
              {item.files ? <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => chat.discard(item)}>{t('conversation.discard')}</Button>
                : <Keep disabled={busy} onClick={() => chat.keep(item)} />}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="chat-stage">
      <p role="status" className="sr-only">{status}</p>
      <div className="chat-viewport" data-chat-viewport="" ref={scroll.view} onScroll={scroll.onScroll}>
        <div className="chat-glide"><div className="chat-log">
          {!items.length && empty}
          {items.slice(from).map(show)}
          {reply.waiting && <p className="text-muted-foreground">{t('conversation.waiting')}</p>}
          {dropping}
        </div></div>
      </div>
      {scroll.away && (
        <Button type="button" size="sm" variant="outline" className="chat-latest" onClick={scroll.glideToEnd}>
          <ArrowDown aria-hidden="true" />{t('conversation.latest')}
        </Button>
      )}
      <QuoteSelection onQuote={actions.reply!} />
      <MessageMenu turns={turns} shown={items.length > 0} actions={actions} />
      <ChatSource source={source} close={() => setSource(undefined)} />
      <AddData draft={capture} close={() => setCapture(undefined)} onReview={(input) => { setCapture(undefined); void navigate({ to: '/explorer/sources', search: { input } }); }} />
    </div>
  );
}

function OwnMessage({ id, text, files, onJump }: { id?: string; text: string; files?: readonly ChatFile[]; onJump?: () => void }) {
  return <div className="chat-mine" ref={useArrival(id)}><QuestionBubble question={text} files={files} onJump={onJump} /></div>;
}

function Keep({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" disabled={disabled} onClick={onClick}><NotebookText aria-hidden="true" />{t('bubble.saveInstead')}</Button>;
}

function SavedCard({ saved, busy, onUndo, onChange }: { saved: Exclude<Saved, { kind: 'ask' }>; busy: boolean; onUndo: () => void; onChange: (to: SaveKind | 'ask') => void }) {
  const { t } = useI18n();
  if (saved.kind === 'ask') return null;
  const Icon = ICONS[saved.kind];
  const typed = saved.kind !== 'file' && saved.kind !== 'zip';
  const link = 'h-auto px-1.5 py-0.5 text-xs text-muted-foreground';
  return (
    <div className="chat-saved mt-2 space-y-1 rounded-xl border p-3">
      <p className="flex items-center gap-2 font-medium"><Icon aria-hidden="true" className="size-4 text-muted-foreground" />{t(`bubble.kind.${saved.kind}`)}</p>
      {saved.record && <div className="flex"><RecordLink record={saved.record} className="font-normal" /></div>}
      {saved.cut && <p role="alert" className="text-warning">{t('error.mind_long')}</p>}
      <div className="-mx-1.5 flex flex-wrap">
        {saved.kind !== 'zip' && !('existed' in saved && saved.existed) && <Button size="sm" variant="ghost" className={link} disabled={busy} onClick={onUndo}>{t('mind.undo')}</Button>}
        {typed && SWITCH.filter((kind) => kind !== saved.kind).map((kind) => <Button key={kind} size="sm" variant="ghost" className={link} disabled={busy} onClick={() => onChange(kind)}>{t(`bubble.as.${kind}`)}</Button>)}
        {typed && <Button size="sm" variant="ghost" className={link} disabled={busy} onClick={() => onChange('ask')}>{t('bubble.askInstead')}</Button>}
      </div>
    </div>
  );
}
