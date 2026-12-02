// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ProjectedArenaTile } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import {
  host,
  ok,
  player,
  setup,
  uuid,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import { arenaAnswerStatus } from '../lib/quiz-arena-answer-status';
import { MeetToolProvider } from '../tools/context';
import { TimerRing } from './quiz-arena-play';
import { QuizArenaQuestion } from './quiz-arena-question';

const t = en.meet.call.quizArena;
const opened = Date.UTC(2026, 11, 3, 2, 0, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(opened);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wrap = (children: ReactNode, clockSkew?: number) => (
  <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <MeetToolProvider value={{ clockSkew, close: () => {} } as never}>
      {children}
    </MeetToolProvider>
  </NextIntlClientProvider>
);

/** A buzz-in game with the tile at `index` open, as player 1 sees it. */
function openTile(index: number, plays: (tileId: string) => unknown[]) {
  let state = setup({ answerMode: 'buzz_in', playMode: 'individual' });
  const tileId = view(state, 1).tiles[index]!.id;
  state = ok(state, host, { action: 'arena.pickTile', tileId, source: 'host' });
  for (const command of plays(tileId)) state = ok(state, player(1), command);
  const seen = view(state, 1);
  const tile = seen.tiles.find(({ id }) => id === tileId)!;
  const question = (
    <QuizArenaQuestion
      view={seen}
      selfId={uuid(1)}
      tile={tile}
      busy={false}
      status={arenaAnswerStatus(seen, tile, uuid(1), false)}
      onAction={() => {}}
    />
  );
  return { tile, question };
}

const timeUp = (tile: ProjectedArenaTile) =>
  act(() => {
    vi.advanceTimersByTime(tile.timeLimitSec * 1000 + 1_000);
  });

it('holds the ring full until the room clock is known', () => {
  vi.setSystemTime(opened + 20_000);
  const tile = {
    status: 'active',
    openedAt: opened,
    timeLimitSec: 30,
  } as ProjectedArenaTile;
  const view = render(wrap(<TimerRing tile={tile} />));
  expect(screen.getByRole('timer').getAttribute('aria-label')).toBe(
    t.time_left.replace('{seconds}', '30')
  );
  view.rerender(wrap(<TimerRing tile={tile} />, 0));
  expect(screen.getByRole('timer').getAttribute('aria-label')).toBe(
    t.time_left.replace('{seconds}', '10')
  );
});

it('asks for a late buzz turn out loud and closes the answer field', () => {
  const { tile, question } = openTile(2, (tileId) => [
    { action: 'arena.buzz', tileId },
  ]);
  render(wrap(question, 0));
  expect(screen.getByText(t.answer_status.your_turn)).toBeTruthy();
  timeUp(tile);
  expect(screen.getByText(t.answer_status.answer_aloud)).toBeTruthy();
  expect(
    (screen.getByRole('textbox') as HTMLInputElement | HTMLTextAreaElement)
      .disabled
  ).toBe(true);
});

it('keeps a bonus wager open on a buzz-in tile after the countdown', () => {
  const { tile, question } = openTile(1, () => []);
  render(wrap(question, 0));
  timeUp(tile);
  expect(screen.queryByText(t.answer_status.expired)).toBeNull();
  expect(screen.getByText(t.answer_status.wager)).toBeTruthy();
});
