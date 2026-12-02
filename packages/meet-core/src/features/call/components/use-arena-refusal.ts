'use client';

import type { QuizArenaFullView } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { useState } from 'react';
import { arenaAnswerStatus } from '../lib/quiz-arena-answer-status';
import { activeArenaTile } from './quiz-arena-game';

/**
 * What a refusal message describes: the open tile, the buzzer lock and this
 * person's answer status in the room's confirmed view. Any change to these
 * means the message is about a state the screen no longer shows.
 */
export function arenaRefusalContext(
  view: QuizArenaFullView | null,
  selfId: string,
  guest: boolean
) {
  if (!view) return '';
  const tile = activeArenaTile(view);
  return [
    view.meta.phase,
    tile?.id ?? '',
    tile?.status ?? '',
    view.meta.buzzersLocked,
    arenaAnswerStatus(view, tile, selfId, guest)?.kind ?? '',
  ].join(':');
}

/**
 * Whether a refused action's message still applies. It shows until the read
 * after the refusal settles, then for as long as the room's state stays the
 * one it was read against.
 */
export function useRefusalShown(
  failedAt: number | null,
  context: string,
  settled: boolean
) {
  const [anchor, setAnchor] = useState<{ at: number; context: string }>();
  if (failedAt !== null && settled && anchor?.at !== failedAt)
    setAnchor({ at: failedAt, context });
  if (failedAt === null) return false;
  if (anchor?.at !== failedAt) return true;
  return anchor.context === context;
}
