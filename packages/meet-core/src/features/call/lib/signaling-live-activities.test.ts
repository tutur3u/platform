import {
  applyLiveRoomActivity,
  createMeetPresence,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeServerMessage,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decideNavigation } from '../components/room-navigation-policy';
import { meetRoomTools } from '../tools/room-tool-messages';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';
import { MeetSignaling } from './signaling';

/**
 * Clients that predate live activities meet a room that has them on. They
 * must ignore `room.activities` and still act on the Summon and the
 * activity close the room sends alongside it.
 */

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  constructor() {
    super();
    Socket.instances.push(this);
  }
  send() {}
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  close() {
    this.readyState = 2;
  }
  deliver(frame: object) {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(frame) })
    );
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  Socket.instances = [];
});

const roomId = 'test:old-client';
const token = (n: number, role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    accountId: `00000000-0000-4000-8000-${String(100 + n).padStart(12, '0')}`,
    role,
    admission: 'open',
    exp: 2_000_000_000,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId,
    limits: {},
    scopes: getMeetRealtimeScopesForRole(role),
  });
const host = token(1, 'host');
const member = token(2, 'speaker');
const features = {
  attendance: false,
  timer: false,
  liveActivityRooms: [roomId],
};
const now = '2026-12-06T04:00:00.000Z';

function liveRoom() {
  const state = createMeetRoomSnapshot();
  state.roomActivitiesEnabled = true;
  for (const person of [host, member])
    state.presence[person.userId] = createMeetPresence(person, now);
  return state;
}

/** What the room sends for a start and then a Close for everyone. */
function roomFrames() {
  const started = applyLiveRoomActivity(
    liveRoom(),
    { type: 'activity.live.start', activityId: 'tool:polls' },
    host,
    now,
    features
  )!;
  const opened = {
    ...started.state,
    presence: {
      ...started.state.presence,
      [member.userId]: {
        ...started.state.presence[member.userId]!,
        activeActivityId: 'tool:polls',
      },
    },
  };
  const closed = applyLiveRoomActivity(
    opened,
    { type: 'activity.live.close', activityId: 'tool:polls' },
    host,
    '2026-12-06T04:01:00.000Z',
    features
  )!;
  const toMember = (result: typeof started) =>
    result.direct
      .filter((entry) => entry.userId === member.userId)
      .map((entry) => entry.message);
  return {
    activities: started.broadcast[0]!,
    summon: toMember(started)[0]!,
    close: toMember(closed)[0]!,
  };
}

describe('older clients and live activities', () => {
  it('pass an unknown room.activities frame through signaling and every consumer unchanged', async () => {
    vi.stubGlobal('WebSocket', Socket);
    const { activities } = roomFrames();
    expect(activities.type).toBe('room.activities');
    const received: MeetRealtimeServerMessage[] = [];
    const signaling = new MeetSignaling({
      resolveUrl: () => 'ws://test',
      onMessage: (message) => {
        received.push(message);
        // The same consumers the call room runs for every frame.
        meetRoomTools.handleMessage('meeting', message, {
          sendLiveQa: vi.fn(),
          sendSharedTool: vi.fn(),
        });
      },
      onStatusChange: vi.fn(),
      onReconnected: vi.fn(),
    });
    signaling.connect();
    await Promise.resolve();
    const socket = Socket.instances[0]!;
    socket.open();
    expect(() => socket.deliver(activities)).not.toThrow();
    // The socket keeps working: the next frame still lands.
    socket.deliver({ type: 'room.settings', settings: {}, features: [] });
    expect(received.map((message) => message.type)).toEqual([
      'room.activities',
      'room.settings',
    ]);
    // Call state keeps the list on its own; nothing else changes.
    const { roomActivities, ...rest } = reduceCallState(
      INITIAL_CALL_STATE,
      activities,
      Date.now()
    );
    expect(rest).toEqual(INITIAL_CALL_STATE);
    expect(roomActivities?.live.map((entry) => entry.id)).toEqual([
      'tool:polls',
    ]);
    signaling.close();
  });

  it('shows today’s Join / Not now prompt for the Summon a start sends', () => {
    const { summon } = roomFrames();
    const state = reduceCallState(INITIAL_CALL_STATE, summon, Date.now());
    const [event] = state.navigation;
    expect(event).toBeDefined();
    expect(
      decideNavigation(event!, {
        selfUserId: member.userId,
        following: null,
        canOpen: (_view, forced) => forced,
      })
    ).toEqual({ kind: 'invite', view: { surface: 'tool', toolId: 'polls' } });
  });

  it('closes the activity for the people inside on Close for everyone', () => {
    const { close } = roomFrames();
    const state = reduceCallState(INITIAL_CALL_STATE, close, Date.now());
    expect(
      decideNavigation(state.navigation[0]!, {
        selfUserId: member.userId,
        following: null,
        canOpen: () => true,
      })
    ).toMatchObject({
      kind: 'activity-close',
      view: { surface: 'tool', toolId: 'polls' },
    });
  });
});
