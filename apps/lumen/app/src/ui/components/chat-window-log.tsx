import { useRouterState } from '@tanstack/react-router';
import { ArrowDown, Brain, FileText, Link2, ListChecks, NotebookText, RotateCcw, UserRound } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { useShowOnGraph } from '../lib/show-on-graph';
import type { Saved, SaveKind, WindowChat, WindowItem } from '../window-chat';
import { ChatAnswer, type TurnActions } from './chat-answer';
import { ChatSource } from './chat-source';
import { LiveTurn } from './conversation-live';
import { FailedTurn, QuestionBubble, TypingDots } from './conversation-pending';
import { useFollowEnd } from './conversation-scroll';
import { useOutgoing } from './conversation-session';
import { excerpt } from './conversation-text';
import { RecordLink } from './record-link';

const ICONS = { note: NotebookText, task: ListChecks, memory: Brain, link: Link2, contact: UserRound, file: FileText, zip: FileText };
const SWITCH = ['note', 'task', 'memory'] as const;
const NO_TURNS: never[] = [];

/** Everything sent from the small window: answers as on the Chat page, and what was saved instead. */
export function ChatWindowLog({ chat, needsModel, empty, dropping, onSetup, onEdit }: {
  chat: WindowChat;
  needsModel: boolean;
  empty: ReactNode;
  dropping: ReactNode;
  /** Choosing in Settings instead of in the window. */
  onSetup: (item: WindowItem) => void;
  onEdit: (text: string) => void;
}) {
  const { t } = useI18n();
  const { items, session, reply, busy } = chat;
  const turns = chat.turns ?? NO_TURNS;
  const active = useOutgoing(session, reply, turns);
  const scroll = useFollowEnd(items.length > 0);
  const [source, setSource] = useState<AskSource>();
  // Sending always brings the new message into view.
  const sent = items.at(-1)?.id;
  useEffect(() => { if (sent) scroll.toEnd(); }, [sent]);

  const handlers = {
    hold: scroll.hold,
    open: setSource,
    retry: (turnId: string) => { const item = items.find((entry) => entry.turnId === turnId); if (item) chat.retry(item); },
    keep: (turnId: string) => { const item = items.find((entry) => entry.turnId === turnId); if (item) chat.keep(item); },
  };
  const latest = useRef(handlers);
  latest.current = handlers;
  const actions = useMemo<TurnActions>(() => ({
    hold: () => latest.current.hold(),
    open: (item) => latest.current.open(item),
    retry: (turn) => latest.current.retry(turn.id),
    saveQuestion: (turn) => latest.current.keep(turn.id),
    reply: () => {}, edit: () => {}, save: () => {}, jump: () => {}, draft: () => {},
  }), []);

  // What failed before the window was opened again has been said already.
  const old = useRef(new Set(items.filter((item) => item.state === 'failed').map((item) => item.id)));
  useEffect(() => { for (const item of items) if (item.state === 'working') old.current.delete(item.id); }, [items]);
  const claimed = new Set(items.map((item) => item.turnId));
  const last = items.at(-1);
  const answered = last?.state === 'done' && last.asked ? turns.find((turn) => turn.id === last.turnId) : undefined;
  // An answer that arrives over Graph lights up the records it cites there.
  const showOnGraph = useShowOnGraph();
  const onGraph = useRouterState({ select: ({ location }) => location.pathname === '/graph' && ['map', undefined].includes((location.search as { view?: string }).view) });
  const written = useRef(false);
  useEffect(() => {
    if (active) { written.current = true; return; }
    // Only one that was written in sight: opening the window again must not move the map.
    if (!answered || !written.current) return;
    written.current = false;
    if (onGraph && answered.sources.length) void showOnGraph(answered.sources, true);
  }, [active, answered]);
  const status = active ? t(reply.waiting ? 'conversation.waiting' : 'chat.answering') : busy ? t('conversation.sending')
    : answered ? t('conversation.readyWith', { text: excerpt(answered.answer) })
      : last?.saved && last.saved.kind !== 'ask' ? t(`bubble.kind.${last.saved.kind}`) : '';

  const show = (item: WindowItem) => {
    if (active?.id === item.id) return <LiveTurn key={item.id} session={session!} />;
    if (item.asked) {
      // The reply is stored a moment before its item hears of it.
      const id = item.turnId ?? (item.state === 'working' && !claimed.has(reply.freshTurnId) ? reply.freshTurnId : undefined);
      const turn = id && turns.find((entry) => entry.id === id);
      if (turn) return (
        <ChatAnswer key={item.id} compact turn={turn} threadId={chat.thread!} actions={actions} last={turn === turns.at(-1)} fresh
          showTime={false} trackViewed={false} canRetry={!needsModel && turn === turns.at(-1)} disabled={busy} />
      );
      const failed = reply.composer.failures.find((entry) => entry.id === item.id);
      if (failed) return (
        <div key={item.id} className="space-y-1">
          <FailedTurn message={failed} canRetry={!busy && !needsModel} onRetry={() => chat.retry(item)}
            onEdit={() => { chat.discard(item); onEdit(item.text); }} onDiscard={() => chat.discard(item)} />
          <div className="flex justify-end"><Keep disabled={busy} onClick={() => chat.keep(item)} /></div>
        </div>
      );
    }
    return (
      <article key={item.id} className="chat-turn">
        <div className="chat-mine"><QuestionBubble question={item.text} /></div>
        {(item.state === 'working' || (item.asked && item.state === 'done')) && <div className="mt-2 pl-1"><TypingDots /></div>}
        {item.state === 'done' && item.saved && item.saved.kind !== 'ask' && <SavedCard saved={item.saved} busy={busy} onUndo={() => chat.undo(item)} onChange={(to) => void chat.change(item, to)} />}
        {item.state === 'failed' && (
          <div role={item === last && !old.current.has(item.id) ? 'alert' : undefined} className="mt-2 space-y-1">
            {item.error && (needsModel || item.error !== t('bubble.needsModel')) && <p>{item.error}</p>}
            <div className="flex flex-wrap gap-1">
              {item.asked && needsModel ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onSetup(item)}>{t('bubble.setup')}</Button>
                : item.asked && <Button size="sm" variant="secondary" disabled={busy} onClick={() => chat.retry(item)}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button>}
              <Keep disabled={busy} onClick={() => chat.keep(item)} />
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
        <div className="chat-log">
          {!items.length && empty}
          {items.map(show)}
          {reply.waiting && <p className="text-muted-foreground">{t('conversation.waiting')}</p>}
          {dropping}
        </div>
      </div>
      {scroll.away && (
        <Button type="button" size="sm" variant="outline" className="chat-latest" onClick={scroll.glideToEnd}>
          <ArrowDown aria-hidden="true" />{t('conversation.latest')}
        </Button>
      )}
      <ChatSource source={source} close={() => setSource(undefined)} />
    </div>
  );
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
    <div className="mt-2 space-y-1 rounded-xl border p-3">
      <p className="flex items-center gap-2 font-medium"><Icon aria-hidden="true" className="size-4 text-muted-foreground" />{t(`bubble.kind.${saved.kind}`)}</p>
      {saved.record && <div className="flex"><RecordLink record={saved.record} className="font-normal" /></div>}
      {saved.cut && <p role="alert" className="text-warning">{t('error.mind_long')}</p>}
      <div className="-mx-1.5 flex flex-wrap">
        {saved.kind !== 'zip' && <Button size="sm" variant="ghost" className={link} disabled={busy} onClick={onUndo}>{t('mind.undo')}</Button>}
        {typed && SWITCH.filter((kind) => kind !== saved.kind).map((kind) => <Button key={kind} size="sm" variant="ghost" className={link} disabled={busy} onClick={() => onChange(kind)}>{t(`bubble.as.${kind}`)}</Button>)}
        {typed && <Button size="sm" variant="ghost" className={link} disabled={busy} onClick={() => onChange('ask')}>{t('bubble.askInstead')}</Button>}
      </div>
    </div>
  );
}
