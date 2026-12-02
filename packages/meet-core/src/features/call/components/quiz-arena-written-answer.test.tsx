// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProjectedArenaTile } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { AnswerArea } from './quiz-arena-play';

afterEach(cleanup);
const t = en.meet.call.quizArena;

const tile = {
  id: 'tile',
  status: 'active',
  question: { type: 'short_answer', question: 'Name the base case' },
  myAnswer: { text: 'n = 0' },
  results: null,
  reveal: null,
} as unknown as ProjectedArenaTile;

const area = (disabled: boolean) => (
  <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <AnswerArea
      tile={tile}
      busy={false}
      disabled={disabled}
      onAction={() => {}}
    />
  </NextIntlClientProvider>
);

it('shows the sent answer, not an unsent edit, once the field closes', () => {
  const view = render(area(false));
  const field = () =>
    screen.getByRole('textbox', { name: t.your_answer }) as HTMLInputElement;
  fireEvent.change(field(), { target: { value: 'n = 1' } });
  expect(field().value).toBe('n = 1');

  view.rerender(area(true));
  expect(field().disabled).toBe(true);
  expect(field().value).toBe('n = 0');
});
