'use client';

import { Check, Layers, PencilLine } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useMeetTool } from '../../context';
import { SaveQuestionsButton } from '../../question-bank/save-button';
import { bankText } from '../../question-bank/sources';
import { ToolAction } from '../../tool-ui';
import {
  ActivityEmpty,
  ActivityNotice,
  ActivitySection,
  useActivity,
} from '../activity-kit';
import type { MeetToolPanelProps } from '../meet-tool';
import { LiveActivityPanelFrame } from '../panel-frame';
import { FlashcardCard } from './flashcard-card';
import {
  DeckNav,
  DeckStrip,
  FollowHostAction,
  RevealAction,
  SelfStudySwitch,
} from './flashcards-controls';
import { FlashcardsDeckEditor } from './flashcards-deck-editor';
import { useFlashcardView } from './flashcards-view';

/**
 * A deck the room reviews together. Hosts and co-hosts hold every back, turn
 * the card on their own screen, reveal it to the room and move the room
 * through the deck. Everyone else sees the side the host reveals; when a
 * manager opens self-study they may turn any card and browse at their own
 * pace. Everyone keeps their own progress.
 */
export function FlashcardsPanel({ onClose }: MeetToolPanelProps) {
  const activity = useActivity();
  const tool = useMeetTool();
  const t = useTranslations('meet.call.live_activities.flashcards');
  const room = activity.snapshot.flashcards;
  const { cards, index, flipped } = room;
  // Managers hold the whole deck; the room's copy has fronts only.
  const deck = activity.host?.flashcards.cards ?? [];
  const view = useFlashcardView({
    room,
    deck,
    canManage: activity.canManage,
  });
  const { card, position, total } = view;
  const known = activity.mine.flashcards.known;
  const [editing, setEditing] = useState(false);
  const progress = activity.host?.flashcards.progress ?? [];
  // The command names the card seen here, so the room can refuse it once
  // another deck has put a different card at that position.
  const show = (next: number, side: boolean) => {
    const target = cards[next];
    if (target)
      activity.send({
        kind: 'flashcards.show',
        cardId: target.id,
        index: next,
        flipped: side,
      });
  };
  const isKnown = !!card && known.includes(card.id);
  return (
    <LiveActivityPanelFrame
      title={t('title')}
      icon={Layers}
      subtitle={
        total ? t('position', { current: position + 1, total }) : undefined
      }
      onClose={onClose}
    >
      {card ? (
        <>
          <DeckStrip
            ids={cards.map(({ id }) => id)}
            position={position}
            known={known}
          />
          <FlashcardCard
            front={card.front}
            back={card.back}
            showBack={view.showBack}
            known={isKnown}
            onFlip={view.canFlip ? view.flip : undefined}
          />
          {activity.canManage ? (
            <>
              <DeckNav
                position={index}
                total={total}
                onGo={(next) => show(next, false)}
              >
                <RevealAction
                  front={card.front}
                  flipped={flipped}
                  onReveal={() => show(index, !flipped)}
                />
              </DeckNav>
              <p
                role="status"
                className="text-center text-muted-foreground text-xs"
              >
                {t(flipped ? 'room_sees_back' : 'room_sees_front')}
              </p>
              {room.study !== undefined && (
                <SelfStudySwitch
                  open={room.study}
                  onChange={(open) =>
                    activity.send({ kind: 'flashcards.study', open })
                  }
                />
              )}
            </>
          ) : (
            view.canBrowse && (
              <DeckNav position={position} total={total} onGo={view.go}>
                {!view.following && <FollowHostAction onFollow={view.follow} />}
              </DeckNav>
            )
          )}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ToolAction
              icon={Check}
              label={t(isKnown ? 'still_learning' : 'know_it')}
              variant={isKnown ? 'secondary' : 'outline'}
              aria-pressed={isKnown}
              onClick={() =>
                activity.send({
                  kind: 'flashcards.mark',
                  cardId: card.id,
                  known: !isKnown,
                })
              }
            />
            <span className="text-muted-foreground text-sm">
              {t('my_progress', { known: known.length, total })}
            </span>
          </div>
        </>
      ) : (
        <ActivityEmpty>
          {t(activity.canManage ? 'empty_host' : 'empty_participant')}
        </ActivityEmpty>
      )}
      {activity.canManage && progress.length > 0 && (
        <ActivitySection title={t('room_progress')}>
          <ul className="space-y-1 text-sm">
            {progress.map((entry) => (
              <li key={entry.participantId} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {activity.nameOf(entry.participantId)}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {t('known_count', { known: entry.known, total })}
                </span>
              </li>
            ))}
          </ul>
        </ActivitySection>
      )}
      {activity.canManage && (
        <ActivitySection
          title={t('deck')}
          aside={
            <ToolAction
              icon={PencilLine}
              label={t(editing ? 'done_editing' : 'edit_deck')}
              variant="ghost"
              aria-expanded={editing || !cards.length}
              onClick={() => setEditing(!editing)}
            />
          }
        >
          {tool.canManage &&
            !tool.requiresAccount &&
            activity.meetingId &&
            deck.length > 0 && (
              <SaveQuestionsButton
                meetingId={activity.meetingId}
                questions={deck.flatMap(({ front, back }) => {
                  const question = bankText(front, [back]);
                  return question ? [question] : [];
                })}
              />
            )}
          {(editing || !cards.length) && (
            <FlashcardsDeckEditor
              cards={deck}
              send={activity.send}
              meetingId={activity.meetingId}
              canDraftWithMira={activity.canDraftWithMira}
              deck={room.deck}
            />
          )}
        </ActivitySection>
      )}
      <ActivityNotice error={activity.error} stale={activity.stale} />
    </LiveActivityPanelFrame>
  );
}
