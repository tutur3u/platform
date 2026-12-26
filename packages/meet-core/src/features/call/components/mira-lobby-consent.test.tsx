// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';

const f = vi.hoisted(() => ({
  forget: vi.fn(),
  read: vi.fn(),
  choose: vi.fn(),
  transcript: vi.fn(),
  transcriptRead: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  readRoomMiraConsent: f.read,
  setRoomMiraChoice: f.choose,
  setMeetTranscriptChoice: f.transcript,
  readMeetTranscriptConsent: f.transcriptRead,
  acceptRoomMira: vi.fn(),
  turnOffRoomMira: vi.fn(),
  reportRoomMiraMinor: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  forgetMeetCallGuest: f.forget,
}));

vi.mock('./guest-lobby-upgrade', () => ({ GuestLobbyUpgrade: () => null }));

import {
  forgetMiraJoinChoice,
  MIRA_GUEST_PAGE,
  peekMiraJoinChoice,
  rememberMiraJoinChoice,
} from '../../live-assistant/mira-join-choice';
import { useCallLeave } from '../hooks/use-call-leave';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { ConnectedLobby } from './call-lobby';
import { CallPanelOwnerContext } from './resizable-call-panel';
import { leaveCall } from './leave-call';
import { RoomMiraNotice } from './room-mira-notice';

const m = en.meet.mira_consent;
const accepted = {
  available: true,
  version: 'v',
  acceptance: {
    revision: 2,
    acceptorName: 'Lan',
    capabilities: ['chat'],
    acceptedAt: 0,
  },
  choice: null,
  lastChoice: null,
  pausing: false,
  ready: false,
  canAccept: false,
  status: { active: true, included: 0, admitted: 2 },
  boxTickedByDefault: true,
};
const room = {
  connectionStatus: 'open',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  state: { ...INITIAL_CALL_STATE, admission: 'admitted', role: 'speaker' },
  getSelectedDevices: () => ({ audio: '', video: '', microphoneRevision: 0 }),
  setDisplayName: vi.fn(),
  selectDevice: vi.fn(async () => undefined),
  adoptPreview: vi.fn(async () => undefined),
  toggleMicrophone: vi.fn(async () => undefined),
  toggleCamera: vi.fn(async () => undefined),
} as unknown as MeetRoomController;

let client: QueryClient;
/** Who uses the tab now; a guest has an id too, but no account. */
let person: { id?: string; guest?: boolean };
function wrap(child: ReactNode) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <CallPanelOwnerContext.Provider value={person.id}>
          {child}
        </CallPanelOwnerContext.Provider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
function showLobby(onJoined = vi.fn(), controller: MeetRoomController = room) {
  render(
    wrap(
      <ConnectedLobby
        canReadWorkspace={false}
        guestRequest={person.guest}
        defaultDisplayName="Guest"
        joined={false}
        meetingName="Room"
        onJoined={onJoined}
        onLeave={vi.fn()}
        onOutputDeviceChange={vi.fn()}
        onRetry={vi.fn()}
        outputDeviceId=""
        participants={[]}
        prepareJoin={() => false}
        room={controller}
        runMediaAction={(action) => action()}
        miraMeetingId="room"
      />
    )
  );
  return onJoined;
}
const showCall = () => render(wrap(<RoomMiraNotice meetingId="room" />));

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  forgetMiraJoinChoice('room');
  person = { id: 'lan' };
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  f.read.mockResolvedValue(accepted);
  f.transcript.mockResolvedValue({});
  // The meeting's notice is known: no live transcript, the room-capture one.
  f.transcriptRead.mockResolvedValue({ available: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps a guest-page untick unticked in the lobby and records off after admission', async () => {
  // The guest page unticked the box.
  person = { id: 'guest-1', guest: true };
  rememberMiraJoinChoice('room', {
    ticked: false,
    touched: true,
    owner: MIRA_GUEST_PAGE,
    textHash: 'c'.repeat(64),
    locale: 'en',
    seenRevision: 2,
  });
  showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() =>
    expect(peekMiraJoinChoice('room')?.textHash).not.toBe('c'.repeat(64))
  );
  expect(peekMiraJoinChoice('room')?.ticked).toBe(false);
  // The acceptance open on the lobby is the one the Join state applies to.
  expect(peekMiraJoinChoice('room')?.seenRevision).toBe(2);
  cleanup();

  f.choose.mockResolvedValue({ ...accepted, choice: 'off' });
  showCall();
  await waitFor(() =>
    expect(f.choose).toHaveBeenCalledWith(
      'room',
      expect.objectContaining({
        choice: 'off',
        source: 'join',
        acceptanceRevision: 2,
        expectedActorId: 'guest-1',
      })
    )
  );
  // Off declines the transcript in the room; no Allow is ever sent.
  expect(f.transcript).not.toHaveBeenCalled();
});

