import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  applyRoomPolls,
  type PollAnalysis,
  pollAnswerHash,
  pollRoomCommandSchema,
  projectPollsForUser,
  type RoomPoll,
} from './room-polls';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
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
  roomId: 'analysis-room',
  wsId: '22222222-2222-4222-8222-222222222222',
};
const hostId = '11111111-1111-4111-8111-111111111111';
const voterIds = [
  '33333333-3333-4333-8333-333333333331',
  '33333333-3333-4333-8333-333333333332',
];
const tokenFor = (id: string, role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role,
    userId: id,
    accountId: id,
    displayName: `Name ${id.at(-1)}`,
  });
const host = tokenFor(hostId, 'host');
const voters = voterIds.map((id) => tokenFor(id, 'speaker'));
const pollId = '55555555-5555-4555-8555-555555555555';
const quiz: RoomPoll = {
  id: pollId,
  status: 'active',
  question: 'Why does a plant cell not burst in pure water?',
  anonymous: false,
  resultsVisible: false,
  type: 'long_answer',
  modelAnswer: 'The cell wall resists turgor pressure.',
  responses: [],
};
const analysis = (ids: string[]): PollAnalysis => ({
  summary: 'Most answers name the cell wall.',
  clusters: [
    {
      label: 'Cell wall',
      description: 'Names the wall resisting pressure',
      verdict: 'correct',
      responseIds: [...ids, 'not-an-answer'],
    },
  ],
  trends: [],
  misconceptions: [],
  strengths: ['Correct direction of water movement'],
  gaps: [],
  highlights: [{ responseId: ids[0]!, reason: 'Explains turgor' }],
  nextSteps: ['Contrast with an animal cell'],
  illustration: null,
});

/** Room Mira accepted, with each listed account's current choice on. */
const miraOn = (ids: readonly string[]) => ({
  acceptance: { noticeVersion: MIRA_ROOM_NOTICE_VERSION, revision: 1 },
  choices: Object.fromEntries(
    ids.map((id) => [
      id,
      {
        choice: 'on',
        version: MIRA_ROOM_NOTICE_VERSION,
        acceptanceRevision: 1,
        meetingId: base.meetingId,
        accountId: id,
        recordedAt: 1,
        revision: 1,
      },
    ])
  ),
});

function room(onIds: readonly string[] = voterIds): RoomServiceState {
  return {
    ...createMeetRoomSnapshot(),
    miraRoom: miraOn(onIds),
    polls: [quiz],
    approved: Object.fromEntries(
      voterIds.map((id) => [
        id,
        { userId: id, displayName: `Name ${id.at(-1)}` },
      ])
    ),
  } as RoomServiceState;
}

function answered(onIds?: readonly string[]) {
  let state = room(onIds);
  voters.forEach((voter, index) => {
    state = applyRoomPolls(state, voter, {
      action: 'poll.vote',
      pollId,
      response: { type: 'long_answer', text: `Answer ${index}` },
    }).state;
  });
  return state;
}

