// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ScenarioRoomProvider } from '../scenario-room/scenario-room-context';
import { meetTools } from '../tools/registry';
import {
  joinBoardAccess,
  joinFallbackActivity,
  SCENARIO_TOOL_ID,
  useJoinActivity,
} from './use-join-activity';

type Props = Omit<
  Parameters<typeof useJoinActivity>[0],
  'onBroughtIn' | 'onSummoned' | 'open'
>;
type State = Props['state'];

const person = (
  userId: string,
  over: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName: userId,
  joinedAt: '2026-12-02T00:00:00.000Z',
  lastSeenAt: '2026-12-02T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...over,
});
const room = (
  people: MeetRealtimePresence[],
  over: Partial<State> = {}
): State => ({
  participants: Object.fromEntries(people.map((p) => [p.userId, p])),
  selfUserId: 'me',
  role: 'speaker',
  classRole: 'participant',
  settings: { shareNotes: false },
  settingsFeatures: [],
  ...over,
});
const me = person('me');
const host = (activeActivityId?: MeetRealtimePresence['activeActivityId']) =>
  person('host', { role: 'host', activeActivityId });
const access = {
  browse: false,
  account: true,
  tools: true,
  toolIds: ['polls', 'live-qa'],
};

function mount(state: State, over: Partial<Props> = {}) {
  const spies = { open: vi.fn(), onBroughtIn: vi.fn(), onSummoned: vi.fn() };
  const hook = renderHook(
    (props: Props) => useJoinActivity({ ...props, ...spies }),
    {
      initialProps: {
        live: true,
        state,
        access,
        board: { offerBoard: true, guestBoard: false },
        isAvailable: () => false,
        ...over,
      },
    }
  );
  return { ...spies, rerender: hook.rerender };
}

it('opens the activity the host is in, as a Summon would', () => {
  const { open, onSummoned, onBroughtIn } = mount(
    room([me, host('tool:polls')])
  );
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:polls');
  expect(onSummoned).toHaveBeenCalledExactlyOnceWith('tool:polls');
  expect(onBroughtIn).not.toHaveBeenCalled();
});

it.each(['board', 'document', 'programming'] as const)(
  'brings the joiner into the host’s %s',
  (id) => {
    const { open, onSummoned, onBroughtIn } = mount(room([me, host(id)]));
    expect(open).toHaveBeenCalledExactlyOnceWith(id);
    expect(onBroughtIn).toHaveBeenCalledOnce();
    expect(onSummoned).not.toHaveBeenCalled();
  }
);

it('prefers the host’s view over the default activity', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-qa' };
  const { open } = mount(room([me, host('board')], { settings }));
  expect(open).toHaveBeenCalledExactlyOnceWith('board');
});

it('opens the default activity while the host is on the stage', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-qa' };
  const { open } = mount(room([me, host()], { settings }));
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:live-qa');
});

it('follows a co-host only when no host is in an activity', () => {
  const cohost = person('co', { roomAdmin: true, activeActivityId: 'board' });
  expect(
    mount(room([me, cohost, host('tool:polls')])).open
  ).toHaveBeenCalledExactlyOnceWith('tool:polls');
  expect(
    mount(room([me, cohost, host()])).open
  ).toHaveBeenCalledExactlyOnceWith('board');
});

it('never follows a participant', () => {
  const other = person('you', { activeActivityId: 'tool:polls' });
  expect(mount(room([me, other, host()])).open).not.toHaveBeenCalled();
});

