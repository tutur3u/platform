import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  EMPTY_LIVE_ACTIVITIES_MINE,
  EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
  type LiveActivitiesHost,
  type LiveActivitiesMine,
  type LiveActivitiesSnapshot,
  type LiveActivityCommand,
  type MeetRealtimeClientMessage,
} from '@tuturuuu/realtime/meet';
import { act, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentType } from 'react';
import { vi } from 'vitest';
import messages from '../../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../context';
import { handleLiveActivitiesTransport } from './activities-handler';
import {
  closeLiveActivitiesRoom,
  liveActivitiesRoom,
} from './activities-store';
import type { MeetToolPanelProps } from './meet-tool';

/** Shared setup for the activity panel tests: a real room store, no socket. */
export const MEETING_ID = 'activity-panel-test';
export const SELF = '11111111-1111-4111-8111-111111111111';
/** This person's other device, under which the room may store their answers. */
export const SELF_OTHER_DEVICE = '33333333-3333-4333-8333-333333333333';
export const ANA = '22222222-2222-4222-8222-222222222222';
export const strings = messages.meet.call.live_activities;

export const EMPTY_HOST: LiveActivitiesHost = {
  assessment: { responses: [], answers: {} },
  flashcards: { cards: [], progress: [] },
  game: { rounds: [] },
  icebreaker: { hidden: [] },
};

const socket = vi.fn<(message: MeetRealtimeClientMessage) => boolean>(
  () => true
);

/** The commands the panel sent to the room, oldest first. */
export function sent(): LiveActivityCommand[] {
  return socket.mock.calls.flatMap(([message]) =>
    message.type === 'activity.command' ? [message.command] : []
  );
}

export function lastRequestId() {
  const message = socket.mock.calls.at(-1)?.[0];
  return message && 'requestId' in message ? message.requestId : undefined;
}

/** The id of the read the store last sent, which its answer has to carry. */
function readId() {
  for (const [message] of [...socket.mock.calls].reverse())
    if (message.type === 'activity.read') return message.requestId;
  return undefined;
}

/**
 * Puts the room in a state as its messages would, for one viewer. The snapshot
 * answers the store's read, so the panel may send commands afterwards.
 */
export function room(state: {
  manager?: boolean;
  snapshot?: Partial<LiveActivitiesSnapshot>;
  mine?: Partial<LiveActivitiesMine>;
  host?: Partial<LiveActivitiesHost>;
}) {
  const store = liveActivitiesRoom(MEETING_ID);
  act(() => {
    if (state.manager !== undefined) store.setManager(state.manager);
    store.receive({
      type: 'activity.snapshot',
      snapshot: { ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT, ...state.snapshot },
      requestId: readId(),
    });
    store.receive({
      type: 'activity.mine',
      mine: { ...EMPTY_LIVE_ACTIVITIES_MINE, ...state.mine },
    });
    if (state.host)
      store.receive({
        type: 'activity.host',
        host: { ...EMPTY_HOST, ...state.host },
      });
  });
  return store;
}

/**
 * A brief reconnect: the socket drops, comes back and the room is read again.
 * `whileOffline` runs in between, with the last state still on screen. The
 * read stays unanswered until the test calls `room` again.
 */
export function reconnectRoom(whileOffline?: () => void) {
  const store = liveActivitiesRoom(MEETING_ID);
  act(() => handleLiveActivitiesTransport(MEETING_ID, 'reconnecting'));
  whileOffline?.();
  act(() => store.open(socket));
  return store;
}

export function openRoom(manager: boolean) {
  closeLiveActivitiesRoom(MEETING_ID);
  const store = liveActivitiesRoom(MEETING_ID);
  store.setManager(manager);
  store.open(socket);
  // The room answers the first read with its empty state.
  store.receive({
    type: 'activity.snapshot',
    snapshot: EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
    requestId: readId(),
  });
  socket.mockClear();
  return store;
}

export function closeRoom() {
  closeLiveActivitiesRoom(MEETING_ID);
  socket.mockClear();
}

export function renderPanel(
  Panel: ComponentType<MeetToolPanelProps>,
  canManage: boolean
) {
  openRoom(canManage);
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <MeetToolProvider
          value={{
            meetingId: MEETING_ID,
            accountId: SELF,
            requiresAccount: false,
            canManage,
            enabled: true,
            selfUserId: SELF,
            people: {
              [SELF]: { displayName: 'Me' },
              [SELF_OTHER_DEVICE]: { displayName: 'Me', accountId: SELF },
              [ANA]: { displayName: 'Ana' },
            },
            close: () => {},
          }}
        >
          <Panel meetingId={MEETING_ID} />
        </MeetToolProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}