it('still joins when the box cannot be remembered, and leaves the participant off', async () => {
  // No evidence hash can be made, so nothing is remembered for the call.
  vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(new Error('no crypto'));
  const onJoined = showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  // Unticked and ticked again: the tick is the person's own answer.
  fireEvent.click(box);
  fireEvent.click(box);
  expect(box.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() => expect(onJoined).toHaveBeenCalledOnce());
  cleanup();

  showCall();
  // Nothing is recorded for them; the call asks them to confirm instead.
  expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
  expect(f.choose).not.toHaveBeenCalled();
  expect(f.transcript).not.toHaveBeenCalled();
});

it.each([false, true])(
  'records nothing for an untouched lobby box and asks in the call (starts ticked: %s)',
  async (boxTickedByDefault) => {
    f.read.mockResolvedValue({ ...accepted, boxTickedByDefault });
    const onJoined = showLobby();
    const box = await screen.findByRole('checkbox', { name: m.box_label });
    expect(box.getAttribute('aria-checked')).toBe(String(boxTickedByDefault));
    fireEvent.click(
      screen.getByRole('button', { name: en.meet.call.join_now })
    );
    await waitFor(() => expect(onJoined).toHaveBeenCalledOnce());
    cleanup();

    showCall();
    expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(f.choose).not.toHaveBeenCalled();
    expect(f.transcript).not.toHaveBeenCalled();
  }
);

it("turns Mira on from the person's own lobby tick, without asking again", async () => {
  f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
  showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() =>
    expect(peekMiraJoinChoice('room')).toMatchObject({
      ticked: true,
      touched: true,
      seenRevision: 2,
    })
  );
  cleanup();

  const on = {
    ...accepted,
    boxTickedByDefault: false,
    choice: 'on',
    ready: true,
  };
  f.choose.mockImplementation(async () => {
    f.read.mockResolvedValue(on);
    return on;
  });
  showCall();
  await waitFor(() =>
    expect(f.choose).toHaveBeenCalledWith(
      'room',
      expect.objectContaining({
        choice: 'on',
        source: 'join',
        acceptanceRevision: 2,
        expectedActorId: 'lan',
      })
    )
  );
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: m.confirm })).toBeNull()
  );
  expect(f.choose).toHaveBeenCalledTimes(1);
});

it('counts a guest-page tick in the lobby without a second tick', async () => {
  person = { id: 'guest-1', guest: true };
  rememberMiraJoinChoice('room', {
    ticked: true,
    touched: true,
    owner: MIRA_GUEST_PAGE,
    textHash: 'c'.repeat(64),
    locale: 'en',
    seenRevision: 0,
  });
  f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
  showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  // The lobby showed the open acceptance beside their tick.
  await waitFor(() =>
    expect(peekMiraJoinChoice('room')).toMatchObject({
      ticked: true,
      touched: true,
      seenRevision: 2,
    })
  );
});