it('opens the board someone else joined when no host leads', () => {
  const drawing = person('you', {
    activeActivityId: 'board',
    activeBoardKey: 'a'.repeat(32),
    activeBoardExpiresAt: Math.floor(Date.now() / 1000) + 600,
  });
  const lapsed = person('you', {
    activeActivityId: 'board',
    activeBoardKey: 'a'.repeat(32),
    activeBoardExpiresAt: Math.floor(Date.now() / 1000) - 1,
  });
  // A claim that lapsed while its holder stayed in the call moves nobody.
  expect(mount(room([me, lapsed, host()])).open).not.toHaveBeenCalled();
  // A bare activity id is the participant's own say-so, so it moves nobody.
  expect(
    mount(room([me, person('you', { activeActivityId: 'board' }), host()])).open
  ).not.toHaveBeenCalled();
  expect(
    mount(room([me, drawing, host()])).open
  ).toHaveBeenCalledExactlyOnceWith('board');
  expect(
    mount(room([me, drawing, host('tool:polls')])).open
  ).toHaveBeenCalledExactlyOnceWith('tool:polls');
  expect(
    mount(room([me, drawing, host()]), {
      access: { ...access, account: false },
    }).open
  ).not.toHaveBeenCalled();
  expect(
    mount(
      room([me, drawing, host()], {
        settings: { shareNotes: false, navigationAutoAccept: false },
      })
    ).open
  ).not.toHaveBeenCalled();
});

it('opens nothing the person may not open', () => {
  const guest = { ...access, account: false };
  for (const id of ['board', 'document', 'programming', 'breakouts'] as const)
    expect(
      mount(room([me, host(id)]), { access: guest }).open
    ).not.toHaveBeenCalled();
  expect(mount(room([me, host('tool:unknown')])).open).not.toHaveBeenCalled();
});

it('lets a guest into the board the room opens to guests', () => {
  const { open } = mount(room([me, host('board')]), {
    access: { ...access, account: false },
    board: { offerBoard: true, guestBoard: true },
  });
  expect(open).toHaveBeenCalledExactlyOnceWith('board');
});

it('never brings anyone into a board the room does not offer', () => {
  const board = { offerBoard: false, guestBoard: true };
  expect(
    mount(room([me, host('board')]), { board }).open
  ).not.toHaveBeenCalled();
});

it('grants the board from the room’s offer and the person’s account', () => {
  const signedIn = { account: true };
  const guest = { account: false };
  const offer = (offerBoard: boolean, guestBoard: boolean) => ({
    offerBoard,
    guestBoard,
  });
  expect(joinBoardAccess(offer(true, false), signedIn)).toBe(true);
  expect(joinBoardAccess(offer(true, false), guest)).toBe(false);
  expect(joinBoardAccess(offer(true, true), guest)).toBe(true);
  expect(joinBoardAccess(offer(false, true), signedIn)).toBe(false);
  expect(joinBoardAccess(offer(false, true), guest)).toBe(false);
});

it('opens only the default where the room asks before moving people', () => {
  const settings = { shareNotes: false, navigationAutoAccept: false };
  expect(
    mount(room([me, host('tool:polls')], { settings })).open
  ).not.toHaveBeenCalled();
  const { open, onSummoned } = mount(
    room([me, host('board')], {
      settings: { ...settings, defaultActivity: 'tool:live-qa' },
    })
  );
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:live-qa');
  expect(onSummoned).toHaveBeenCalledExactlyOnceWith('tool:live-qa');
});

it('follows a leader who manages participants without being a room admin', () => {
  const leader = person('lead', {
    canManageParticipants: true,
    activeActivityId: 'tool:polls',
  });
  expect(
    mount(room([me, leader, host()])).open
  ).toHaveBeenCalledExactlyOnceWith('tool:polls');
});

it('waits for the room’s settings before deciding whether to follow', () => {
  const people = [me, host('tool:polls')];
  const props = {
    live: true,
    access,
    board: { offerBoard: true, guestBoard: false },
    isAvailable: () => false,
  };
  const { open, rerender } = mount(
    room(people, { settingsFeatures: undefined })
  );
  expect(open).not.toHaveBeenCalled();
  rerender({
    ...props,
    state: room(people, {
      settings: { shareNotes: false, navigationAutoAccept: false },
    }),
  });
  expect(open).not.toHaveBeenCalled();
});

it('leaves a host’s own arrangement alone', () => {
  const { open } = mount(room([me, host('tool:polls')], { role: 'host' }));
  expect(open).not.toHaveBeenCalled();
});

