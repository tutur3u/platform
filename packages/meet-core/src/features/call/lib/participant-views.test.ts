import { describe, expect, it } from 'vitest';
import {
  arena,
  host,
  ok,
  player,
  setup,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import {
  projectPollsForUser,
  type RoomPoll,
} from '../../../../../realtime/src/meet/room-polls';
import type { RoomServiceState } from '../../../../../realtime/src/meet/room-service';
import { participantArenaView, participantPolls } from './participant-views';
import { applyPollPatch, type PollChangedMessage } from './polls-client';

const allAnswer = { answerMode: 'all_answer', playMode: 'individual' } as const;

// Player 3 never answers or wagers, so the room's own projection for them is
// exactly what the host's preview claims to show.
const OBSERVER = 3;

function expectPreviewMatchesRoom(state: RoomServiceState, label: string) {
  const preview = participantArenaView(view(state, 0, true));
  const room = view(state, OBSERVER);
  expect(preview.canManage, label).toBe(false);
  expect(preview.meta, label).toEqual(room.meta);
  expect(preview.tiles, label).toEqual(room.tiles);
  expect(preview.finalTile, label).toEqual(room.finalTile);
}

describe('participantArenaView', () => {
  it('matches the room projection for a player who has not acted, in every phase', () => {
    let state = setup(allAnswer);
    expectPreviewMatchesRoom(state, 'board');

    const [normal, bonus] = arena(state).tiles;
    state = ok(state, host, {
      action: 'arena.pickTile',
      tileId: normal!.id,
      source: 'host',
    });
    expectPreviewMatchesRoom(state, 'active tile, no answers');
    state = ok(state, player(1), {
      action: 'arena.answer',
      tileId: normal!.id,
      answer: { optionId: normal!.question.options![0]!.id },
    });
    expectPreviewMatchesRoom(state, 'active tile, one answer');
    state = ok(state, host, { action: 'arena.revealTile', tileId: normal!.id });
    expectPreviewMatchesRoom(state, 'revealed tile');

    state = ok(state, host, {
      action: 'arena.pickTile',
      tileId: bonus!.id,
      source: 'host',
    });
    expectPreviewMatchesRoom(state, 'active bonus tile, no wager');
    state = ok(state, player(1), {
      action: 'arena.wager',
      tileId: bonus!.id,
      amount: 100,
    });
    expectPreviewMatchesRoom(state, 'active bonus tile, another wager');
    state = ok(state, host, { action: 'arena.revealTile', tileId: bonus!.id });
    expectPreviewMatchesRoom(state, 'revealed bonus tile');

    state = ok(state, host, { action: 'arena.startFinalRound' });
    const finalId = arena(state).finalTile!.id;
    expectPreviewMatchesRoom(state, 'final wager stage');
    state = ok(state, player(1), {
      action: 'arena.wager',
      tileId: finalId,
      amount: 100,
    });
    state = ok(state, host, {
      action: 'arena.startFinalRound',
      stage: 'answer',
    });
    expectPreviewMatchesRoom(state, 'final answer stage');
    state = ok(state, host, { action: 'arena.revealTile', tileId: finalId });
    expect(arena(state).phase).toBe('ended');
    expectPreviewMatchesRoom(state, 'ended');
  });
});

const choice = (overrides: Partial<RoomPoll>): RoomPoll =>
  ({
    id: 'choice',
    status: 'active',
    question: 'Which layer holds the stack?',
    anonymous: false,
    resultsVisible: false,
    type: 'single_choice',
    options: [
      { id: 'a', label: 'Heap' },
      { id: 'b', label: 'Stack' },
    ],
    responses: [
      {
        userId: 'voter-1',
        displayName: 'Voter One',
        response: { type: 'single_choice', optionId: 'b' },
      },
    ],
    ...overrides,
  }) as RoomPoll;

describe('participantPolls', () => {
  it('matches the room projection for a participant who has not voted', () => {
    const quizMeta = {
      timeLimitSec: 30,
      points: 10,
      explanation: 'The call stack.',
      correctOptionIds: ['b'],
    };
    const polls: RoomPoll[] = [
      choice({ id: 'draft', status: 'draft' }),
      choice({ id: 'hidden' }),
      choice({ id: 'shown', resultsVisible: true }),
      choice({ id: 'quiz-open', kind: 'quiz', quizMeta }),
      choice({
        id: 'quiz-shown',
        kind: 'quiz',
        quizMeta,
        resultsVisible: true,
      }),
      choice({ id: 'quiz-closed', kind: 'quiz', quizMeta, status: 'closed' }),
      {
        id: 'long',
        status: 'active',
        question: 'Why does a plant cell not burst?',
        anonymous: true,
        resultsVisible: true,
        type: 'long_answer',
        modelAnswer: 'The cell wall resists turgor pressure.',
        responses: [
          {
            userId: 'voter-1',
            displayName: 'Voter One',
            response: { type: 'long_answer', text: 'The wall pushes back.' },
          },
        ],
      } as RoomPoll,
      { ...choice({ id: 'closed-long' }), status: 'closed' },
    ];
    const preview = participantPolls(
      projectPollsForUser(polls, 'host', true, () => true)
    );
    const room = projectPollsForUser(polls, 'observer', false, () => true);
    expect(preview).toEqual(room);
    expect(preview.map(({ id }) => id)).not.toContain('draft');
  });
});

describe('participantPolls analysis', () => {
  const report = (shared: boolean) => ({
    data: {
      summary: 'Most answers name the cell wall.',
      clusters: [
        {
          label: 'Cell wall',
          description: 'Names the wall resisting pressure',
          verdict: 'correct',
          responseIds: ['r1', 'r2'],
        },
      ],
      trends: [],
      misconceptions: [],
      strengths: ['Correct direction of water movement'],
      gaps: [],
      highlights: [{ responseId: 'r1', reason: 'Explains turgor' }],
      nextSteps: ['Contrast with an animal cell'],
      illustration: null,
    },
    answerCount: 2,
    answerHash: 'hash',
    generatedAt: 1,
    shared,
    revealed: ['r1'],
    answerIds: ['r1', 'r2'],
  });
  const poll = (id: string, shared: boolean): RoomPoll =>
    ({
      id,
      status: 'active',
      question: 'Why does a plant cell not burst?',
      anonymous: false,
      resultsVisible: true,
      type: 'long_answer',
      responses: ['1', '2'].map((n) => ({
        id: `r${n}`,
        userId: `voter-${n}`,
        displayName: `Voter ${n}`,
        response: { type: 'long_answer', text: `Answer ${n}` },
      })),
      analysis: report(shared),
    }) as RoomPoll;
  const polls = [poll('shared', true), poll('unshared', false)];

  it.each([
    ['every author readable', () => true],
    ['one author turned Mira off', (userId: string) => userId !== 'voter-2'],
  ])('matches what participants receive when %s', (_label, canRead) => {
    const preview = participantPolls(
      projectPollsForUser(polls, 'host', true, canRead)
    );
    const room = projectPollsForUser(polls, 'observer', false, canRead);
    expect(preview).toEqual(room);
    // Managers keep counts that participants never get.
    expect(
      projectPollsForUser(polls, 'host', true, canRead)[0]?.analysis?.data
        .clusters[0]?.responseIds
    ).not.toEqual(room[0]?.analysis?.data.clusters[0]?.responseIds);
  });

  it('shows a shared report only, exactly as the room projects it', () => {
    const preview = participantPolls(
      projectPollsForUser(polls, 'host', true, () => true)
    );
    expect(preview[0]?.analysis?.data.clusters[0]?.responseIds).toEqual([
      '',
      '',
    ]);
    expect(preview[1]?.analysis).toBeUndefined();
  });

  it('never sends the preview report to participants themselves', () => {
    for (const poll of projectPollsForUser(
      polls,
      'observer',
      false,
      () => true
    ))
      expect(Object.hasOwn(poll, 'roomAnalysis')).toBe(false);
  });

  it('drops the report as soon as results are hidden, in the preview and for participants', () => {
    const hide = {
      type: 'polls.changed',
      pollId: 'shared',
      resultsVisible: false,
    } as PollChangedMessage;
    const managed = {
      canManage: true,
      polls: projectPollsForUser(polls, 'host', true, () => true),
    };
    const participant = {
      canManage: false,
      polls: projectPollsForUser(polls, 'observer', false, () => true),
    };
    expect(participant.polls[0]?.analysis).toBeDefined();

    const hostAfter = applyPollPatch(managed as never, hide);
    expect(hostAfter?.polls[0]?.analysis).toBeDefined();
    expect(hostAfter?.polls[0]?.roomAnalysis).toBeUndefined();
    expect(participantPolls(hostAfter!.polls)[0]?.analysis).toBeUndefined();
    expect(applyPollPatch(participant as never, hide)?.polls[0]?.analysis).toBe(
      undefined
    );

    // Even with a report still cached, hidden results show no report.
    const cached = managed.polls.map((poll) => ({
      ...poll,
      resultsVisible: false,
    }));
    expect(participantPolls(cached)[0]?.analysis).toBeUndefined();
  });

  it('shows no report once an author has turned Mira off', () => {
    const preview = participantPolls(
      projectPollsForUser(polls, 'host', true, (id) => id !== 'voter-2')
    );
    expect(preview.map(({ analysis }) => analysis)).toEqual([
      undefined,
      undefined,
    ]);
  });
});
