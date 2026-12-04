'use client';

import type { LiveActivitiesSnapshot } from '@tuturuuu/realtime/meet';
import { useState } from 'react';

type RoomDeck = LiveActivitiesSnapshot['flashcards'];
type Card = { id: string; front: string; back?: string };
/** A side this person turned the card to on their own screen. */
export type LocalFace = { id: string; back: boolean };

export type FlashcardViewInput = {
  room: RoomDeck;
  /** Managers hold the whole deck, backs included. */
  deck?: readonly Card[];
  canManage: boolean;
  /** This person's own place in the deck during self-study. */
  own: number | null;
  face: LocalFace | null;
};

/**
 * What one person sees of the room's deck. Managers follow the room's card
 * and may turn it on their own screen to check the back. Everyone else sees
 * the side the host reveals; while self-study is open they may also turn any
 * card and move through the deck at their own pace.
 */
export function flashcardView({
  room,
  deck = [],
  canManage,
  own,
  face,
}: FlashcardViewInput) {
  const study = !canManage && !!room.study;
  const last = Math.max(0, room.cards.length - 1);
  const position = study && own !== null ? Math.min(own, last) : room.index;
  const shown = room.cards[position];
  const back = canManage
    ? deck.find(({ id }) => id === shown?.id)?.back
    : shown?.back;
  const card = shown ? { ...shown, back } : undefined;
  const following = position === room.index;
  const roomSide = following && room.flipped;
  const turned = card && face?.id === card.id ? face.back : roomSide;
  return {
    card,
    position,
    total: room.cards.length,
    following,
    /** Self-study is open for this person. */
    study,
    canFlip: !!card?.back && (canManage || study),
    canBrowse: study,
    showBack: !!card?.back && turned,
  };
}

/**
 * The local state behind `flashcardView`: this person's place and the side
 * they turned the card to. A move by the room puts the card back on the
 * side the room shows.
 */
export function useFlashcardView(
  input: Omit<FlashcardViewInput, 'own' | 'face'>
) {
  const [own, setOwn] = useState<number | null>(null);
  const [face, setFace] = useState<LocalFace | null>(null);
  const roomKey = `${input.room.index}:${input.room.flipped}`;
  const [seen, setSeen] = useState(roomKey);
  if (seen !== roomKey) {
    setSeen(roomKey);
    setFace(null);
  }
  // Another deck starts everyone at the host's card again; a save of the
  // same named deck keeps each reader where they are.
  const deckKey =
    input.room.deck ?? input.room.cards.map(({ id }) => id).join(',');
  const [seenDeck, setSeenDeck] = useState(deckKey);
  if (seenDeck !== deckKey) {
    setSeenDeck(deckKey);
    setOwn(null);
    setFace(null);
  }
  const view = flashcardView({ ...input, own, face });
  return {
    ...view,
    flip: () => {
      if (view.card && view.canFlip)
        setFace({ id: view.card.id, back: !view.showBack });
    },
    go: (next: number) => {
      setOwn(next);
      setFace(null);
    },
    follow: () => {
      setOwn(null);
      setFace(null);
    },
  };
}
