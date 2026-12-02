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

/** Actions whose refusal describes the open tile, its buzzers or a turn. */
export const ARENA_STATE_ACTIONS: ReadonlySet<string> = new Set([
  'answer',
  'buzz',
  'wager',
  'pickTile',
]);

/**
 * Whether a refused action's message still applies. It shows until the read
 * after the refusal settles, then until the room's state first differs from
 * the one it was read against; a later return to that state does not bring
 * it back.
 */
export function useRefusalShown(
  failedAt: number | null,
  context: string,
  settled: boolean
) {
  const [anchor, setAnchor] = useState<{
    at: number;
    context: string;
    gone: boolean;
  }>();
  const current = anchor?.at === failedAt ? anchor : undefined;
  if (failedAt !== null && settled && !current)
    setAnchor({ at: failedAt, context, gone: false });
  else if (current && !current.gone && current.context !== context)
    setAnchor({ ...current, gone: true });
  if (failedAt === null) return false;
  if (!current) return true;
  return !current.gone && current.context === context;
}
