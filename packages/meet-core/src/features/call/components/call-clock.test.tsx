// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { type CallState, INITIAL_CALL_STATE } from '../lib/call-state';
import { CallClock, CallTimers } from './call-clock';

vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  getMeetAttendance: vi.fn(async () => ({ rows: [] })),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetingWorkspaceTier: vi.fn(async () => ({
    tier: 'PRO',
    workspaceName: 'Acme',
    features: { liveTranscription: true, mira: true, liveAssessments: true },
  })),
}));
vi.mock('./meeting-local-time', () => ({
  useMeetingTimeZone: () => 'Asia/Ho_Chi_Minh',
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const PRO_PLAN: MeetingWorkspaceTier = {
  tier: 'PRO',
  workspaceName: 'Acme',
  features: { liveTranscription: true, mira: true, liveAssessments: true },
};

function renderClock(state: CallState) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const tree = (next: CallState) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider>
          <CallClock
            meetingId="5e5217de-9bb3-4e20-8d99-526ad3e7e34f"
            state={next}
          />
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(tree(state));
  return { ...view, update: (next: CallState) => view.rerender(tree(next)) };
}

const NOW = '2026-09-15T10:00:00.000Z';

function running(role: CallState['classRole']): CallState {
  return {
    ...INITIAL_CALL_STATE,
    classRole: role,
    classAttendanceEnabled: true,
    classTimerEnabled: true,
    classTimerClockSkew: 0,
    role: role === 'host' ? 'host' : 'speaker',
    classTimer: {
      id: 'timer',
      status: 'running',
      durationMs: 300_000,
      remainingMs: 300_000,
      endsAt: '2026-09-15T10:05:00.000Z',
      updatedAt: NOW,
    },
  };
}

it('shows everyone a read-only synced timer chip in the header placement', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  for (const role of ['host', 'participant'] as const) {
    const { container } = renderClock(running(role));
    const chip = screen.getByTitle('Timer · 05:00 left');
    expect(chip.textContent).toBe('Timer: 05:00');
    expect(chip.getAttribute('aria-live')).toBeNull();
    // A timer already running on join is not re-announced.
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('button', { name: /Timer/ })).toBeNull();
    expect(container.querySelector('audio, video')).toBeNull();
    cleanup();
  }
});

it('announces each timer change in one always-mounted polite status', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  const idle = { ...running('host'), classTimer: null };
  const view = renderClock(idle);
  const status = screen.getByRole('status');
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.textContent).toBe('');
  expect(screen.queryByTitle('Timer · 05:00 left')).toBeNull();
  view.update(running('host'));
  expect(screen.getByRole('status')).toBe(status);
  expect(status.textContent).toBe('Timer started');
  view.update({
    ...running('host'),
    classTimer: { ...running('host').classTimer!, status: 'paused' },
  });
  expect(status.textContent).toBe('Timer paused');
  view.update({
    ...running('host'),
    classTimer: {
      ...running('host').classTimer!,
      status: 'ended',
      remainingMs: 0,
      endsAt: undefined,
    },
  });
  expect(status.textContent).toBe("Time's up");
  // The stage shows the one Time's up notice; the chip steps aside.
  expect(screen.queryByTitle(/^Timer ·/)).toBeNull();
  expect(
    view.container.querySelector('[data-slot="class-timer-chip"]')
  ).toBeNull();
  expect(view.container.querySelector('audio, video')).toBeNull();
  view.update(idle);
  expect(status.textContent).toBe('Timer stopped');
  expect(screen.getAllByRole('status')).toHaveLength(1);
});

it('offers attendance only to the host and a co-host', () => {
  renderClock({
    ...INITIAL_CALL_STATE,
    classRole: 'participant',
    classAttendanceEnabled: true,
  });
  expect(screen.queryByRole('button', { name: 'Attendance' })).toBeNull();
  cleanup();
  renderClock({
    ...INITIAL_CALL_STATE,
    classRole: 'cohost',
    classAttendanceEnabled: true,
  });
  expect(
    (screen.getByRole('button', { name: 'Attendance' }) as HTMLButtonElement)
      .disabled
  ).toBe(false);
});

it('hides the timer and attendance while the server switches are off', () => {
  renderClock({
    ...running('host'),
    classAttendanceEnabled: false,
    classTimerEnabled: false,
  });
  expect(screen.queryByTitle('Timer · 05:00 left')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');
  expect(screen.queryByRole('button', { name: 'Attendance' })).toBeNull();
});

it('hides the header timers from lg up, where the call bar shows them', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  renderClock(running('participant'));
  const chip = screen.getByTitle('Timer · 05:00 left');
  const placement = chip.closest('.lg\\:hidden');
  expect(placement).not.toBeNull();
  expect(placement?.querySelector('[role=status]')).not.toBeNull();
  expect(
    placement?.querySelector('[data-slot="call-timers-pill"]')?.className
  ).toContain('h-11');
  expect(
    placement?.querySelector('[data-slot="meeting-tier-badge"]')
  ).toBeNull();
});

it('keeps the tier badge out of the dock chrome and surfaces it only inside the timer popover', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  const state: CallState = {
    ...running('host'),
    roomExpiresAt: '2026-09-15T10:42:00.000Z',
    maxRoomDurationSeconds: 86_400,
  };
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider>
          <CallTimers align="start" plan={PRO_PLAN} state={state} />
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const pill = container.querySelector('[data-slot="call-timers-pill"]');
  expect(pill).not.toBeNull();
  expect(pill?.className).toContain('h-11');
  expect(pill?.className).toContain('rounded-full');
  expect(
    container.querySelector('[data-slot="room-countdown"]')?.textContent
  ).toBe('42:00');
  expect(
    container.querySelector('[data-slot="timers-divider"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-slot="class-timer-chip"]')
  ).not.toBeNull();
  // Standalone tier badge is removed from the meeting chrome.
  expect(
    container.querySelector('[data-slot="meeting-tier-badge"]')
  ).toBeNull();

  // Opening the timer popover shows the tier badge and limit.
  const trigger = screen.getByRole('button', { name: 'Meeting ends in' });
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('PRO plan');
  expect(dialog.textContent).toContain('1 day');
});

it('hides the room countdown at >= 1h while keeping the subtle clock affordance', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  const state: CallState = {
    ...INITIAL_CALL_STATE,
    roomExpiresAt: '2026-09-15T11:30:00.000Z',
    maxRoomDurationSeconds: 7200,
  };
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider>
          <CallTimers align="start" plan={PRO_PLAN} state={state} />
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const trigger = container.querySelector('[data-slot="room-countdown"]');
  expect(trigger?.getAttribute('data-timer-visible')).toBe('false');
  expect(trigger?.textContent).toBe('');
  expect(container.querySelector('[data-slot="timers-divider"]')).toBeNull();
  expect(
    container.querySelector('[data-slot="meeting-tier-badge"]')
  ).toBeNull();
});

it('drops the class-timer divider when the timer has ended and its chip steps aside', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  const state: CallState = {
    ...running('host'),
    roomExpiresAt: '2026-09-15T10:42:00.000Z',
    classTimer: {
      ...running('host').classTimer!,
      status: 'ended',
      remainingMs: 0,
      endsAt: undefined,
    },
  };
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider>
          <CallTimers align="start" plan={PRO_PLAN} state={state} />
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  expect(container.querySelector('[data-slot="class-timer-chip"]')).toBeNull();
  expect(container.querySelector('[data-slot="timers-divider"]')).toBeNull();
});
