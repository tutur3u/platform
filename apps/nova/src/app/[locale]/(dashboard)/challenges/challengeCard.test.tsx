import { act, cleanup, render } from '@testing-library/react';
import type { NovaExtendedChallenge } from '@tuturuuu/types';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import ChallengeCard from './challengeCard';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/lib/mounted-api', () => ({ mountedFetch: mocks.fetch }));
vi.mock('@tuturuuu/ui/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mocks.refresh }),
}));
vi.mock('./confirmDialog', () => ({ ConfirmDialog: () => null }));
vi.mock('./editChallengeDialog', () => ({ default: () => null }));

const now = new Date('2026-12-01T10:00:00.000Z');

/** A one-minute session that started at `start_time`. */
function card(session: { id: string; start_time: string }) {
  const challenge = {
    close_at: null,
    daily_sessions: 1,
    description: 'Write a prompt',
    duration: 60,
    enabled: true,
    id: 'challenge',
    lastSession: { ...session, status: 'IN_PROGRESS' },
    max_attempts: 3,
    max_daily_attempts: 3,
    open_at: null,
    previewable_at: null,
    title: 'Prompt challenge',
    total_sessions: 1,
  } as unknown as NovaExtendedChallenge;

  return (
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ChallengeCard canManage={false} challenge={challenge} isAdmin={false} />
    </NextIntlClientProvider>
  );
}

const firstSession = { id: 'first', start_time: now.toISOString() };

const advance = (seconds: number) =>
  act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([200, 409])(
  'ends the session once and refreshes without an error on %i',
  async (status) => {
    mocks.fetch.mockImplementation(async () => new Response('{}', { status }));
    const { rerender } = render(card(firstSession));

    await advance(59);
    expect(mocks.fetch).not.toHaveBeenCalled();

    await advance(5);
    rerender(card(firstSession));
    await advance(5);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/v1/sessions/first',
      expect.objectContaining({
        body: JSON.stringify({
          endTime: '2026-12-01T10:01:00.000Z',
          status: 'ENDED',
        }),
        method: 'PUT',
      })
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.toast).not.toHaveBeenCalled();
  }
);

it.each([
  {
    answer: async () => new Response('{}', { status: 500 }),
    failure: 'the server refuses',
  },
  {
    answer: async () => {
      throw new TypeError('offline');
    },
    failure: 'the network fails',
  },
])('shows one error when $failure', async ({ answer }) => {
  mocks.fetch.mockImplementation(answer);
  const { rerender } = render(card(firstSession));

  await advance(65);
  rerender(card(firstSession));
  await advance(5);

  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect(mocks.toast.mock.calls).toEqual([
    [
      {
        description: en.common['500-msg'],
        title: en.common.error,
        variant: 'destructive',
      },
    ],
  ]);
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it('counts down again for a new target time', async () => {
  mocks.fetch.mockImplementation(async () => new Response('{}'));
  const { rerender } = render(card(firstSession));
  await advance(65);
  expect(mocks.fetch).toHaveBeenCalledTimes(1);

  rerender(card({ id: 'second', start_time: new Date().toISOString() }));
  await advance(59);
  expect(mocks.fetch).toHaveBeenCalledTimes(1);

  await advance(5);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  expect(mocks.fetch.mock.calls[1]?.[0]).toBe('/api/v1/sessions/second');
});
