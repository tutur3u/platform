import { describe, expect, it } from 'vitest';
import {
  type MeetRealtimeTokenPayload,
  meetRoomLimitsSchema,
} from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import {
  DEFAULT_PROGRAMMING_ACCESS,
  programmingCapabilities,
  readProgrammingAccess,
} from './room-programming-access';
import { type RoomServiceState, roomService } from './room-service';

const HOST = '00000000-0000-4000-8000-0000000000d1';
const LEARNER = '00000000-0000-4000-8000-0000000000d2';
const now = new Date('2026-12-05T08:00:00.000Z').toISOString();

function token(userId: string, role: 'host' | 'speaker') {
  return {
    accountId: userId,
    userId,
    role,
    roomId: 'room',
    displayName: `Person ${userId.slice(-2)}`,
    scopes: ['meet:server'],
    limits: meetRoomLimitsSchema.parse({}),
  } as MeetRealtimeTokenPayload;
}
const host = token(HOST, 'host');
const learner = token(LEARNER, 'speaker');

const viewer = { key: LEARNER, admin: false };
const VIEW_ONLY = {
  admin: false,
  edit: false,
  run: false,
  cursors: false,
  requested: false,
};

describe('stored Co-programming access fails closed', () => {
  it.each([
    ['nothing stored', undefined],
    ['null', null],
    ['an empty policy', {}],
  ])('reads %s as admin-only', (_, stored) => {
    expect(readProgrammingAccess(stored)).toEqual(DEFAULT_PROGRAMMING_ACCESS);
  });

  it.each([
    ['a non-boolean room-wide switch', { everyoneEdit: 'yes' }],
    ['a string grant list', { everyoneRun: true, runners: LEARNER }],
    ['an empty grant key', { everyoneEdit: true, editors: [''] }],
    [
      'a malformed request',
      { everyoneEdit: true, requests: [{ key: LEARNER }] },
    ],
    ['a negative revision', { everyoneCursors: true, revision: -1 }],
  ])('drops a policy with %s back to admin-only', (_, stored) => {
    const policy = readProgrammingAccess(stored);
    expect(policy).toEqual(DEFAULT_PROGRAMMING_ACCESS);
    expect(programmingCapabilities(policy, viewer)).toEqual(VIEW_ONLY);
  });

  it('keeps a valid partial policy to exactly what it grants', () => {
    const policy = readProgrammingAccess({ everyoneRun: true });
    expect(programmingCapabilities(policy, viewer)).toEqual({
      ...VIEW_ONLY,
      run: true,
    });
  });
});

describe('Co-programming capabilities stay separate', () => {
  it('lets everyone show cursors without editing or running', () => {
    expect(
      programmingCapabilities(
        { ...DEFAULT_PROGRAMMING_ACCESS, everyoneCursors: true },
        viewer
      )
    ).toEqual({ ...VIEW_ONLY, cursors: true });
  });

  it('gives a runner no edit and no cursors', () => {
    expect(
      programmingCapabilities(
        { ...DEFAULT_PROGRAMMING_ACCESS, runners: [LEARNER] },
        viewer
      )
    ).toEqual({ ...VIEW_ONLY, run: true });
  });

  it('gives an editor cursors but not run', () => {
    expect(
      programmingCapabilities(
        { ...DEFAULT_PROGRAMMING_ACCESS, editors: [LEARNER] },
        viewer
      )
    ).toEqual({ ...VIEW_ONLY, edit: true, cursors: true });
  });

  it('grants nothing to a caller without a room key', () => {
    const open = {
      ...DEFAULT_PROGRAMMING_ACCESS,
      editors: [LEARNER],
      runners: [LEARNER],
      requests: [{ key: LEARNER, name: 'Learner', at: 1 }],
    };
    expect(
      programmingCapabilities(open, { key: undefined, admin: false })
    ).toEqual(VIEW_ONLY);
  });

  it('reports a raised hand only until edit is granted', () => {
    const raised = {
      ...DEFAULT_PROGRAMMING_ACCESS,
      requests: [{ key: LEARNER, name: 'Learner', at: 1 }],
    };
    expect(programmingCapabilities(raised, viewer).requested).toBe(true);
    expect(
      programmingCapabilities({ ...raised, everyoneEdit: true }, viewer)
        .requested
    ).toBe(false);
  });
});

describe('a room with a corrupt stored policy', () => {
  function room(): RoomServiceState {
    const snapshot = createMeetRoomSnapshot();
    return {
      ...snapshot,
      presence: Object.fromEntries(
        [host, learner].map((person) => [
          person.userId,
          createMeetPresence(person, now),
        ])
      ),
      settings: {
        shareNotes: false,
        programming: {
          kind: 'playground',
          id: '00000000-0000-4000-8000-0000000000e1',
          language: 'python',
        },
        programmingAccess: {
          everyoneEdit: 'yes',
          everyoneRun: true,
        } as never,
      },
    };
  }

  it('keeps learners view-only and the host in full control', () => {
    expect(
      roomService(room(), learner, { action: 'programming.read' }).body
    ).toMatchObject({
      access: DEFAULT_PROGRAMMING_ACCESS,
      capabilities: VIEW_ONLY,
    });
    expect(
      roomService(room(), host, { action: 'programming.read' }).body
    ).toMatchObject({
      capabilities: { admin: true, edit: true, run: true, cursors: true },
    });
  });

  it('refuses a learner run receipt', () => {
    const result = roomService(room(), learner, {
      action: 'programming.run',
      projectId: '00000000-0000-4000-8000-0000000000e1',
      runId: '00000000-0000-4000-8000-0000000000e2',
      startedAt: 1,
    });
    expect(result.status).toBe(403);
    expect(result.body).toEqual({ error: 'Run permission required' });
  });
});