it('waits for presence, opens once, and ignores later changes', () => {
  const { open, rerender } = mount(room([]));
  const props = {
    live: true,
    access,
    board: { offerBoard: true, guestBoard: false },
    isAvailable: () => false,
  };
  expect(open).not.toHaveBeenCalled();
  rerender({ ...props, state: room([me, host('tool:polls')]) });
  rerender({ ...props, state: room([me, host('board')]) });
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:polls');
});

it('waits until the person is in the call', () => {
  const state = room([me, host('tool:polls')]);
  const { open, rerender } = mount(state, { live: false });
  expect(open).not.toHaveBeenCalled();
  rerender({
    live: true,
    access,
    board: { offerBoard: true, guestBoard: false },
    isAvailable: () => false,
    state,
  });
  expect(open).toHaveBeenCalledOnce();
});

function mountIn(scenarioRoom: boolean, state: State) {
  const spies = { open: vi.fn(), onBroughtIn: vi.fn(), onSummoned: vi.fn() };
  renderHook(
    () =>
      useJoinActivity({
        live: true,
        state,
        access,
        board: { offerBoard: true, guestBoard: false },
        isAvailable: () => false,
        ...spies,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ScenarioRoomProvider
          scenarioRoom={scenarioRoom}
          scenarioSessionMode={scenarioRoom ? 'dedicated' : null}
        >
          {children}
        </ScenarioRoomProvider>
      ),
    }
  );
  return spies;
}

it('INV-26: a dedicated scenario room opens Scenario practice when no host leads', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-qa' };
  const { open, onSummoned } = mountIn(true, room([me, host()], { settings }));
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:live-parley');
  expect(onSummoned).toHaveBeenCalledExactlyOnceWith('tool:live-parley');
});

it('INV-26: a dedicated scenario room still follows the host’s activity', () => {
  const { open } = mountIn(true, room([me, host('tool:polls')]));
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:polls');
});

it('INV-26: an ordinary room never opens Scenario practice, even as a saved default', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-parley' };
  const { open } = mountIn(false, room([me, host()], { settings }));
  expect(open).not.toHaveBeenCalled();
  expect(joinFallbackActivity('tool:live-parley', false)).toBeNull();
  expect(joinFallbackActivity('tool:live-qa', false)).toBe('tool:live-qa');
  expect(joinFallbackActivity(null, true)).toBe('tool:live-parley');
  expect(meetTools.some(({ id }) => id === SCENARIO_TOOL_ID)).toBe(true);
});

it('follows nobody in a room with live activities; its invite does', () => {
  const { open, onSummoned, onBroughtIn } = mount(
    room([me, host('tool:polls')], {
      settingsFeatures: ['liveActivities'],
      roomActivities: { live: [], grant: {} },
    })
  );
  expect(open).not.toHaveBeenCalled();
  expect(onSummoned).not.toHaveBeenCalled();
  expect(onBroughtIn).not.toHaveBeenCalled();
});

it('opens the default in a room with live activities once its live list is in', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-qa' };
  const people = [me, host('tool:polls')];
  const before = room(people, {
    settings,
    settingsFeatures: ['liveActivities'],
  });
  const { open, onSummoned, rerender } = mount(before);
  expect(open).not.toHaveBeenCalled();
  rerender({
    live: true,
    access,
    board: { offerBoard: true, guestBoard: false },
    isAvailable: () => false,
    state: { ...before, roomActivities: { live: [], grant: {} } },
  });
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:live-qa');
  expect(onSummoned).toHaveBeenCalledExactlyOnceWith('tool:live-qa');
});

it('INV-26: a dedicated scenario room with live activities still opens Scenario practice', () => {
  const settings = { shareNotes: false, defaultActivity: 'tool:live-qa' };
  const { open } = mountIn(
    true,
    room([me, host()], {
      settings,
      settingsFeatures: ['liveActivities'],
      roomActivities: { live: [], grant: {} },
    })
  );
  expect(open).toHaveBeenCalledExactlyOnceWith('tool:live-parley');
});
