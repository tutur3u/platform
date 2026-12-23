// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  gateRoomActivities,
  getMeetRealtimeScopesForRole,
  type MeetClassFeatures,
  type MeetRealtimeClientMessage,
  type MeetRealtimeServerMessage,
  type MeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  type CallState,
  INITIAL_CALL_STATE,
  reduceCallState,
  selectCallLifecycle,
} from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { meetTools } from '../tools/registry';
import { useJoinActivity } from './use-join-activity';
import { useStageAvailability } from './use-stage-availability';
import { useStageLayout } from './use-stage-layout';
import { useStageNavigation } from './use-stage-navigation';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

const T0 = Date.parse('2026-12-18T03:00:00.000Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = (n: number, name: string) =>
  meetRealtimeTokenPayloadSchema.parse({
    role: n === 1 ? 'host' : 'speaker',
    admission: 'open',
    userId: id(n),
    accountId: id(100 + n),
    displayName: name,
    roomId: 'test:join-live-room',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: { maxParticipants: 50, maxPublishers: 50, maxViewers: 50 },
    scopes: getMeetRealtimeScopesForRole(n === 1 ? 'host' : 'speaker'),
  });
const host = token(1, 'Hana');
const joiner = token(2, 'Minh');
const FLASHCARDS = 'tool:live-flashcards';
const QUIZ = 'tool:quiz';

const liveRooms: MeetClassFeatures = {
  attendance: false,
  timer: false,
  liveActivityRooms: ['*'],
};
const ordinary: MeetClassFeatures = { attendance: false, timer: false };

let features = liveRooms;
let room: MeetRoomSnapshot;
let state: CallState;
let joined: boolean;
let stage: ReturnType<typeof useStageLayout>;

/** The host sends one frame; the joiner receives what the room addresses to them. */
function hostSends(message: MeetRealtimeClientMessage, seconds: number) {
  const result = applyMeetRoomCommand(room, {
    message,
    token: host,
    now: at(seconds),
    classFeatures: features,
    requireAdmission: true,
  });
  room = result.state;
  receive([
    ...result.broadcast,
    ...(result.direct ?? [])
      .filter(({ userId }) => userId === joiner.userId)
      .map(({ message: frame }) => frame),
  ]);
  return result.reply;
}
function receive(frames: readonly MeetRealtimeServerMessage[]) {
  for (const frame of frames) state = reduceCallState(state, frame, T0);
}
/** The joiner's page connects while they are still on the device preview. */
function connectJoiner(seconds: number) {
  const result = admitOrHold(room, joiner, at(seconds), features);
  room = result.state;
  receive(result.reply);
  receive(result.broadcast);
}

/** The call shell's own wiring for someone in a room whose tools are hosts-only. */
function Harness() {
  const live = selectCallLifecycle(state, joined) === 'live' && joined;
  const availability = useStageAvailability({
    live,
    collaboration: false,
    classroom: false,
    tools: { available: false, activitiesOnly: true },
  });
  stage = useStageLayout({
    accountId: 'me',
    meetingId: 'm',
    isAvailable: availability.isAvailable,
    tier: 'desktop',
  });
  const access = {
    browse: false,
    account: true,
    tools: live,
    toolIds: meetTools.map((tool) => tool.id),
  };
  const settled = useJoinActivity({
    live,
    state,
    access,
    board: { offerBoard: true, guestBoard: false },
    isAvailable: availability.isAvailable,
    onBroughtIn: () => {},
    onSummoned: availability.summon,
    open: stage.open,
  });
  useStageNavigation({
    room: {
      state,
      requestNavigation: vi.fn(),
    } as unknown as MeetRoomController,
    stage,
    drawer: null,
    onDrawer: () => {},
    onBroughtIn: () => {},
    onSummoned: availability.summon,
    access,
    ready: live && settled,
  });
  return null;
}
const tree = () => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <Harness />
  </NextIntlClientProvider>
);
/** Shows the preview, then presses Join. */
function previewThenJoin(whileInPreview: () => void = () => {}) {
  const view = render(tree());
  act(() => {
    whileInPreview();
    view.rerender(tree());
  });
  const shownInPreview = shown();
  joined = true;
  act(() => view.rerender(tree()));
  return {
    shownInPreview,
    rerender: () => act(() => view.rerender(tree())),
  };
}
const shown = () => vi.mocked(toast).mock.calls.map(([text]) => String(text));
const press = (label: string) => {
  const call = vi
    .mocked(toast)
    .mock.calls.findLast(
      ([, options]) =>
        (options?.action as { label?: string } | undefined)?.label === label
    );
  const action = call?.[1]?.action as unknown as { onClick: () => void };
  act(() => action.onClick());
};