describe('free-text answer analysis', () => {
  it('keeps the model answer from participants until the question closes', () => {
    const state = room();
    expect(
      projectPollsForUser(state.polls!, voterIds[0]!, false)[0]
    ).toMatchObject({ modelAnswer: undefined });
    expect(projectPollsForUser(state.polls!, hostId, true)[0]).toMatchObject({
      modelAnswer: quiz.modelAnswer,
    });
  });

  it('sends only answers from accounts whose room Mira choice is on', () => {
    const input = (state: RoomServiceState) =>
      applyRoomPolls(state, host, { action: 'poll.analysis.input', pollId })
        .body as { answers?: { text: string }[]; current?: true };
    expect(
      input(answered([voterIds[0]!])).answers?.map(({ text }) => text)
    ).toEqual(['Answer 0']);
    // Nobody on: nothing is sent and no model call is made.
    expect(input(answered([]))).toEqual({ current: true });
    // A pending opt-out stops the send before it is effective.
    const pending = answered();
    pending.miraRoom = {
      ...pending.miraRoom!,
      pending: { [voterIds[1]!]: {} },
    } as RoomServiceState['miraRoom'];
    expect(input(pending).answers?.map(({ text }) => text)).toEqual([
      'Answer 0',
    ]);
  });

  it('gives each answer an ID and hands managers the bounded input', () => {
    const state = answered();
    const input = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).body as { answers: { id: string; text: string }[]; answerHash: string };
    expect(input.answers.map(({ text }) => text)).toEqual([
      'Answer 0',
      'Answer 1',
    ]);
    expect(input.answerHash).toBe(pollAnswerHash(input.answers));
    // The first request holds the question; a racing host waits.
    const leased = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).state;
    expect(
      applyRoomPolls(leased, host, { action: 'poll.analysis.input', pollId })
        .status
    ).toBe(409);
    const released = applyRoomPolls(leased, host, {
      action: 'poll.analysis.release',
      pollId,
    }).state;
    expect(
      applyRoomPolls(released, host, { action: 'poll.analysis.input', pollId })
        .status ?? 200
    ).toBe(200);
    expect(
      applyRoomPolls(state, voters[0]!, {
        action: 'poll.analysis.input',
        pollId,
      }).status
    ).toBe(403);
  });

  it('stores a bounded analysis, hides it until shared, and reveals only on request', () => {
    let state = answered();
    const input = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    });
    state = input.state;
    const { answers, answerHash } = input.body as {
      answers: { id: string }[];
      answerHash: string;
    };
    const ids = answers.map(({ id }) => id);
    state = applyRoomPolls(state, host, {
      action: 'poll.analysis.save',
      pollId,
      answerHash,
      answerCount: 2,
      analysis: analysis(ids),
    }).state;
    const managerView = projectPollsForUser(state.polls!, hostId, true)[0]!;
    expect(managerView.analysis?.data.clusters[0]?.responseIds).toEqual(ids);
    expect(managerView.analysis?.authors).toEqual({});
    expect(managerView.analysis?.quotes).toEqual({ [ids[0]!]: 'Answer 0' });
    expect(
      projectPollsForUser(state.polls!, voterIds[1]!, false)[0]!.analysis
    ).toBeUndefined();
    // A late save for an older answer set is refused.
    expect(
      applyRoomPolls(state, host, {
        action: 'poll.analysis.save',
        pollId,
        answerHash: 'stale',
        answerCount: 1,
        analysis: analysis(ids),
      }).status
    ).toBe(409);
    // An unchanged answer set reuses the stored analysis.
    expect(
      applyRoomPolls(state, host, { action: 'poll.analysis.input', pollId })
        .body
    ).toEqual({ current: true });
    expect(JSON.stringify(managerView)).not.toContain(voterIds[0]);

    expect(
      applyRoomPolls(state, voters[0]!, {
        action: 'poll.analysis_share',
        pollId,
        shared: true,
      }).status
    ).toBe(403);
    state = applyRoomPolls(state, host, {
      action: 'poll.analysis_share',
      pollId,
      shared: true,
    }).state;
    state = applyRoomPolls(state, host, {
      action: 'poll.analysis_reveal',
      pollId,
      responseId: ids[0]!,
    }).state;
    // Shared, but results are still hidden from the room.
    expect(
      projectPollsForUser(state.polls!, voterIds[1]!, false)[0]!.analysis
    ).toBeUndefined();
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, resultsVisible: true })),
    };
    const roomView = projectPollsForUser(state.polls!, voterIds[1]!, false)[0]!;
    expect(roomView.analysis?.authors).toEqual({ [ids[0]!]: 'Name 1' });
    expect(roomView.analysis?.data.clusters[0]?.responseIds).toEqual(['', '']);
    expect(JSON.stringify(roomView)).not.toContain(ids[1]!);
    // Only a current outstanding answer can be named.
    expect(
      applyRoomPolls(state, host, {
        action: 'poll.analysis_reveal',
        pollId,
        responseId: ids[1]!,
      }).status
    ).toBe(404);
    expect(
      applyRoomPolls(state, host, {
        action: 'poll.analysis_reveal',
        pollId,
        responseId: 'unknown',
      }).status
    ).toBe(404);
  });

  it('never reveals names on an anonymous question', () => {
    let state = answered();
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, anonymous: true })),
    };
    const { answers, answerHash } = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).body as { answers: { id: string }[]; answerHash: string };
    state = applyRoomPolls(state, host, {
      action: 'poll.analysis.save',
      pollId,
      answerHash,
      answerCount: 2,
      analysis: analysis(answers.map(({ id }) => id)),
    }).state;
    expect(
      applyRoomPolls(state, host, {
        action: 'poll.analysis_reveal',
        pollId,
        responseId: answers[0]!.id,
      }).status
    ).toBe(404);
  });

  it('rejects over-long answers at the command boundary', () => {
    const vote = (text: string) =>
      pollRoomCommandSchema.safeParse({
        action: 'poll.vote',
        pollId,
        response: { type: 'long_answer', text },
      }).success;
    expect(vote('x'.repeat(2000))).toBe(true);
    expect(vote('x'.repeat(2001))).toBe(false);
    expect(
      pollRoomCommandSchema.safeParse({
        action: 'poll.vote',
        pollId,
        response: { type: 'short_answer', text: 'x'.repeat(281) },
      }).success
    ).toBe(false);
  });
});
