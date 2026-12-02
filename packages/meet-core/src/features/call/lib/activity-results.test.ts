import { describe, expect, it } from 'vitest';
import {
  meetActivityResultActionSchema,
  meetActivityResultsSchema,
  resultMark,
  summarizeMeetResults,
} from './activity-results';

const ATTEMPT_A = '00000000-0000-4000-8000-00000000000a';
const ATTEMPT_B = '00000000-0000-4000-8000-00000000000b';
const ALIAS_1 = '00000000-0000-4000-8000-000000000101';
const ALIAS_2 = '00000000-0000-4000-8000-000000000102';
const ALIAS_3 = '00000000-0000-4000-8000-000000000103';

let next = 0;
const uuid = () =>
  `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;

function attempt(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    ws_id: uuid(),
    meeting_id: uuid(),
    attempt_id: uuid(),
    activity_instance_id: null,
    activity_kind: 'live-assessment',
    title: 'Check-in',
    item_count: 2,
    finalized_at: '2026-12-03T01:00:00Z',
    released_at: null,
    released_by: null,
    created_at: '2026-12-03T00:50:00Z',
    ...overrides,
  };
}

function result(
  attemptRef: string,
  alias: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id: uuid(),
    attempt_ref: attemptRef,
    item_id: uuid(),
    item_position: 0,
    item_kind: 'short',
    item_prompt: 'Why?',
    participant_alias: alias,
    account_id: null,
    participant_name:
      alias === ALIAS_1 ? 'An' : alias === ALIAS_2 ? 'Binh' : null,
    answer: 'Because',
    choice: null,
    correct: null,
    revision: 1,
    score: null,
    feedback: null,
    graded_by: null,
    graded_at: null,
    released_at: null,
    ai_feedback: null,
    ai_feedback_revision: null,
    ai_feedback_generated_at: null,
    ...overrides,
  };
}

function manager(attempts: unknown[], results: unknown[]) {
  const parsed = meetActivityResultsSchema.parse({
    role: 'manager',
    attempts,
    results,
  });
  if (parsed.role !== 'manager') throw new Error('expected manager');
  return parsed;
}

describe('meetActivityResultsSchema', () => {
  it('parses the participant payload without manager-only fields', () => {
    const parsed = meetActivityResultsSchema.parse({
      role: 'participant',
      attempts: [
        {
          id: ATTEMPT_A,
          activity_kind: 'quiz',
          title: 'Quiz',
          item_count: 1,
          released_at: '2026-12-03T02:00:00Z',
          created_at: '2026-12-03T01:00:00Z',
        },
      ],
      results: [
        {
          ...result(ATTEMPT_A, ALIAS_1, {
            score: 80,
            released_at: '2026-12-03T02:00:00Z',
          }),
        },
      ],
    });
    expect(parsed.role).toBe('participant');
    expect(parsed.results[0]).not.toHaveProperty('participant_alias');
    expect(parsed.results[0]).not.toHaveProperty('ai_feedback');
  });

  it('rejects an unknown role', () => {
    expect(
      meetActivityResultsSchema.safeParse({
        role: 'guest',
        attempts: [],
        results: [],
      }).success
    ).toBe(false);
  });
});

describe('meetActivityResultActionSchema', () => {
  it('accepts a grade that clears a mark', () => {
    expect(
      meetActivityResultActionSchema.safeParse({
        action: 'grade',
        resultId: ALIAS_1,
        revision: 2,
        score: null,
      }).success
    ).toBe(true);
  });

  it('rejects out-of-range scores and extra keys', () => {
    for (const body of [
      { action: 'grade', resultId: ALIAS_1, revision: 0, score: 101 },
      { action: 'grade', resultId: ALIAS_1, revision: 0, score: 1.234 },
      {
        action: 'release',
        attemptRef: ATTEMPT_A,
        released: true,
        actorId: ALIAS_2,
      },
    ])
      expect(meetActivityResultActionSchema.safeParse(body).success).toBe(
        false
      );
  });
});

describe('resultMark', () => {
  it('prefers a teacher score over an auto mark', () => {
    expect(resultMark({ score: 40, correct: true })).toBe(40);
    expect(resultMark({ score: null, correct: true })).toBe(100);
    expect(resultMark({ score: null, correct: false })).toBe(0);
    expect(resultMark({ score: null, correct: null })).toBeNull();
  });
});

describe('summarizeMeetResults', () => {
  it('returns zeros for a meeting without activity', () => {
    const overview = summarizeMeetResults(manager([], []));
    expect(overview).toMatchObject({
      participants: 0,
      activities: 0,
      completed: 0,
      average: null,
      needsMarking: 0,
    });
    expect(Object.values(overview.distribution)).toEqual([0, 0, 0, 0, 0]);
  });

  it('weighs each learner once in the class average and distribution', () => {
    const overview = summarizeMeetResults(
      manager(
        [
          attempt(ATTEMPT_A, { released_at: '2026-12-03T02:00:00Z' }),
          attempt(ATTEMPT_B, { finalized_at: null }),
        ],
        [
          // An: 100 and 80 across two items -> 90.
          result(ATTEMPT_A, ALIAS_1, { score: 100 }),
          result(ATTEMPT_A, ALIAS_1, {
            item_kind: 'choice',
            answer: null,
            choice: 1,
            correct: null,
            score: 80,
          }),
          // Binh: one wrong choice -> 0.
          result(ATTEMPT_A, ALIAS_2, {
            item_kind: 'choice',
            answer: null,
            choice: 2,
            correct: false,
          }),
          // Unnamed guest: written answer still waiting for a mark.
          result(ATTEMPT_B, ALIAS_3),
        ]
      )
    );

    expect(overview.participants).toBe(3);
    expect(overview.activities).toBe(2);
    expect(overview.completed).toBe(1);
    expect(overview.average).toBe(45);
    expect(overview.needsMarking).toBe(1);
    expect(overview.distribution).toEqual({
      below50: 1,
      from50: 0,
      from65: 0,
      from80: 0,
      from90: 1,
    });
    expect(overview.attempts.map((row) => row.status)).toEqual([
      'released',
      'live',
    ]);
    expect(overview.attempts[0]).toMatchObject({
      participants: 2,
      answered: 3,
      needsMarking: 0,
      average: 60,
    });
    expect(overview.learners.map((row) => row.name)).toEqual([
      null,
      'An',
      'Binh',
    ]);
    expect(overview.learners[1]).toMatchObject({
      answered: 2,
      marked: 2,
      average: 90,
      attempts: 1,
    });
  });
});
