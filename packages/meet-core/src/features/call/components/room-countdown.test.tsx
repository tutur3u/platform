// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { countdownState, RoomCountdown } from './room-countdown';

vi.mock('./meeting-local-time', () => ({
  useMeetingTimeZone: () => 'Asia/Ho_Chi_Minh',
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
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
it('shows a live countdown readout and exposes the localized deadline on click', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const { container } = render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown expiresAt="2026-09-15T10:02:00Z" />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const button = screen.getByRole('button', { name: 'Meeting ends in' });
  expect(button.textContent).toBe('02:00');
  expect(container.querySelector('[role="alert"]')).toBeNull();
  act(() => vi.advanceTimersByTime(90_000));
  expect(button.textContent).toBe('00:30');
  expect(
    container
      .querySelector('[stroke-dashoffset]')
      ?.getAttribute('stroke-dashoffset')
  ).toBe('75');
  fireEvent.click(button);
  expect(screen.getByRole('dialog').textContent).toContain(
    'Meeting ends in 30s'
  );
  expect(screen.getByRole('dialog').textContent).toMatch(/5:02|17:02/);
  expect(button.getAttribute('aria-label')).toBe('Meeting ends in');
  act(() => vi.advanceTimersByTime(30_000));
  expect(button.textContent).toBe('00:00');
  expect(screen.getByRole('dialog').textContent).toContain(
    'Meeting time limit reached'
  );
});

it('applies normal, warning (<=5m), and critical (<=1m) urgency tones', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const { rerender } = render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown expiresAt="2026-09-15T10:10:00Z" />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const button = screen.getByRole('button', { name: 'Meeting ends in' });
  expect(button.getAttribute('data-urgency')).toBe('normal');
  expect(button.className).toContain('text-foreground');

  rerender(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown expiresAt="2026-09-15T10:04:00Z" />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  expect(button.getAttribute('data-urgency')).toBe('warning');
  expect(button.className).toContain('text-dynamic-orange');
  expect(button.className).not.toContain('text-dynamic-red');

  rerender(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown expiresAt="2026-09-15T10:00:45Z" />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  expect(button.getAttribute('data-urgency')).toBe('critical');
  expect(button.className).toContain('text-dynamic-red');
});

it('supports compact header sizing and returns null when expiresAt is absent', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const { container, rerender } = render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown expiresAt="2026-09-15T10:25:00Z" compact />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const button = screen.getByRole('button', { name: 'Meeting ends in' });
  expect(button.className).toContain('text-xs');
  expect(button.textContent).toBe('25:00');

  rerender(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TooltipProvider>
        <RoomCountdown />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  expect(container.innerHTML).toBe('');
});
it('keeps the phone header to the ring until the last hour', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));
  const readout = (expiresAt: string) => {
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TooltipProvider>
          <RoomCountdown compact expiresAt={expiresAt} />
        </TooltipProvider>
      </NextIntlClientProvider>
    );
    const button = screen.getByRole('button', { name: 'Meeting ends in' });
    const time = button.querySelector('span:last-child') as HTMLElement;
    cleanup();
    return time;
  };
  // Hours away, phones show the ring alone so the meeting title has room.
  expect(readout('2026-09-16T09:59:00Z').className).toContain('max-sm:hidden');
  // In the last hour the time reads on every screen.
  expect(readout('2026-09-15T10:45:00Z').className).not.toContain(
    'max-sm:hidden'
  );
});