it.each(['the lobby', 'the call'])(
  'asks the next person under the same guest id after a guest leaves %s',
  async (place) => {
    person = { id: 'guest-1', guest: true };
    f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
    showLobby();
    fireEvent.click(await screen.findByRole('checkbox', { name: m.box_label }));
    fireEvent.click(
      screen.getByRole('button', { name: en.meet.call.join_now })
    );
    await waitFor(() =>
      expect(peekMiraJoinChoice('room')).toMatchObject({ ticked: true })
    );
    if (place === 'the lobby')
      fireEvent.click(screen.getByRole('button', { name: en.meet.call.leave }));
    else
      await leaveCall(
        {
          endCapture: () => undefined,
          drainRoom: async () => undefined,
          drainSelf: null,
          disconnect: () => undefined,
          onDisconnected: () => undefined,
          finish: async () => undefined,
          stopRecording: async () => undefined,
          guestMeetingId: 'room',
        },
        (key) => key
      );
    cleanup();

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    showLobby();
    const box = await screen.findByRole('checkbox', { name: m.box_label });
    expect(box.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(
      screen.getByRole('button', { name: en.meet.call.join_now })
    );
    cleanup();
    showCall();
    expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(f.choose).not.toHaveBeenCalled();
  }
);

it("never records one guest's off for the next guest in the tab", async () => {
  person = { id: 'guest-1', guest: true };
  // With the session over, the server gives the next person a new guest id.
  f.forget.mockImplementation(async () => {
    person = { id: 'guest-2', guest: true };
    return { ok: true };
  });
  f.choose.mockResolvedValue({ ...accepted, choice: 'off' });
  f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
  showLobby();
  const own = await screen.findByRole('checkbox', { name: m.box_label });
  fireEvent.click(own);
  fireEvent.click(own);
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() =>
    expect(peekMiraJoinChoice('room')).toMatchObject({
      ticked: false,
      touched: true,
    })
  );
  cleanup();
  const { result } = renderHook(() =>
    useCallLeave({
      state: { ...INITIAL_CALL_STATE, admission: 'waiting' },
      canManage: false,
      guestMeetingId: 'room',
      steps: () => ({
        endCapture: () => undefined,
        drainRoom: async () => undefined,
        drainSelf: null,
        disconnect: () => undefined,
        onDisconnected: () => undefined,
        finish: async () => undefined,
        stopRecording: async () => undefined,
      }),
      onStart: () => undefined,
      onGuestExit: () => undefined,
      t: (key) => key,
    })
  );
  await act(async () => result.current.leaveLobby());
  cleanup();

  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onJoined = showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() => expect(onJoined).toHaveBeenCalledOnce());
  cleanup();
  showCall();
  expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(f.choose).not.toHaveBeenCalled();
});

it("never gives a guest-page tick read by one guest's lobby to another guest", async () => {
  rememberMiraJoinChoice('room', {
    ticked: true,
    touched: true,
    owner: MIRA_GUEST_PAGE,
    textHash: 'c'.repeat(64),
    locale: 'en',
    seenRevision: 2,
  });
  f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
  for (const [id, ticked] of [
    ['guest-1', 'true'],
    ['guest-2', 'false'],
  ]) {
    person = { id, guest: true };
    showLobby();
    const box = await screen.findByRole('checkbox', { name: m.box_label });
    expect(box.getAttribute('aria-checked')).toBe(ticked);
    // The tab moves on without a Join or a Leave.
    cleanup();
  }
});

it.each([
  ['another person', { id: 'minh' }],
  ['an unknown person', {}],
])(
  "never gives one person's tick to %s who joins in the same tab",
  async (_, second) => {
    f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: false });
    showLobby();
    fireEvent.click(await screen.findByRole('checkbox', { name: m.box_label }));
    fireEvent.click(
      screen.getByRole('button', { name: en.meet.call.join_now })
    );
    await waitFor(() =>
      expect(peekMiraJoinChoice('room')).toMatchObject({ ticked: true })
    );
    cleanup();

    // Lan never got in. Someone else opens the same meeting in this tab, and
    // even a workspace that ticks by default shows them an empty box.
    person = second;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    f.read.mockResolvedValue({ ...accepted, boxTickedByDefault: true });
    const onJoined = showLobby();
    const box = await screen.findByRole('checkbox', { name: m.box_label });
    expect(box.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(
      screen.getByRole('button', { name: en.meet.call.join_now })
    );
    await waitFor(() => expect(onJoined).toHaveBeenCalledOnce());
    cleanup();

    showCall();
    expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(f.choose).not.toHaveBeenCalled();
    expect(f.transcript).not.toHaveBeenCalled();
  }
);

it('starts empty for an unknown person and keeps not even their own tick', async () => {
  person = {};
  const onJoined = showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.join_now }));
  await waitFor(() => expect(onJoined).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(peekMiraJoinChoice('room')).toBeNull();
});

