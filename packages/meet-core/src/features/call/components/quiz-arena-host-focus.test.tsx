// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import {
  arena,
  host,
  ok,
  setup,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import type { QuizArenaFullView } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { QuizArenaGame } from './quiz-arena-game';

afterEach(cleanup);
const t = en.meet.call.quizArena;
const client = new QueryClient();

function game(full: QuizArenaFullView) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <QuizArenaGame
          view={full}
          accountId="host"
          meetingId="m"
          guest={false}
          busy={false}
          building={false}
          onAction={() => {}}
          onNewBoard={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('keeps a half-typed point adjustment while a pick moves the host controls', () => {
  const state = setup({ answerMode: 'all_answer', playMode: 'individual' });
  const [tile] = arena(state).tiles;
  const screenView = render(game(view(state, 0, true)));
  const custom = () =>
    screen.getByRole('textbox', { name: t.custom_points }) as HTMLInputElement;
  fireEvent.change(custom(), { target: { value: '50' } });

  const picked = ok(state, host, {
    action: 'arena.pickTile',
    tileId: tile!.id,
    source: 'host',
  });
  screenView.rerender(game(view(picked, 0, true)));
  // The controls moved above the folded board and kept their state.
  expect(
    screen.getByRole('button', { name: new RegExp(t.board) })
  ).toBeTruthy();
  expect(custom().value).toBe('50');
});
