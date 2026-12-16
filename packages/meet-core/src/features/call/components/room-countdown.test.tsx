// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { resolveRoomCountdownState } from '../lib/room-countdown-policy';
import { countdownState, RoomCountdown } from './room-countdown';
import { RoomTimeDetails } from './room-time-details';

vi.mock('./meeting-local-time', () => ({
  useMeetingTimeZone: () => 'Asia/Ho_Chi_Minh',
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FREE_PLAN: MeetingWorkspaceTier = {
  tier: 'FREE',
  workspaceName: 'Acme',
  features: { liveTranscription: false, mira: false, liveAssessments: true },
};

const PRO_PLAN: MeetingWorkspaceTier = {
  tier: 'PRO',
  workspaceName: 'Tuturuuu',
  features: { liveTranscription: true, mira: true, liveAssessments: true },
};

function wrap(node: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider delayDuration={0}>{node}</TooltipProvider>
    </NextIntlClientProvider>
  );
}

it('clamps the ring and remaining time at the server deadline', () => {
  expect(countdownState(10_000, 0, 2500)).toEqual({
    remaining: 7500,
    fraction: 0.75,
  });
  expect(countdownState(10_000, 0, 12_000)).toEqual({
    remaining: 0,
    fraction: 0,
  });
  expect(countdownState(10_000, 0, -500)).toEqual({
    remaining: 10_500,
    fraction: 1,
  });
});

it('shows nothing at 60:00, reveals at 59:59, and announces reveal politely', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const { container } = render(
    wrap(
      <RoomCountdown
        expiresAt="2026-09-15T11:00:00Z"
        maxRoomDurationSeconds={7200}
        plan={FREE_PLAN}
      />
    )
  );

  // An hour or more left: the bar shows nothing; Meeting info has the time.
  expect(screen.queryByRole('button')).toBeNull();
  expect(
    container.querySelector('[data-slot="room-countdown-readout"]')
  ).toBeNull();
  expect(
    container.querySelector('[data-slot="meeting-tier-badge"]')
  ).toBeNull();
  expect(
    container.querySelector('[data-slot="room-countdown-live"]')?.textContent
  ).toBe('');

  // Drop 1 second below 1 hour (59:59) -> timer appears and announces politely.
  act(() => vi.advanceTimersByTime(1000));
  const revealedButton = screen.getByRole('button', {
    name: 'Meeting ends in',
  });
  expect(revealedButton.getAttribute('data-timer-state')).toBe('visible');
  expect(revealedButton.getAttribute('data-timer-visible')).toBe('true');
  expect(revealedButton.textContent).toBe('59:59');
  expect(
    container.querySelector('[data-slot="room-countdown-live"]')?.textContent
  ).toBe('Meeting timer shown. Less than 1 hour remaining.');
});

it('shows live countdown, urgency tones, and polite 5-minute and 1-minute announcements', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const { container } = render(
    wrap(
      <RoomCountdown
        expiresAt="2026-09-15T10:06:00Z"
        maxRoomDurationSeconds={7200}
        plan={PRO_PLAN}
      />
    )
  );
  const button = screen.getByRole('button', { name: 'Meeting ends in' });
  const live = container.querySelector(
    '[data-slot="room-countdown-live"]'
  ) as HTMLElement;
  expect(live.getAttribute('aria-live')).toBe('polite');
  expect(button.getAttribute('data-urgency')).toBe('normal');
  expect(button.textContent).toBe('06:00');
  expect(container.querySelector('[role="alert"]')).toBeNull();

  // Advance to 05:00 -> warning tone + polite 5-minute announcement
  act(() => vi.advanceTimersByTime(60_000));
  expect(button.textContent).toBe('05:00');
  expect(button.getAttribute('data-urgency')).toBe('warning');
  expect(button.className).toContain('text-warning');
  expect(live.textContent).toBe('5 minutes remaining in this meeting.');

  // Advance to 01:00 -> critical tone + polite 1-minute announcement
  act(() => vi.advanceTimersByTime(240_000));
  expect(button.textContent).toBe('01:00');
  expect(button.getAttribute('data-urgency')).toBe('critical');
  expect(button.className).toContain('text-destructive');
  expect(live.textContent).toBe('1 minute remaining in this meeting.');

  // Paid PRO popover omits the Free upgrade hint
  fireEvent.click(button);
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('PRO plan');
  expect(dialog.querySelector('[data-slot="meeting-upgrade-hint"]')).toBeNull();
  expect(dialog.textContent).toMatch(/5:06|17:06/);

  // Advance to expiration
  act(() => vi.advanceTimersByTime(60_000));
  expect(button.textContent).toBe('00:00');
  expect(dialog.textContent).toContain('Meeting time limit reached');
});

it('never shows a countdown for unlimited meetings', () => {
  const { container, rerender } = render(
    wrap(<RoomCountdown plan={PRO_PLAN} />)
  );
  expect(screen.queryByRole('button')).toBeNull();
  expect(
    container.querySelector('[data-slot="room-countdown-readout"]')
  ).toBeNull();
  rerender(wrap(<RoomCountdown />));
  expect(container.innerHTML).toBe('');
});

it('lists plan, time left, limit and upgrade hint in the room time details', () => {
  const deadline = Date.parse('2026-09-15T11:00:00Z');
  const now = Date.parse('2026-09-15T10:00:00Z');
  render(
    wrap(
      <RoomTimeDetails
        deadline={deadline}
        displayState={resolveRoomCountdownState(deadline, now, now)}
        maxRoomDurationSeconds={7200}
        plan={FREE_PLAN}
      />
    )
  );
  const details = document.querySelector(
    '[data-slot="room-countdown-details"]'
  );
  expect(details?.textContent).toContain('FREE plan');
  expect(details?.textContent).toContain('Provided by workspace: Acme');
  expect(details?.textContent).toContain('1h 0m left');
  expect(details?.textContent).toContain('2 hours');
  expect(details?.textContent).toContain(
    'Upgrade your plan for longer meetings and AI features.'
  );
});

it('shows the plan and no time limit for an unlimited room', () => {
  render(
    wrap(
      <RoomTimeDetails
        deadline={Number.NaN}
        displayState={{ kind: 'unlimited' }}
        plan={PRO_PLAN}
      />
    )
  );
  const details = document.querySelector(
    '[data-slot="room-countdown-details"]'
  );
  expect(details?.textContent).toContain('PRO plan');
  expect(details?.textContent).toContain('No time limit');
  expect(details?.textContent).toContain('Unlimited');
});

it('respects reduced motion classes and supports compact header sizing', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  render(wrap(<RoomCountdown compact expiresAt="2026-09-15T10:25:00Z" />));
  const button = screen.getByRole('button', { name: 'Meeting ends in' });
  expect(button.className).toContain('text-xs');
  expect(button.className).toContain('motion-reduce:transition-none');
  expect(button.textContent).toBe('25:00');
});

it('ships every room_time translation key in both English and Vietnamese', () => {
  const enKeys = Object.keys(messages.meet.call)
    .filter((k) => k.startsWith('room_time'))
    .sort();
  const viKeys = Object.keys(viMessages.meet.call)
    .filter((k) => k.startsWith('room_time'))
    .sort();
  expect(viKeys).toEqual(enKeys);
});
