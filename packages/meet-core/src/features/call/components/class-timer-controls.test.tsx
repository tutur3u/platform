// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { type CallState, INITIAL_CALL_STATE } from '../lib/call-state';
import { ClassTimerControls } from './class-timer';

const command = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  commandMeetClassTimer: command,
}));

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const NOW = '2026-12-05T02:00:00.000Z';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  cleanup();
  command.mockClear();
  vi.useRealTimers();
});

function state(
  role: CallState['classRole'],
  timer: Partial<NonNullable<CallState['classTimer']>> | null = {}
): CallState {
  return {
    ...INITIAL_CALL_STATE,
    classRole: role,
    classTimerEnabled: true,
    classTimerClockSkew: 0,
    classTimer: timer && {
      id: 'timer',
      status: 'running',
      durationMs: 300_000,
      remainingMs: 300_000,
      endsAt: '2026-12-05T02:05:00.000Z',
      updatedAt: NOW,
      ...timer,
    },
  };
}

function renderControls(value: CallState) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ClassTimerControls meetingId={meetingId} state={value} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

it('offers the 1, 3, 5 and 10 minute presets and starts the chosen one', async () => {
  renderControls(state('host', null));
  for (const minutes of [1, 3, 5, 10]) {
    const preset = screen.getByRole('button', { name: `${minutes} min` });
    fireEvent.click(preset);
    expect(preset.getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Minutes' })
        .value
    ).toBe(String(minutes));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  await settle();
  expect(command.mock.calls).toEqual([
    [meetingId, { action: 'start', durationMs: 600_000, sounds: true }],
  ]);
});

it('adds and removes a minute through the room', async () => {
  renderControls(state('host'));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 minute' }));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Remove 1 minute' }));
  await settle();
  expect(command.mock.calls).toEqual([
    [meetingId, { action: 'adjust', deltaMs: 60_000 }],
    [meetingId, { action: 'adjust', deltaMs: -60_000 }],
  ]);
});

it('keeps the last minute from being removed by accident', () => {
  renderControls(
    state('host', { endsAt: '2026-12-05T02:00:45.000Z', remainingMs: 45_000 })
  );
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Remove 1 minute' })
      .disabled
  ).toBe(true);
});

it('pauses, resumes and resets with labelled controls', async () => {
  renderControls(state('host'));
  const pause = screen.getByRole('button', { name: 'Pause' });
  expect(pause.getAttribute('aria-keyshortcuts')).toBe('Space');
  fireEvent.click(pause);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  await settle();
  const confirm = screen.getByRole('alertdialog', { name: 'Reset the timer?' });
  expect(within(confirm).getByText(/5 min for everyone/)).toBeTruthy();
  fireEvent.click(within(confirm).getByRole('button', { name: 'Reset' }));
  await settle();
  cleanup();
  renderControls(
    state('host', { status: 'paused', endsAt: undefined, remainingMs: 120_000 })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await settle();
  expect(command.mock.calls.map(([, input]) => input)).toEqual([
    { action: 'pause', durationMs: undefined },
    { action: 'start', durationMs: 300_000, sounds: true },
    { action: 'resume', durationMs: undefined },
  ]);
});

it('keeps minute, pause and reset controls with the host', () => {
  renderControls(state('cohost'));
  for (const name of ['Add 1 minute', 'Remove 1 minute', 'Pause', 'Reset'])
    expect(screen.queryByRole('button', { name })).toBeNull();
});

it('starts the next timer with the Timer sounds choice', async () => {
  renderControls(state('host', null));
  const sounds = screen.getByRole('switch', { name: 'Timer sounds' });
  expect(sounds.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(sounds);
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  await settle();
  expect(command).toHaveBeenCalledWith(meetingId, {
    action: 'start',
    durationMs: 900_000,
    sounds: false,
  });
});

it('lets the host switch sounds for the running timer', async () => {
  renderControls(state('host', { sounds: true }));
  fireEvent.click(screen.getByRole('switch', { name: 'Timer sounds' }));
  await settle();
  expect(command).toHaveBeenCalledWith(meetingId, {
    action: 'sounds',
    sounds: false,
  });
});

it('shows a co-host the running timer sounds without changing them', () => {
  renderControls(state('cohost', { sounds: false }));
  const sounds = screen.getByRole<HTMLButtonElement>('switch', {
    name: 'Timer sounds',
  });
  expect(sounds.getAttribute('aria-checked')).toBe('false');
  expect(sounds.disabled).toBe(true);
});

it('asks before stopping and does nothing when cancelled', async () => {
  renderControls(state('host'));
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await settle();
  let confirm = screen.getByRole('alertdialog', { name: 'Stop the timer?' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
  await settle();
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await settle();
  confirm = screen.getByRole('alertdialog', { name: 'Stop the timer?' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Stop' }));
  await settle();
  expect(command).toHaveBeenCalledWith(meetingId, {
    action: 'stop',
    durationMs: undefined,
  });
});
