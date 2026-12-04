import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  applyRoomPolls,
  exportPollJson,
  type PollAnalysis,
  pollAnswerHash,
  pollRoomCommandSchema,
  type ProjectedPoll,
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

const readsAll = () => true;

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
      projectPollsForUser(state.polls!, voterIds[0]!, false, readsAll)[0]
    ).toMatchObject({ modelAnswer: undefined });
    expect(
      projectPollsForUser(state.polls!, hostId, true, readsAll)[0]
    ).toMatchObject({
      modelAnswer: quiz.modelAnswer,
    });
  });

  it("analyzes every answer for a room manager whatever each author's Mira choice", () => {
    const input = (state: RoomServiceState) =>
      applyRoomPolls(state, host, { action: 'poll.analysis.input', pollId })
        .body as { answers?: { text: string }[]; current?: true };
    const both = ['Answer 0', 'Answer 1'];
    expect(
      input(answered([voterIds[0]!])).answers?.map(({ text }) => text)
    ).toEqual(both);
    expect(input(answered([])).answers?.map(({ text }) => text)).toEqual(both);
    const pending = answered();
    pending.miraRoom = {
      ...pending.miraRoom!,
      pending: { [voterIds[1]!]: {} },
    } as RoomServiceState['miraRoom'];
    expect(input(pending).answers?.map(({ text }) => text)).toEqual(both);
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
    // A released lease marks a failure, so only a manager's request runs
    // again at once.
    expect(
      applyRoomPolls(released, host, {
        action: 'poll.analysis.input',
        pollId,
        explicit: true,
      }).status ?? 200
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
    const managerView = projectPollsForUser(
      state.polls!,
      hostId,
      true,
      readsAll
    )[0]!;
    expect(managerView.analysis?.data.clusters[0]?.responseIds).toEqual(ids);
    expect(managerView.analysis?.authors).toEqual({});
    expect(managerView.analysis?.quotes).toEqual({ [ids[0]!]: 'Answer 0' });
    expect(
      projectPollsForUser(state.polls!, voterIds[1]!, false, readsAll)[0]!
        .analysis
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
      projectPollsForUser(state.polls!, voterIds[1]!, false, readsAll)[0]!
        .analysis
    ).toBeUndefined();
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, resultsVisible: true })),
    };
    const roomView = projectPollsForUser(
      state.polls!,
      voterIds[1]!,
      false,
      readsAll
    )[0]!;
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
    // Unsharing tells every client to drop the participants' report now.
    const unshared = applyRoomPolls(state, host, {
      action: 'poll.analysis_share',
      pollId,
      shared: false,
    });
    expect(unshared).toMatchObject({
      messages: [{ type: 'polls.changed', pollId, analysisWithdrawn: true }],
    });
    const reshared = applyRoomPolls(unshared.state, host, {
      action: 'poll.analysis_share',
      pollId,
      shared: true,
    });
    expect(reshared).toMatchObject({
      messages: [{ type: 'polls.changed', pollId }],
    });
    expect(JSON.stringify(reshared)).not.toContain('analysisWithdrawn');
  });

  it('keeps an analysis when an author turns Mira off and refreshes once an answer is replaced', () => {
    let state = answered();
    const { answers, answerHash } = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).body as { answers: { id: string }[]; answerHash: string };
    const ids = answers.map(({ id }) => id);
    for (const command of [
      {
        action: 'poll.analysis.save',
        pollId,
        answerHash,
        answerCount: 2,
        analysis: analysis(ids),
      },
      { action: 'poll.analysis_share', pollId, shared: true },
      { action: 'poll.analysis_reveal', pollId, responseId: ids[0]! },
    ] as const)
      state = applyRoomPolls(state, host, command).state;
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, resultsVisible: true })),
    };
    // Voter 0, the highlighted and revealed author, turns Mira off.
    state.miraRoom = {
      ...state.miraRoom!,
      pending: { [voterIds[0]!]: {} },
    } as RoomServiceState['miraRoom'];
    const view = (manage: boolean) =>
      (
        applyRoomPolls(state, manage ? host : voters[1]!, {
          action: 'poll.list',
        }).body as { polls: { analysis?: Record<string, unknown> }[] }
      ).polls[0]!.analysis;
    // A manager's analysis still covers the answer, for the host and room.
    expect(JSON.stringify(view(false))).toContain('Answer 0');
    expect(JSON.stringify(view(true))).toContain(ids[0]!);
    expect(
      applyRoomPolls(state, host, { action: 'poll.analysis.input', pollId })
        .body
    ).toEqual({ current: true });
    // Voter 0 replaces their answer: the room withholds the report that
    // cites the old one, and the next input no longer sends it.
    state = applyRoomPolls(state, voters[0]!, {
      action: 'poll.vote',
      pollId,
      response: { type: 'long_answer', text: 'Answer 0, revised' },
    }).state;
    expect(view(false)).toBeUndefined();
    expect(JSON.stringify(view(true))).not.toContain('"Answer 0"');
    const next = (
      applyRoomPolls(state, host, { action: 'poll.analysis.input', pollId })
        .body as { answers?: { id: string; text: string }[] }
    ).answers!;
    expect(next.map(({ text }) => text)).toEqual([
      'Answer 1',
      'Answer 0, revised',
    ]);
    expect(next.map(({ id }) => id)).not.toContain(ids[0]);
  });

  it('keeps exports to the analysis and summaries to authors who are on', () => {
    let state = answered();
    const { answers, answerHash } = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).body as { answers: { id: string }[]; answerHash: string };
    const ids = answers.map(({ id }) => id);
    for (const command of [
      {
        action: 'poll.analysis.save',
        pollId,
        answerHash,
        answerCount: 2,
        analysis: analysis([ids[0]!]),
      },
      { action: 'poll.analysis_share', pollId, shared: true },
    ] as const)
      state = applyRoomPolls(state, host, command).state;
    // Voter 1, never cited, turns Mira off.
    state.miraRoom = {
      ...state.miraRoom!,
      pending: { [voterIds[1]!]: {} },
    } as RoomServiceState['miraRoom'];
    const exported = JSON.stringify(
      applyRoomPolls(state, host, {
        action: 'poll.export',
        pollId,
        format: 'json',
      }).body
    );
    expect(exported).not.toContain('answerHash');
    expect(exported).not.toContain('revealed');
    expect(exported).not.toContain('"names"');
    expect(JSON.stringify(exportPollJson(state.polls![0]!))).not.toContain(
      `"quotes":{"${ids[0]}"`
    );
    // Summaries keep the per-author Mira fence.
    const summary = JSON.stringify(
      applyRoomPolls(state, host, { action: 'poll.summary', pollId }).body
    );
    expect(summary).toContain('Answer 0');
    expect(summary).not.toContain('Answer 1');
  });

  it.each([
    ['open_text', 'Typed by voter'],
    ['word_cloud', 'osmosis'],
  ] as const)(
    'sends %s text to Mira summaries only from authors who are on',
    (type, text) => {
      const typed = { ...quiz, type } as unknown as RoomPoll;
      let state: RoomServiceState = {
        ...room([voterIds[0]!]),
        polls: [typed],
      };
      voters.forEach((voter, index) => {
        state = applyRoomPolls(state, voter, {
          action: 'poll.vote',
          pollId,
          response: { type, text: `${text} ${index}` },
        }).state;
      });
      const summary = JSON.stringify(
        applyRoomPolls(state, host, { action: 'poll.summary', pollId }).body
      );
      expect(summary.toLowerCase()).toContain(`${text} 0`.toLowerCase());
      expect(summary.toLowerCase()).not.toContain(`${text} 1`.toLowerCase());
    }
  );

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

  it('stores how many answers the model read only when it read a sample', () => {
    const save = (sampledCount?: number) => {
      const input = applyRoomPolls(answered(), host, {
        action: 'poll.analysis.input',
        pollId,
      });
      // The input tells the server this room stores the sampled count.
      expect(input.body).toMatchObject({ acceptsSampledCount: true });
      const { answers, answerHash } = input.body as {
        answers: { id: string }[];
        answerHash: string;
      };
      return applyRoomPolls(input.state, host, {
        action: 'poll.analysis.save',
        pollId,
        answerHash,
        answerCount: 2,
        ...(sampledCount === undefined ? {} : { sampledCount }),
        analysis: analysis(answers.slice(-1).map(({ id }) => id)),
      }).state.polls!;
    };
    const sampled = save(1);
    expect(sampled[0]!.analysis).toMatchObject({
      answerCount: 2,
      sampledCount: 1,
    });
    expect(
      projectPollsForUser(sampled, hostId, true, readsAll)[0]!.analysis
    ).toMatchObject({ answerCount: 2, sampledCount: 1 });
    // Reading every answer, or a save without the field, stores no sample.
    expect(save(2)[0]!.analysis).not.toHaveProperty('sampledCount');
    expect(save()[0]!.analysis).not.toHaveProperty('sampledCount');
  });

  it('analyzes from the first answer and refreshes on any new answer', () => {
    let state = room();
    state = applyRoomPolls(state, voters[0]!, {
      action: 'poll.vote',
      pollId,
      response: { type: 'long_answer', text: 'Answer 0' },
    }).state;
    // A participant cannot ask for the analysis input, even with one answer.
    expect(
      applyRoomPolls(state, voters[1]!, {
        action: 'poll.analysis.input',
        pollId,
      }).status
    ).toBe(403);
    const first = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    });
    const { answers, answerHash } = first.body as {
      answers: { id: string }[];
      answerHash: string;
    };
    expect(answers).toHaveLength(1);
    state = applyRoomPolls(first.state, host, {
      action: 'poll.analysis.save',
      pollId,
      answerHash,
      answerCount: 1,
      analysis: analysis(answers.map(({ id }) => id)),
    }).state;
    state = applyRoomPolls(state, voters[1]!, {
      action: 'poll.vote',
      pollId,
      response: { type: 'long_answer', text: 'Answer 1' },
    }).state;
    // One new answer on a running question is enough for a fresh run.
    const next = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    }).body as { answers?: unknown[] };
    expect(next.answers).toHaveLength(2);
  });

  it('names the authors behind each answer group for managers of a named question only', () => {
    // Only voter 0 has Mira on; the manager's analysis still covers both.
    let state = answered([voterIds[0]!]);
    const list = (token: typeof host) =>
      (
        applyRoomPolls(state, token, { action: 'poll.list' }).body as {
          polls: ProjectedPoll[];
        }
      ).polls[0]!;
    expect(list(host).analysisCurrent).toBe(false);
    const input = applyRoomPolls(state, host, {
      action: 'poll.analysis.input',
      pollId,
    });
    const body = input.body as {
      answers: { id: string }[];
      answerHash: string;
    };
    const ids = body.answers.map(({ id }) => id);
    state = input.state;
    for (const command of [
      {
        action: 'poll.analysis.save',
        pollId,
        answerHash: body.answerHash,
        answerCount: 2,
        analysis: analysis(ids),
      },
      { action: 'poll.analysis_share', pollId, shared: true },
    ] as const)
      state = applyRoomPolls(state, host, command).state;
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, resultsVisible: true })),
    };
    expect(list(host)).toMatchObject({
      analysisCurrent: true,
      analysis: {
        answerCount: 2,
        names: { [ids[0]!]: 'Name 1', [ids[1]!]: 'Name 2' },
      },
    });
    // The manager's preview of the room's copy and the room never get names.
    expect(list(host).roomAnalysis).toBeDefined();
    expect(list(host).roomAnalysis).not.toHaveProperty('names');
    for (const voter of voters) {
      const seen = list(voter);
      // The participant does receive the shared report, without names.
      expect(seen.analysis?.data.clusters).toHaveLength(1);
      expect(seen.analysis).not.toHaveProperty('names');
      expect(seen).not.toHaveProperty('analysisCurrent');
      expect(JSON.stringify(seen)).not.toContain('"names"');
      expect(JSON.stringify(seen)).not.toContain('Name 2');
    }
    for (const reader of [() => true, () => false])
      expect(
        projectPollsForUser(state.polls!, voterIds[0]!, false, reader)[0]!
          .analysis ?? {}
      ).not.toHaveProperty('names');
    // An anonymous question never names anyone, even for managers.
    state = {
      ...state,
      polls: state.polls!.map((poll) => ({ ...poll, anonymous: true })),
    };
    expect(list(host).analysis).not.toHaveProperty('names');
  });

  it('tells a racing request when the analysis lease frees up', () => {
    const leased = applyRoomPolls(
      answered(),
      host,
      { action: 'poll.analysis.input', pollId },
      1_000
    ).state;
    const racing = applyRoomPolls(
      leased,
      host,
      { action: 'poll.analysis.input', pollId },
      31_000
    );
    expect(racing.status).toBe(409);
    expect(racing.body).toEqual({
      error: 'Analysis in progress',
      code: 'POLL_ANALYSIS_BUSY',
      retryAfterSeconds: 60,
    });
    // An abandoned lease expires on its own. It counts as a failure, so
    // only a manager's request runs again before the cooldown ends.
    expect(
      applyRoomPolls(
        leased,
        host,
        { action: 'poll.analysis.input', pollId },
        91_001
      ).body
    ).toMatchObject({ code: 'POLL_ANALYSIS_COOLDOWN' });
    expect(
      applyRoomPolls(
        leased,
        host,
        { action: 'poll.analysis.input', pollId, explicit: true },
        91_001
      ).status ?? 200
    ).toBe(200);
  });
});
