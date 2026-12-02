import { z } from 'zod';

/**
 * Wire contract for Meet activity results (`private.meet_activity_*`). The
 * database decides the caller's role: managers see every attempt and result,
 * everyone else sees only their own released rows. The client never infers a
 * role from anything but `role`.
 */

export const MEET_RESULT_ACTIVITY_KINDS = [
  'live-assessment',
  'quiz',
  'live-game',
] as const;
export const MEET_RESULT_ITEM_KINDS = [
  'short',
  'long',
  'choice',
  'round',
] as const;

const timestamp = z.string().min(1);
const nullableTimestamp = timestamp.nullable();
// numeric(5,2) arrives as a JSON number from to_jsonb.
const score = z.coerce.number().min(0).max(100);

const participantAttemptSchema = z.object({
  id: z.uuid(),
  activity_kind: z.enum(MEET_RESULT_ACTIVITY_KINDS),
  title: z.string(),
  item_count: z.number().int().min(0),
  released_at: nullableTimestamp,
  created_at: timestamp,
});

const managerAttemptSchema = participantAttemptSchema.extend({
  attempt_id: z.uuid(),
  activity_instance_id: z.uuid().nullable(),
  finalized_at: nullableTimestamp,
  released_by: z.uuid().nullable(),
});

const participantResultSchema = z.object({
  id: z.uuid(),
  attempt_ref: z.uuid(),
  item_id: z.uuid(),
  item_position: z.number().int().min(0),
  item_kind: z.enum(MEET_RESULT_ITEM_KINDS),
  item_prompt: z.string(),
  answer: z.string().nullable(),
  choice: z.number().int().nullable(),
  correct: z.boolean().nullable(),
  score: score.nullable(),
  feedback: z.string().nullable(),
  graded_at: nullableTimestamp,
  released_at: nullableTimestamp,
});

const managerResultSchema = participantResultSchema.extend({
  participant_alias: z.uuid(),
  account_id: z.uuid().nullable(),
  participant_name: z.string().nullable(),
  revision: z.number().int().min(0),
  graded_by: z.uuid().nullable(),
  ai_feedback: z.string().nullable(),
  ai_feedback_revision: z.number().int().nullable(),
  ai_feedback_generated_at: nullableTimestamp,
});

export const meetActivityResultsSchema = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('manager'),
    attempts: z.array(managerAttemptSchema),
    results: z.array(managerResultSchema),
  }),
  z.object({
    role: z.literal('participant'),
    attempts: z.array(participantAttemptSchema),
    results: z.array(participantResultSchema),
  }),
]);

export type MeetActivityResults = z.infer<typeof meetActivityResultsSchema>;
export type MeetManagerResults = Extract<
  MeetActivityResults,
  { role: 'manager' }
>;
export type MeetManagerAttempt = MeetManagerResults['attempts'][number];
export type MeetManagerResult = MeetManagerResults['results'][number];
export type MeetParticipantResults = Extract<
  MeetActivityResults,
  { role: 'participant' }
>;

export const meetActivityResultActionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('release'),
    attemptRef: z.uuid(),
    released: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('grade'),
    resultId: z.uuid(),
    revision: z.number().int().min(0),
    score: z.number().min(0).max(100).multipleOf(0.01).nullable(),
    feedback: z.string().trim().max(400).nullable().optional(),
  }),
]);

export type MeetActivityResultAction = z.infer<
  typeof meetActivityResultActionSchema
>;

export const MEET_RESULT_GRADE_BUCKETS = [
  'below50',
  'from50',
  'from65',
  'from80',
  'from90',
] as const;
export type MeetResultGradeBucket = (typeof MEET_RESULT_GRADE_BUCKETS)[number];

export function gradeBucket(value: number): MeetResultGradeBucket {
  if (value >= 90) return 'from90';
  if (value >= 80) return 'from80';
  if (value >= 65) return 'from65';
  if (value >= 50) return 'from50';
  return 'below50';
}

/** A result's mark: a teacher score wins; an auto-marked choice is 0 or 100. */
export function resultMark(result: {
  score: number | null;
  correct: boolean | null;
}) {
  if (result.score !== null) return result.score;
  if (result.correct !== null) return result.correct ? 100 : 0;
  return null;
}

