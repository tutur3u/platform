import { z } from 'zod';
import type { RoomPoll } from './room-polls';

/** Longest short answer, in characters. */
export const SHORT_ANSWER_MAX = 280;
/** Longest long answer, in characters. */
export const LONG_ANSWER_MAX = 2000;
/** New answers that make a live analysis worth refreshing. */
export const ANALYSIS_REFRESH_EVERY = 5;

const line = (max: number) => z.string().trim().min(1).max(max);
const responseId = z.string().min(1).max(64);

/**
 * Mira's room-wide reading of free-text answers. Every list is bounded so a
 * stored analysis stays small, and answers are referenced only by response
 * ID; the room adds a name only after a host reveals it.
 */
export const pollAnalysisSchema = z.strictObject({
  summary: line(600),
  clusters: z
    .array(
      z.strictObject({
        label: line(60),
        description: line(240),
        verdict: z.enum(['correct', 'partial', 'incorrect', 'other']),
        responseIds: z.array(responseId).max(500),
      })
    )
    .max(8),
  trends: z.array(line(240)).max(5),
  misconceptions: z
    .array(
      z.strictObject({
        text: line(240),
        responseIds: z.array(responseId).max(500),
      })
    )
    .max(5),
  strengths: z.array(line(240)).max(5),
  gaps: z.array(line(240)).max(5),
  highlights: z.array(z.strictObject({ responseId, reason: line(240) })).max(3),
  nextSteps: z.array(line(240)).max(5),
  illustration: z
    .strictObject({
      title: line(80),
      kind: z.enum(['flow', 'compare', 'cycle']),
      nodes: z.array(line(40)).min(2).max(6),
    })
    .nullable(),
});
export type PollAnalysis = z.infer<typeof pollAnalysisSchema>;

export type StoredPollAnalysis = {
  data: PollAnalysis;
  answerCount: number;
  answerHash: string;
  generatedAt: number;
  shared: boolean;
  /** Response IDs whose author a host chose to show. */
  revealed: string[];
};

export type ProjectedPollAnalysis = Omit<
  StoredPollAnalysis,
  'answerHash' | 'revealed'
> & {
  /** Author names for revealed highlights only. */
  authors: Record<string, string>;
  /** The text of each highlighted answer. */
  quotes: Record<string, string>;
};

type AnswerResponse = {
  id?: string;
  userId: string;
  displayName: string;
  response: { type: string; text?: string };
};

export const isAnswerPollType = (type: string) =>
  type === 'short_answer' || type === 'long_answer';

/** Free-text answers in submission order, keyed by their response ID. */
export function pollAnswerEntries(responses: readonly AnswerResponse[]) {
  return responses.flatMap(({ id, response }) =>
    id && isAnswerPollType(response.type) && response.text
      ? [{ id, text: response.text }]
      : []
  );
}

/** A stable digest of the answer set, so an unchanged set is never re-sent. */
export function pollAnswerHash(
  entries: readonly { id: string; text: string }[]
) {
  let hash = 0x811c9dc5;
  for (const { id, text } of [...entries].sort((a, b) =>
    a.id.localeCompare(b.id)
  ))
    for (const char of `${id}\u0000${text}\u0001`) {
      hash ^= char.codePointAt(0) ?? 0;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  return `${entries.length}:${hash.toString(16)}`;
}

/** Drops references to answers that are not in this poll. */
export function boundPollAnalysis(
  data: PollAnalysis,
  known: ReadonlySet<string>
): PollAnalysis {
  const keep = (ids: string[]) => ids.filter((id) => known.has(id));
  return {
    ...data,
    clusters: data.clusters.map((cluster) => ({
      ...cluster,
      responseIds: keep(cluster.responseIds),
    })),
    misconceptions: data.misconceptions.map((item) => ({
      ...item,
      responseIds: keep(item.responseIds),
    })),
    highlights: data.highlights.filter(({ responseId: id }) => known.has(id)),
  };
}

export function projectPollAnalysis(
  analysis: StoredPollAnalysis | undefined,
  responses: readonly AnswerResponse[],
  canManage: boolean,
  anonymous: boolean
): ProjectedPollAnalysis | undefined {
  if (!analysis || (!canManage && !analysis.shared)) return undefined;
  const { answerHash: _, revealed, ...rest } = analysis;
  const authors: Record<string, string> = {};
  if (!anonymous)
    for (const id of revealed) {
      const name = responses.find((entry) => entry.id === id)?.displayName;
      if (name) authors[id] = name;
    }
  const quotes: Record<string, string> = {};
  for (const { responseId } of analysis.data.highlights) {
    const text = responses.find((entry) => entry.id === responseId)?.response
      .text;
    if (text) quotes[responseId] = text;
  }
  return { ...rest, authors, quotes };
}

export const pollAnalysisCommands = [
  z.strictObject({
    action: z.literal('poll.analysis.input'),
    pollId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('poll.analysis.save'),
    pollId: z.uuid(),
    answerHash: z.string().max(40),
    answerCount: z.number().int().nonnegative().max(500),
    analysis: pollAnalysisSchema,
  }),
  z.strictObject({
    action: z.literal('poll.analysis_share'),
    pollId: z.uuid(),
    shared: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('poll.analysis_reveal'),
    pollId: z.uuid(),
    responseId,
  }),
] as const;

type AnalysisCommand = z.infer<(typeof pollAnalysisCommands)[number]>;
type AnalysisResult =
  | { error: string; status: number }
  | { body: unknown }
  | { poll: RoomPoll };

/**
 * Room-side analysis commands. The room's poll managers reach them; the
 * input and save commands come only from the server's analysis action.
 */
export function applyPollAnalysis(
  poll: RoomPoll,
  command: AnalysisCommand,
  now: number
): AnalysisResult {
  if (!isAnswerPollType(poll.type))
    return { error: 'Poll has no answers to analyze', status: 409 };
  const answers = pollAnswerEntries(poll.responses);
  const known = new Set(answers.map(({ id }) => id));
  switch (command.action) {
    case 'poll.analysis.input':
      if (poll.status === 'draft')
        return { error: 'Poll has not launched', status: 409 };
      return {
        body: {
          question: poll.question,
          type: poll.type,
          status: poll.status,
          modelAnswer: 'modelAnswer' in poll ? poll.modelAnswer : undefined,
          answers,
          answerHash: pollAnswerHash(answers),
          analyzed: poll.analysis
            ? {
                answerHash: poll.analysis.answerHash,
                answerCount: poll.analysis.answerCount,
              }
            : null,
        },
      };
    case 'poll.analysis.save':
      return {
        poll: {
          ...poll,
          analysis: {
            data: boundPollAnalysis(command.analysis, known),
            answerCount: command.answerCount,
            answerHash: command.answerHash,
            generatedAt: now,
            shared: poll.analysis?.shared ?? false,
            revealed: (poll.analysis?.revealed ?? []).filter((id) =>
              known.has(id)
            ),
          },
        },
      };
    case 'poll.analysis_share':
      if (!poll.analysis) return { error: 'Analysis not found', status: 404 };
      return {
        poll: {
          ...poll,
          analysis: { ...poll.analysis, shared: command.shared },
        },
      };
    case 'poll.analysis_reveal':
      if (!poll.analysis || poll.anonymous || !known.has(command.responseId))
        return { error: 'Answer not found', status: 404 };
      return {
        poll: {
          ...poll,
          analysis: {
            ...poll.analysis,
            revealed: [
              ...new Set([...poll.analysis.revealed, command.responseId]),
            ].slice(-20),
          },
        },
      };
  }
}
