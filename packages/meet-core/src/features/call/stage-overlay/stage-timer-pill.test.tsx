// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ClassTimer } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import {
  CLASS_TIMER_COMPACT_KEY,
  CLASS_TIMER_SOUND_MUTE_KEY,
} from '../hooks/use-class-timer-sound-mute';
import { StageTimerPill } from './stage-timer-pill';

const command = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  commandMeetClassTimer: command,
}));

const NOW = '2026-12-05T02:00:00.000Z';
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const timer = (extra: Partial<ClassTimer> = {}): ClassTimer => ({
  id: 'run-1',
  status: 'running',
  durationMs: 300_000,
  remainingMs: 300_000,
  endsAt: '2026-12-05T02:05:00.000Z',
  updatedAt: NOW,
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  cleanup();
  command.mockClear();
  vi.useRealTimers();
  window.localStorage.clear();
});

function show(value: ClassTimer, host = false, locale: 'en' | 'vi' = 'en') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? messages : viMessages}
      >
        <StageTimerPill
          timer={value}
          hostMeetingId={host ? meetingId : undefined}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

it('lets each viewer mute the timer sounds on this device', () => {
  show(timer());
  const mute = screen.getByRole('button', { name: 'Mute timer sounds' });
  expect(mute.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(mute);
  expect(window.localStorage.getItem(CLASS_TIMER_SOUND_MUTE_KEY)).toBe('1');
  expect(
    screen
      .getByRole('button', { name: 'Unmute timer sounds' })
      .getAttribute('aria-pressed')
  ).toBe('true');
});

it('hides the mute while the host has timer sounds off', () => {
  show(timer({ sounds: false }));
  expect(screen.queryByRole('button', { name: /timer sounds/ })).toBeNull();
});

it('shrinks to a compact pill and remembers it', () => {
  show(timer());
  const pill = document.querySelector('[data-slot="stage-timer"]');
  expect(pill?.hasAttribute('data-compact')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Shrink timer' }));
  expect(pill?.getAttribute('data-compact')).toBe('true');
  expect(window.localStorage.getItem(CLASS_TIMER_COMPACT_KEY)).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Expand timer' }));
  expect(pill?.hasAttribute('data-compact')).toBe(false);
});

it('localizes the pill controls', () => {
  show(timer(), true, 'vi');
  for (const name of ['Tắt âm thanh hẹn giờ', 'Thu nhỏ hẹn giờ'])
    expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Tạm dừng/ })).toBeTruthy();
});

it('lets only the host pause from the pill or with Space', async () => {
  show(timer());
  expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
  fireEvent.keyDown(window, { code: 'Space', key: ' ' });
  await settle();
  expect(command).not.toHaveBeenCalled();
  cleanup();

  show(timer(), true);
  fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
  await settle();
  expect(command).toHaveBeenLastCalledWith(meetingId, { action: 'pause' });
  fireEvent.click(screen.getByRole('button', { name: 'Pause (Space)' }));
  await settle();
  expect(command).toHaveBeenCalledTimes(2);
});

it('resumes a paused timer with Space but leaves Space to focused controls', async () => {
  show(
    timer({ status: 'paused', endsAt: undefined, remainingMs: 60_000 }),
    true
  );
  const button = screen.getByRole('button', { name: 'Resume (Space)' });
  fireEvent.keyDown(button, { code: 'Space', key: ' ' });
  await settle();
  expect(command).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
  await settle();
  expect(command).toHaveBeenCalledWith(meetingId, { action: 'resume' });
});