it("records nothing in a call for a tick another person's join left behind", async () => {
  rememberMiraJoinChoice('room', {
    ticked: true,
    touched: true,
    owner: 'lan',
    textHash: 'c'.repeat(64),
    locale: 'en',
    seenRevision: 2,
  });
  person = { id: 'minh' };
  showCall();
  expect(await screen.findByRole('button', { name: m.confirm })).toBeTruthy();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(f.choose).not.toHaveBeenCalled();
});

it('seeds the lobby box once, so a changed default never overwrites the participant', async () => {
  showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(box);
  expect(box.getAttribute('aria-checked')).toBe('false');
  for (const boxTickedByDefault of [false, true]) {
    f.read.mockResolvedValue({ ...accepted, boxTickedByDefault });
    await client.invalidateQueries();
    await waitFor(() => expect(f.read).toHaveBeenCalled());
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(
    screen
      .getByRole('checkbox', { name: m.box_label })
      .getAttribute('aria-checked')
  ).toBe('false');
});

const outside = (over: Record<string, unknown> = {}) => ({
  available: false,
  joinDefault: true,
  joinRevision: 0,
  ...over,
});
const waitingRoom = {
  ...room,
  state: { ...room.state, admission: 'waiting' },
} as unknown as MeetRoomController;

it('tells someone outside the room that Mira is on, without naming anyone', async () => {
  f.read.mockResolvedValue(outside({ joinRevision: 2 }));
  showLobby();
  expect(await screen.findByText(m.lobby_notice)).toBeTruthy();
  // The acceptor is named by the indicator once the person is admitted.
  expect(screen.queryByText(/Lan/)).toBeNull();
  expect(
    await screen.findByRole('checkbox', { name: m.box_label })
  ).toBeTruthy();
});

it('shows no Mira notice while no acceptance is open', async () => {
  f.read.mockResolvedValue(outside({ joinRevision: 0 }));
  showLobby();
  await screen.findByRole('checkbox', { name: m.box_label });
  expect(screen.queryByText(m.lobby_notice)).toBeNull();
});

it('shows the notice in the waiting room and learns of a later acceptance', async () => {
  f.read.mockResolvedValue(outside({ joinRevision: 0 }));
  showLobby(vi.fn(), waitingRoom);
  await screen.findByRole('checkbox', { name: m.box_label });
  expect(screen.queryByText(m.lobby_notice)).toBeNull();
  // The host turns Mira on while this person waits; the next read shows it.
  f.read.mockResolvedValue(outside({ joinRevision: 5 }));
  await client.invalidateQueries();
  expect(await screen.findByText(m.lobby_notice)).toBeTruthy();
});

it('refreshes only while Mira is offered and the caller is outside', async () => {
  f.read.mockResolvedValue(outside({ joinRevision: 1 }));
  showLobby();
  await screen.findByText(m.lobby_notice);
  const query = client.getQueryCache().getAll()[0]!;
  const interval = (
    query.observers[0]!.options as {
      refetchInterval: (q: unknown) => number | false;
    }
  ).refetchInterval;
  const read = (data: unknown) => interval({ state: { data } });
  expect(read(outside())).toBe(20_000);
  // Mira unavailable here, or the caller already admitted: no polling.
  expect(read({ available: false })).toBe(false);
  expect(read(accepted)).toBe(false);
});

it('starts the lobby box unticked for someone whose own last choice here was off', async () => {
  f.read.mockResolvedValue(outside({ joinRevision: 2, joinLastChoice: 'off' }));
  showLobby();
  const box = await screen.findByRole('checkbox', { name: m.box_label });
  expect(box.getAttribute('aria-checked')).toBe('false');
});

it('keeps the off over a remembered ticked Join state, and ticks otherwise', async () => {
  rememberMiraJoinChoice('room', {
    ticked: true,
    textHash: 'c'.repeat(64),
    locale: 'en',
    seenRevision: 2,
  });
  f.read.mockResolvedValue(outside({ joinRevision: 2, joinLastChoice: 'off' }));
  showLobby();
  const off = await screen.findByRole('checkbox', { name: m.box_label });
  expect(off.getAttribute('aria-checked')).toBe('false');
  cleanup();
  forgetMiraJoinChoice('room');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  f.read.mockResolvedValue(outside({ joinRevision: 2, joinLastChoice: 'on' }));
  showLobby();
  const on = await screen.findByRole('checkbox', { name: m.box_label });
  expect(on.getAttribute('aria-checked')).toBe('true');
});
