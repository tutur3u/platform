// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MeetAiSession } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { NotesHostActions } from './notes-host-actions';

afterEach(cleanup);

const session = (id: string, notes_status: string, ended = true) =>
  ({
    id,
    notes_status,
    ended_at: ended ? '2026-12-03T10:00:00Z' : null,
    notes_started_at: null,
  }) as unknown as MeetAiSession;

function renderActions(
  sessions: MeetAiSession[],
  onFinish = vi.fn(async (_id: string) => undefined)
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NotesHostActions
        sessions={sessions}
        busy={false}
        onFinish={onFinish}
        onError={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  return onFinish;
}

const retry = () =>
  screen.queryAllByRole('button', { name: messages.meet.ai.retry_notes });

it('shows a single Generate missing notes action for several sessions without notes', async () => {
  const onFinish = renderActions([
    session('first', 'failed'),
    session('second', 'pending'),
    session('done', 'completed'),
  ]);
  expect(retry()).toHaveLength(1);
  fireEvent.click(retry()[0] as HTMLElement);
  await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(2));
  expect(onFinish.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
});

it('offers no retry when every ended session has notes, and keeps Finish for the live one', () => {
  renderActions([
    session('done', 'completed'),
    session('live', 'pending', false),
  ]);
  expect(retry()).toHaveLength(0);
  expect(
    screen.getByRole('button', { name: messages.meet.ai.finish })
  ).toBeTruthy();
});
