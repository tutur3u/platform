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
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { StageJoinQr } from '../components/stage-join-qr';
import { useStageJoinQr } from '../hooks/use-stage-join-qr';
import {
  type CallState,
  INITIAL_CALL_STATE,
  reduceCallState,
} from '../lib/call-state';
import { useCallStageOverlayEntries } from './call-stage-overlay-entries';
import { layoutStageOverlay, StageOverlaySlot } from './stage-overlay-slot';

vi.mock('../prejoin/use-meet-call-ux', () => ({ useMeetCallUx: () => true }));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <svg data-testid="qr" data-value={value} />
  ),
}));

const meetingId = '00000000-0000-4000-8000-000000000001';
const copy = messages.meet.call.join_qr;
const NOW = '2026-11-29T08:00:00.000Z';
const base: MeetRoomSettings = { shareNotes: false };

function Overlay({
  state,
  onSettings,
}: {
  state: CallState;
  onSettings?: (patch: object) => void;
}) {
  // An activity is open: the overlay still shows over it.
  const qr = useStageJoinQr(state, true);
  const entries = useCallStageOverlayEntries({
    meetingId,
    state,
    qr,
    onSettings,
  });
  return (
    <>
      <StageJoinQr
        meetingId={meetingId}
        qr={qr}
        settings={state.settings}
        onSettings={onSettings}
        pinnable
      />
      <StageOverlaySlot entries={entries} />
    </>
  );
}

function show(state: CallState, onSettings?: (patch: object) => void) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Overlay state={state} onSettings={onSettings} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function withTimer(
  remainingMs: number,
  status: 'running' | 'paused' | 'ended' = 'running'
): CallState {
  return {
    ...INITIAL_CALL_STATE,
    classTimerEnabled: true,
    classTimerClockSkew: 0,
    classTimer: {
      id: 'timer',
      status,
      durationMs: 300_000,
      remainingMs,
      endsAt: new Date(Date.parse(NOW) + remainingMs).toISOString(),
      updatedAt: NOW,
    },
  };
}

/** A late joiner: the room's settings arrive with its first snapshot. */
const joined = (settings: MeetRoomSettings, receivedAt = Date.parse(NOW)) =>
  reduceCallState(
    INITIAL_CALL_STATE,
    {
      type: 'room.settings',
      settings,
      features: ['joinQr', 'joinQrPin'],
      serverNow: NOW,
    },
    receivedAt
  );

const timer = () => screen.queryByTestId('stage-overlay-timer');
const pinned = () => screen.queryByTestId('stage-overlay-join-qr');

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('layoutStageOverlay', () => {
  const entry = (id: string, placement: 'top-left' | 'top-center') => ({
    id,
    placement,
    label: id,
    node: null,
  });

  it('keeps one entry per placement and steps top corners below the timer on phones', () => {
    const placed = layoutStageOverlay([
      entry('timer', 'top-center'),
      entry('qr', 'top-left'),
      entry('other', 'top-left'),
    ]);
    expect(placed.map(({ id }) => id)).toEqual(['timer', 'qr']);
    expect(placed[1]?.className).toContain('max-sm:top-18');
    expect(
      layoutStageOverlay([entry('qr', 'top-left')])[0]?.className
    ).not.toContain('max-sm:top-18');
  });
});