function average(values: number[]) {
  if (values.length === 0) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return Math.round((total / values.length) * 10) / 10;
}

export type MeetResultsParticipantSummary = {
  alias: string;
  name: string | null;
  answered: number;
  marked: number;
  average: number | null;
  attempts: number;
};

export type MeetResultsAttemptSummary = {
  attempt: MeetManagerAttempt;
  participants: number;
  answered: number;
  needsMarking: number;
  average: number | null;
  status: 'live' | 'sealed' | 'released';
};

export type MeetResultsOverview = {
  participants: number;
  activities: number;
  completed: number;
  average: number | null;
  needsMarking: number;
  distribution: Record<MeetResultGradeBucket, number>;
  attempts: MeetResultsAttemptSummary[];
  learners: MeetResultsParticipantSummary[];
};

/**
 * Class-level summary for the host. A participant's grade is the mean of
 * their marked items; the class average and distribution use those per-person
 * means so a learner who answered more items does not weigh more.
 */
export function summarizeMeetResults(
  data: MeetManagerResults
): MeetResultsOverview {
  const learners = new Map<
    string,
    {
      name: string | null;
      answered: number;
      marks: number[];
      attempts: Set<string>;
    }
  >();
  const attemptRows = new Map<string, MeetManagerResult[]>();

  for (const result of data.results) {
    const rows = attemptRows.get(result.attempt_ref) ?? [];
    rows.push(result);
    attemptRows.set(result.attempt_ref, rows);

    const learner = learners.get(result.participant_alias) ?? {
      name: result.participant_name,
      answered: 0,
      marks: [],
      attempts: new Set<string>(),
    };
    learner.name ??= result.participant_name;
    learner.attempts.add(result.attempt_ref);
    if (result.answer !== null || result.choice !== null) learner.answered += 1;
    const mark = resultMark(result);
    if (mark !== null) learner.marks.push(mark);
    learners.set(result.participant_alias, learner);
  }

  const attempts = data.attempts.map((attempt) => {
    const rows = attemptRows.get(attempt.id) ?? [];
    const marks = rows.flatMap((row) => {
      const mark = resultMark(row);
      return mark === null ? [] : [mark];
    });
    return {
      attempt,
      participants: new Set(rows.map((row) => row.participant_alias)).size,
      answered: rows.filter((row) => row.answer !== null || row.choice !== null)
        .length,
      needsMarking: rows.filter(needsMarking).length,
      average: average(marks),
      status: attempt.released_at
        ? 'released'
        : attempt.finalized_at
          ? 'sealed'
          : 'live',
    } satisfies MeetResultsAttemptSummary;
  });

  const learnerSummaries = [...learners.entries()]
    .map(([alias, learner]) => ({
      alias,
      name: learner.name,
      answered: learner.answered,
      marked: learner.marks.length,
      average: average(learner.marks),
      attempts: learner.attempts.size,
    }))
    .sort(
      (a, b) =>
        (a.name ?? '').localeCompare(b.name ?? '') ||
        a.alias.localeCompare(b.alias)
    );

  const distribution = Object.fromEntries(
    MEET_RESULT_GRADE_BUCKETS.map((bucket) => [bucket, 0])
  ) as Record<MeetResultGradeBucket, number>;
  const means: number[] = [];
  for (const learner of learnerSummaries) {
    if (learner.average === null) continue;
    means.push(learner.average);
    distribution[gradeBucket(learner.average)] += 1;
  }

  return {
    participants: learnerSummaries.length,
    activities: data.attempts.length,
    completed: data.attempts.filter((attempt) => attempt.finalized_at).length,
    average: average(means),
    needsMarking: data.results.filter(needsMarking).length,
    distribution,
    attempts,
    learners: learnerSummaries,
  };
}

/** A written answer that has no teacher score yet. */
export function needsMarking(result: MeetManagerResult) {
  return (
    result.item_kind !== 'choice' &&
    result.item_kind !== 'round' &&
    result.answer !== null &&
    result.score === null
  );
}
