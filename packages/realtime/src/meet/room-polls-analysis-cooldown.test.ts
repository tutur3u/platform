import { describe, expect, it } from 'vitest';
import { receivesMeetManagerMessage } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  ANALYSIS_FAILURE_COOLDOWN_MS,
  ANALYSIS_LEASE_MS,
  applyRoomPolls,
  POLL_ANALYSIS_ARCHIVED,
  POLL_ANALYSIS_COOLDOWN,
  POLL_ANALYSIS_STALE,
  type RoomPoll,
} from './room-polls';
import type { RoomServiceState } from './room-service';

const base = {
  admission: 'open',
  exp: 2_000_000_000,
  limits: {
    maxRoomDurationSeconds: 7200,
    video: {
      defaultCameraEnabled: false,
      maxFrameRate: 24,
      maxHeight: 720,
      maxWidth: 1280,
    },
  },
  meetingId: '7f2a528e-3bff-40ee-bfda-5b944ad03ed8',
  roomId: 'analysis-cooldown-room',
  wsId: '22222222-2222-4222-8222-222222222222',
};
const hostId = '11111111-1111-4111-8111-111111111111';
const voterId = '33333333-3333-4333-8333-333333333331';
const tokenFor = (id: string, role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role,
    userId: id,
    accountId: id,
    displayName: `Name ${id.at(-1)}`,
  });
const host = tokenFor(hostId, 'host');
const voter = tokenFor(voterId, 'speaker');
const pollId = '55555555-5555-4555-8555-555555555555';
const NOW = 1_700_000_000_000;

function room(extra: Partial<RoomPoll> = {}): RoomServiceState {
  const state = {
    ...createMeetRoomSnapshot(),
    polls: [
      {
        id: pollId,
        status: 'active',
        question: 'What would you use AI for first?',
        anonymous: false,
        resultsVisible: false,
        type: 'short_answer',
        responses: [],
      } satisfies RoomPoll,
    ],
    approved: { [voterId]: { userId: voterId, displayName: 'Name 1' } },
    settings: { shareNotes: false },
  } as RoomServiceState;
  const voted = applyRoomPolls(
    state,
    voter,
    {
      action: 'poll.vote',
      pollId,
      response: { type: 'short_answer', text: 'Revision' },
    },
    NOW
  ).state;
  return {
    ...voted,
    polls: voted.polls!.map((poll) => ({ ...poll, ...extra })),
  } as RoomServiceState;
}

const input = (state: RoomServiceState, now = NOW, explicit?: true) =>
  applyRoomPolls(
    state,
    host,
    {
      action: 'poll.analysis.input',
      pollId,
      ...(explicit ? { explicit } : {}),
    },
    now
  );
const release = (state: RoomServiceState, now = NOW, failed?: false) =>
  applyRoomPolls(
    state,
    host,
    {
      action: 'poll.analysis.release',
      pollId,
      ...(failed === false ? { failed } : {}),
    },
    now
  );
const code = (result: { body: unknown }) =>
  (result.body as { code?: string }).code;

describe('automatic poll analysis guard', () => {
  it('never runs an archived question on its own', () => {
    const archived = room({ status: 'closed', archivedAt: NOW - 1 });
    const auto = input(archived);
    expect(auto.status).toBe(409);
    expect(code(auto)).toBe(POLL_ANALYSIS_ARCHIVED);
    expect(auto.state).toBe(archived);
    // A manager's own request still runs.
    expect(input(archived, NOW, true).status).toBeUndefined();
  });

  it('holds automatic runs back after a failure until the cooldown ends', () => {
    const failed = release(input(room()).state).state;
    const auto = input(failed, NOW + 1000);
    expect(auto.status).toBe(409);
    expect(code(auto)).toBe(POLL_ANALYSIS_COOLDOWN);
    expect(auto.retryAfterSeconds).toBe(
      Math.ceil((ANALYSIS_FAILURE_COOLDOWN_MS - 1000) / 1000)
    );
    // A manager's explicit request is not held back.
    expect(input(failed, NOW + 1000, true).status).toBeUndefined();
    expect(
      input(failed, NOW + ANALYSIS_FAILURE_COOLDOWN_MS).status
    ).toBeUndefined();
  });

  it('counts a lease that expired unreleased as a failure', () => {
    const granted = input(room()).state;
    const expired = NOW + ANALYSIS_LEASE_MS;
    expect(code(input(granted, expired + 1))).toBe(POLL_ANALYSIS_COOLDOWN);
    expect(
      input(granted, expired + ANALYSIS_FAILURE_COOLDOWN_MS).status
    ).toBeUndefined();
  });

  it('starts no cooldown when a run ends because its answers changed', () => {
    const released = release(input(room()).state, NOW, false).state;
    expect(input(released, NOW + 1).status).toBeUndefined();
  });

  it('marks a save for changed answers as stale', () => {
    const granted = input(room()).state;
    const stale = applyRoomPolls(
      granted,
      host,
      {
        action: 'poll.analysis.save',
        pollId,
        answerHash: 'old',
        answerCount: 1,
        analysis: {
          summary: 'One group.',
          clusters: [],
          trends: [],
          misconceptions: [],
          strengths: [],
          gaps: [],
          highlights: [],
          nextSteps: [],
          illustration: null,
        },
      },
      NOW
    );
    expect(stale.status).toBe(409);
    expect(code(stale)).toBe(POLL_ANALYSIS_STALE);
  });
});

describe('poll analysis audience', () => {
  it('tells only managers when a closed poll analysis starts or ends', () => {
    const closed = room({ status: 'closed' });
    const granted = input(closed);
    expect(granted.messages).toBeUndefined();
    expect(granted.managerMessages).toEqual([
      { type: 'polls.changed', pollId },
    ]);
    const released = release(granted.state);
    expect(released.messages).toBeUndefined();
    expect(released.managerMessages).toEqual([
      { type: 'polls.changed', pollId },
    ]);
    // Live polls refresh on their own: nothing is announced.
    const live = input(room());
    expect(live.messages).toBeUndefined();
    expect(live.managerMessages).toBeUndefined();
  });

  it('delivers manager-only poll changes to room admins, never participants', () => {
    const change = { type: 'polls.changed' };
    expect(receivesMeetManagerMessage(host, change)).toBe(true);
    expect(receivesMeetManagerMessage(voter, change)).toBe(false);
  });
});