describe('stage timer', () => {
  it('shows the room timer to everyone, over an open activity', () => {
    show(withTimer(300_000));
    const region = screen.getByRole('region', { name: 'Class timer' });
    expect(within(region).getByText('05:00')).toBeTruthy();
    expect(
      region.querySelector('[data-urgency]')?.getAttribute('data-urgency')
    ).toBe('calm');
    // Not a live region: the header announces changes once.
    expect(region.querySelector('[aria-live]')).toBeNull();
  });

  it('is absent without a room timer or when the room has none', () => {
    show(INITIAL_CALL_STATE);
    expect(timer()).toBeNull();
    cleanup();
    show({ ...withTimer(60_000), classTimerEnabled: false });
    expect(timer()).toBeNull();
  });

  it("counts down locally through warning and critical to Time's up", () => {
    show(withTimer(61_000));
    const urgency = () =>
      timer()?.querySelector('[data-urgency]')?.getAttribute('data-urgency');
    expect(urgency()).toBe('calm');
    act(() => vi.advanceTimersByTime(2_000));
    expect(urgency()).toBe('warning');
    act(() => vi.advanceTimersByTime(50_000));
    expect(urgency()).toBe('critical');
    act(() => vi.advanceTimersByTime(10_000));
    // The pill hands over to the one closable Time's up notice.
    expect(urgency()).toBeUndefined();
    expect(within(timer()!).getAllByText("Time's up")).toHaveLength(1);
    expect(
      timer()?.querySelector('[data-slot="stage-times-up"]')
    ).not.toBeNull();
  });

  it('shows a paused timer as paused', () => {
    show(withTimer(30_000, 'paused'));
    expect(within(timer()!).getByText('Timer paused')).toBeTruthy();
    expect(within(timer()!).getByText('00:30')).toBeTruthy();
  });
});

describe('pinned join QR', () => {
  it('shows a late joiner the pinned QR and its short link at the chosen spot', () => {
    show(
      joined({
        ...base,
        joinQrPinned: true,
        joinQrPlacement: 'top-right',
        joinQrShownAt: NOW,
      })
    );
    const region = screen.getByRole('region', { name: copy.pinned_title });
    expect(pinned()?.dataset.placement).toBe('top-right');
    expect(within(region).getByTestId('qr').dataset.value).toContain('/r/');
    expect(within(region).getByText(/^localhost(:\d+)?\/r\//)).toBeTruthy();
    // The corner chip steps aside while the QR is pinned.
    expect(screen.queryByTestId('stage-join-qr')).toBeNull();
    // Participants cannot change or unpin it.
    expect(screen.queryByRole('button', { name: copy.unpin })).toBeNull();
  });

  it('ends the pin at the room deadline, counted down on this device', () => {
    show(
      joined({
        ...base,
        joinQrPinned: true,
        joinQrAutoHide: 1,
        joinQrShownAt: NOW,
      })
    );
    expect(pinned()?.dataset.placement).toBe('bottom-right');
    expect(screen.getByText('Hides in 01:00')).toBeTruthy();
    act(() => vi.advanceTimersByTime(59_000));
    expect(pinned()).not.toBeNull();
    act(() => vi.advanceTimersByTime(1_000));
    expect(pinned()).toBeNull();
  });

  it('lets a manager unpin it with one settings change', () => {
    const onSettings = vi.fn();
    show(
      joined({ ...base, joinQrPinned: true, joinQrShownAt: NOW }),
      onSettings
    );
    fireEvent.click(screen.getByRole('button', { name: copy.unpin }));
    expect(onSettings.mock.calls).toEqual([[{ joinQrPinned: false }]]);
  });

  it('pins from the QR options with placement and a custom auto-hide', () => {
    vi.useRealTimers();
    const onSettings = vi.fn();
    show(joined({ ...base }), onSettings);
    expect(pinned()).toBeNull();
    // The popover opens from the corner chip.
    fireEvent.click(screen.getAllByRole('button', { name: copy.show })[0]!);
    fireEvent.click(screen.getByRole('button', { name: copy.options }));
    fireEvent.click(screen.getByRole('radio', { name: copy.placement_center }));
    fireEvent.click(screen.getByRole('radio', { name: copy.duration_custom }));
    const minutes = screen.getByLabelText(copy.custom_minutes);
    expect(minutes.getAttribute('placeholder')).toBe('1 to 240');
    fireEvent.change(minutes, { target: { value: '0' } });
    expect(
      screen.getByRole('button', { name: copy.pin }).hasAttribute('disabled')
    ).toBe(true);
    fireEvent.change(minutes, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: copy.pin }));
    expect(onSettings.mock.calls).toEqual([
      [
        {
          joinQrPinned: true,
          joinQrHidden: false,
          joinQrPlacement: 'center',
          joinQrAutoHide: 45,
        },
      ],
    ]);
  });
});
