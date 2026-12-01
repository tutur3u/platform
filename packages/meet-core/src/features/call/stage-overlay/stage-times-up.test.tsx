// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { type CallState, INITIAL_CALL_STATE } from '../lib/call-state';
import { useCallStageOverlayEntries } from './call-stage-overlay-entries';
import { StageOverlaySlot } from './stage-overlay-slot';
import { TIMES_UP_AUTO_HIDE_MS } from './stage-times-up';

const command = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  commandMeetClassTimer: command,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: toastError } }));

const meetingId = '00000000-0000-4000-8000-000000000001';
const NOW = '2026-12-01T08:00:00.000Z';
const copy = messages.meet.call;
const noQr = { pinned: false, origin: null, placement: 'bottom-right' };

function Overlay({ state }: { state: CallState }) {
  const entries = useCallStageOverlayEntries({
    meetingId,
    state,
    qr: noQr as never,
  });
  return <StageOverlaySlot entries={entries} />;
}

function ended(
  role: CallState['classRole'] = 'participant',
  id = 'run-1'
): CallState {
  return {
    ...INITIAL_CALL_STATE,
    classRole: role,
    classTimerEnabled: true,
    classTimerClockSkew: 0,
    classTimer: {
      id,
      status: 'ended',
      durationMs: 600_000,
      remainingMs: 0,
      updatedAt: NOW,
    },
  };
}

function show(state: CallState) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const ui = (next: CallState) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Overlay state={next} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(ui(state));
  return { update: (next: CallState) => view.rerender(ui(next)) };
}

const notice = () =>
  document.querySelectorAll('[data-slot="stage-times-up"]').length;
const close = () =>
  screen.getByRole('button', { name: copy.class_timer_dismiss });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  command.mockClear();
  toastError.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Time's up notice", () => {
  it('names the new controls in both languages', () => {
    const vi_ = viMessages.meet.call;
    expect(copy.class_timer_add_minute).toBe('Add 1 minute');
    expect(vi_.class_timer_add_minute).toBe('Thêm 1 phút');
    expect(copy.class_timer_end).toBe('End timer');
    expect(vi_.class_timer_end).toBe('Kết thúc hẹn giờ');
    expect(vi_.class_timer_dismiss).toBe('Đóng thông báo hết giờ');
    expect(vi_.class_timer_ended_body).toBe(
      'Hẹn giờ {minutes} phút đã kết thúc.'
    );
  });

  it('shows exactly one notice with the timer length, replacing the pill', () => {
    show(ended());
    expect(notice()).toBe(1);
    expect(screen.getAllByText("Time's up")).toHaveLength(1);
    expect(screen.getByText('The 10-minute timer has ended.')).toBeTruthy();
    expect(document.querySelector('[data-slot="stage-timer"]')).toBeNull();
  });

  it('closes from its X button', () => {
    show(ended());
    expect(notice()).toBe(1);
    fireEvent.click(close());
    expect(notice()).toBe(0);
  });

  it('closes on Escape while focus rests on the page', () => {
    show(ended());
    expect(notice()).toBe(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(notice()).toBe(0);
  });

  it('closes on Escape while focus is inside it', () => {
    show(ended());
    act(() => close().focus());
    fireEvent.keyDown(close(), { key: 'Escape' });
    expect(notice()).toBe(0);
  });

  it.each([
    ['an open dialog', 'role', 'dialog'],
    ['an open alert dialog', 'role', 'alertdialog'],
    ['an open popover', 'data-radix-popper-content-wrapper', ''],
  ])('leaves Escape to %s', (_name, attribute, value) => {
    show(ended());
    const layer = document.createElement('div');
    layer.setAttribute(attribute, value);
    document.body.append(layer);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(notice()).toBe(1);
    layer.remove();
  });

  it('leaves Escape to a focused whiteboard or other control', () => {
    show(ended());
    const board = document.createElement('div');
    board.className = 'excalidraw';
    const canvas = document.createElement('textarea');
    board.append(canvas);
    document.body.append(board);
    act(() => canvas.focus());
    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(notice()).toBe(1);
    board.remove();
  });

  it('leaves Escape to full screen', () => {
    show(ended());
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => document.body,
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(notice()).toBe(1);
    Reflect.deleteProperty(document, 'fullscreenElement');
  });

  it('restarts the full countdown after a short hover', () => {
    show(ended());
    const box = document.querySelector('[data-slot="stage-times-up"]')!;
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS - 1_000));
    fireEvent.pointerOver(box);
    act(() => vi.advanceTimersByTime(500));
    fireEvent.pointerOut(box);
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS - 100));
    expect(notice()).toBe(1);
    act(() => vi.advanceTimersByTime(100));
    expect(notice()).toBe(0);
  });

  it('says when a timer command fails', async () => {
    command.mockRejectedValueOnce(new Error('offline'));
    show(ended('host'));
    fireEvent.click(screen.getByRole('button', { name: 'End timer' }));
    await act(async () => {});
    expect(toastError).toHaveBeenCalledWith(copy.class_timer_command_failed, {
      id: 'meet-times-up-failed',
    });
    expect(notice()).toBe(1);
  });

  it('hides by itself, but waits while it is hovered or focused', () => {
    show(ended());
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS - 100));
    expect(notice()).toBe(1);
    act(() => close().focus());
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS * 3));
    expect(notice()).toBe(1);
    act(() => close().blur());
    const box = document.querySelector('[data-slot="stage-times-up"]')!;
    fireEvent.pointerOver(box);
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS * 3));
    expect(notice()).toBe(1);
    fireEvent.pointerOut(box);
    act(() => vi.advanceTimersByTime(TIMES_UP_AUTO_HIDE_MS));
    expect(notice()).toBe(0);
  });

  it('gives attendees only the close button', () => {
    show(ended('participant'));
    expect(screen.queryByRole('button', { name: /Add 1 minute/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'End timer' })).toBeNull();
    expect(close()).toBeTruthy();
  });

  it('lets a co-host add a minute and only the host end the timer', async () => {
    show(ended('cohost'));
    expect(screen.queryByRole('button', { name: 'End timer' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Add 1 minute/ }));
    await act(async () => {});
    expect(command).toHaveBeenCalledWith(meetingId, {
      action: 'start',
      durationMs: 60_000,
    });
    cleanup();
    show(ended('host'));
    fireEvent.click(screen.getByRole('button', { name: 'End timer' }));
    await act(async () => {});
    expect(command).toHaveBeenLastCalledWith(meetingId, { action: 'stop' });
  });

  it('shows again for the next timer after being closed', () => {
    const view = show(ended('participant', 'run-1'));
    fireEvent.click(close());
    expect(notice()).toBe(0);
    view.update(ended('participant', 'run-1'));
    expect(notice()).toBe(0);
    view.update(ended('participant', 'run-2'));
    expect(notice()).toBe(1);
  });

  it('is absent while the timer still runs', () => {
    show({
      ...ended(),
      classTimer: {
        ...ended().classTimer!,
        status: 'running',
        remainingMs: 120_000,
        endsAt: new Date(Date.parse(NOW) + 120_000).toISOString(),
      },
    });
    expect(notice()).toBe(0);
    expect(document.querySelector('[data-slot="stage-timer"]')).not.toBeNull();
  });
});