function openRoom(next: MeetClassFeatures) {
  features = next;
  room = gateRoomActivities(createMeetRoomSnapshot(), host, features);
  room = admitOrHold(room, host, at(0), features).state;
}
const setDefault = (
  settings: Extract<
    MeetRealtimeClientMessage,
    { type: 'room.settings.update' }
  >['settings'],
  seconds: number
) => hostSends({ type: 'room.settings.update', settings }, seconds);

beforeEach(() => {
  state = INITIAL_CALL_STATE;
  joined = false;
  vi.mocked(toast).mockClear();
  openRoom(liveRooms);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const blocked = expect.stringContaining("isn't available to you here");

it('never says a live activity is unavailable to someone still on the preview', () => {
  hostSends({ type: 'activity.live.start', activityId: FLASHCARDS }, 5);
  connectJoiner(10);
  const { shownInPreview } = previewThenJoin();
  expect(shownInPreview).toEqual([]);
  expect(shown()).not.toContainEqual(blocked);
  expect(shown()).toEqual(['Hana started Flashcards']);
  press('Join');
  expect(stage.openIds).toEqual([FLASHCARDS]);
});

it.each([FLASHCARDS, QUIZ, 'tool:live-assessment'])(
  'opens the room default %s for a joiner in a room with live activities',
  (activityId) => {
    expect(setDefault({ defaultActivity: activityId }, 5)).not.toContainEqual(
      expect.objectContaining({ type: 'error' })
    );
    connectJoiner(10);
    previewThenJoin();
    expect(stage.openIds).toEqual([activityId]);
    expect(shown()).toEqual([]);
  }
);

it('opens the default once, with no second invite, when it is live too', () => {
  setDefault({ defaultActivity: FLASHCARDS }, 5);
  hostSends({ type: 'activity.live.start', activityId: FLASHCARDS }, 6);
  connectJoiner(10);
  previewThenJoin();
  expect(stage.openIds).toEqual([FLASHCARDS]);
  expect(shown()).toEqual([]);
});

it('keeps the default closed where only live activities may be open', () => {
  setDefault({ defaultActivity: FLASHCARDS, personalActivities: false }, 5);
  connectJoiner(10);
  previewThenJoin();
  expect(stage.openIds).toEqual([]);
});

it('opens a live default where only live activities may be open', () => {
  setDefault({ defaultActivity: FLASHCARDS, personalActivities: false }, 5);
  hostSends({ type: 'activity.live.start', activityId: FLASHCARDS }, 6);
  connectJoiner(10);
  previewThenJoin();
  expect(stage.openIds).toEqual([FLASHCARDS]);
});

it('drops an invite whose activity ended while the person was on the preview', () => {
  hostSends({ type: 'activity.live.start', activityId: FLASHCARDS }, 5);
  connectJoiner(10);
  const { rerender } = previewThenJoin(() =>
    hostSends({ type: 'activity.live.close', activityId: FLASHCARDS }, 20)
  );
  expect(shown()).toEqual([]);
  // One started after they joined still invites them.
  hostSends({ type: 'activity.live.start', activityId: QUIZ }, 30);
  rerender();
  expect(shown()).toHaveLength(1);
});

it('follows a Summon sent during the preview once the person is in the call', () => {
  openRoom(ordinary);
  connectJoiner(10);
  const { shownInPreview } = previewThenJoin(() =>
    hostSends(
      {
        type: 'navigation.request',
        mode: 'summon',
        targets: 'everyone',
        view: { surface: 'tool', toolId: 'live-flashcards' },
      },
      20
    )
  );
  expect(shownInPreview).toEqual([]);
  expect(shown()).toEqual(['Hana brought you to Flashcards']);
  expect(stage.openIds).toEqual([FLASHCARDS]);
});
