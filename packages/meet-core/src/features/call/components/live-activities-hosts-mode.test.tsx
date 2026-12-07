// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { syncLiveActivities } from '../hooks/use-live-activities';
import {
  whiteboardPolicy,
  soloBoardAction,
} from '../stage-layout/whiteboard-policy';
import { useStageAvailability } from '../stage-layout/use-stage-availability';
import { useStageLayout } from '../stage-layout/use-stage-layout';
import { browsableTools } from '../tools/use-meet-tools';
import { ActivitiesMenu } from './activities-menu';
import { useRoomTools } from './call-room-tools';

vi.mock('../prejoin/prejoin-context', () => ({ useMeetUxV2: () => true }));

const a = messages.meet.call.activities;
const HOST = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const GUEST = '00000000-0000-4000-8000-000000000003';
const person = (
  userId: string,
  extra: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName: userId === HOST ? 'Hana' : userId === MEMBER ? 'Minh' : 'Gwen',
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...extra,
});
const participants = {
  [HOST]: person(HOST, { role: 'host' }),
  [MEMBER]: person(MEMBER),
  [GUEST]: person(GUEST, { guest: true }),
};

let stageRef: ReturnType<typeof useStageLayout>;

/**
 * The call's own wiring for a room whose advanced tools are the default
 * `hosts`: what a person who is not a host gets for tools, collaboration and
 * the board, with the real availability and stage layout behind it.
 */
function Room({ guest }: { guest: boolean }) {
  const roomTools = useRoomTools('hosts', false, false);
  const whiteboard = whiteboardPolicy({
    merged: true,
    guestWhiteboard: false,
    requiresAccount: guest,
    guestsPresent: true,
  });
  const availability = useStageAvailability({
    live: true,
    collaboration: roomTools.canUse,
    board: roomTools.canUse || whiteboard.boardEntry,
    classroom: false,
    tools: { available: roomTools.canUse, activitiesOnly: !roomTools.canUse },
  });
  const stage = useStageLayout({
    accountId: 'a',
    meetingId: 'm',
    isAvailable: availability.isAvailable,
  });
  stageRef = stage;
  const shown = browsableTools({
    available: roomTools.canUse,
    enabled: true,
    activitiesOnly: !roomTools.canUse,
  });
  const board = {
    active: stage.isOpen('board'),
    toggle: () => stage.toggle('board'),
  };
  return (
    <ActivitiesMenu
      tools={shown}
      openToolIds={[]}
      onTool={(id) => stage.toggle(`tool:${id}`)}
      penBoardFirst={whiteboard.penBoardFirst}
      board={soloBoardAction(whiteboard, roomTools.canUse, board)}
      navigation={{
        allowed: false,
        others: [],
        paused: false,
        summon: vi.fn(),
        openPanel: vi.fn(),
        reveal: (id) => stage.open(id),
      }}
    />
  );
}

const live = (...ids: string[]) =>
  ids.map((id, index) => ({ id, startedBy: HOST, startedAt: index + 1 }));

function publish(
  self: string,
  ids: string[],
  grant: Record<string, { all: boolean; userIds: string[] }> = {}
) {
  const actions = {
    startLiveActivity: vi.fn(() => Promise.resolve()),
    closeLiveActivity: vi.fn(() => Promise.resolve()),
    inviteLiveActivity: vi.fn(() => Promise.resolve()),
    setActivityStartGrant: vi.fn(() => Promise.resolve()),
  };
  act(() =>
    syncLiveActivities({
      actions,
      view: {
        settingsFeatures: ['liveActivities'],
        roomActivities: { live: live(...ids), grant },
        selfUserId: self,
        role: participants[self]?.role,
        classRole: 'participant',
        participants,
        settings: {},
      },
    })
  );
  return actions;
}

function mount(guest = false) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <Room guest={guest} />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  return {
    openMenu: () =>
      fireEvent.click(screen.getByRole('button', { name: /^Activities/ })),
  };
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('lists a live tool for a guest and keeps it open once joined', () => {
  publish(GUEST, ['tool:live-qa']);
  mount(true).openMenu();
  expect(screen.getByText(a.live_section)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /for everyone$/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open Q&A' }));
  expect(stageRef.openIds).toContain('tool:live-qa');
});

it('opens every live surface for an ungranted participant', () => {
  publish(MEMBER, ['tool:live-qa', 'document', 'programming']);
  const { openMenu } = mount();
  const surfaces: [string, string][] = [
    ['Open Q&A', 'tool:live-qa'],
    ['Open Shared document', 'document'],
    ['Open Co-programming', 'programming'],
  ];
  for (const [name, id] of surfaces) {
    expect(stageRef.openIds).not.toContain(id);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(stageRef.openIds).toContain(id);
  }
});

it('keeps a live Whiteboard openable for a member while the pen board leads', () => {
  publish(MEMBER, ['board']);
  mount().openMenu();
  expect(screen.getByText(a.live_section)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Open Whiteboard/ }));
  expect(stageRef.openIds).toContain('board');
});

it('does not open a live Whiteboard for a guest without the guest switch', () => {
  publish(GUEST, ['board']);
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <Room guest />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  expect(screen.queryByRole('button', { name: /^Activities/ })).toBeNull();
});

it('adds no live section or start action while nothing is live or granted', () => {
  publish(MEMBER, []);
  mount().openMenu();
  expect(screen.queryByText(a.live_section)).toBeNull();
  expect(screen.queryByRole('button', { name: /for everyone$/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open Q&A' })).toBeNull();
});

it('lets a granted starter start only their kinds and see it through', async () => {
  const actions = publish(MEMBER, [], {
    'tool:live-qa': { all: false, userIds: [MEMBER] },
  });
  mount().openMenu();
  const start = screen.getByRole('button', { name: 'Start Q&A for everyone' });
  expect(screen.queryByRole('button', { name: 'Open Q&A' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Who can start/ })).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Polls for everyone$/ })
  ).toBeNull();
  await act(async () => fireEvent.click(start));
  expect(actions.startLiveActivity).toHaveBeenCalledWith('tool:live-qa');
  expect(stageRef.openIds).toContain('tool:live-qa');
});

it('starts a granted document or programming surface in a hosts room', async () => {
  const actions = publish(MEMBER, [], {
    document: { all: true, userIds: [] },
    programming: { all: true, userIds: [] },
  });
  mount().openMenu();
  await act(async () =>
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Start Co-programming for everyone/i,
      })
    )
  );
  expect(actions.startLiveActivity).toHaveBeenCalledWith('programming');
  expect(stageRef.openIds).toContain('programming');
});

it('keeps a surface unavailable once the room closes it for everyone', () => {
  publish(MEMBER, ['tool:live-qa']);
  mount().openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Open Q&A' }));
  expect(stageRef.openIds).toContain('tool:live-qa');
  publish(MEMBER, []);
  expect(stageRef.openIds).not.toContain('tool:live-qa');
});
