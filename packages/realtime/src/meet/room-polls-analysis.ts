import { z } from 'zod';
import type { RoomPoll } from './room-polls';

/** Longest short answer, in characters. */
export const SHORT_ANSWER_MAX = 280;
/** Longest long answer, in characters. */
export const LONG_ANSWER_MAX = 2000;
/**
 * New answers after which a host's device refreshes a running question's
 * analysis on its own. It only paces automatic refreshes: the first answer
 * starts an analysis, and a host can analyze any changed answer set.
 */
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

/** How long one analysis may hold a question before another can start. */
export const ANALYSIS_LEASE_MS = 90_000;
/** Room poll storage an analysis needs before a model call starts: room
 * for the largest stored analysis in multi-byte UTF-8. */
export const ANALYSIS_STORAGE_HEADROOM = 96_000;

export type StoredPollAnalysis = {
  data: PollAnalysis;
  answerCount: number;
  answerHash: string;
  generatedAt: number;
  shared: boolean;
  /** Response IDs whose author a host chose to show. */
  revealed: string[];
  /**
   * Every readable answer ID when the analysis was saved. Its text can draw
   * on answers it never cites, so withdrawal is checked against this set.
   */
  answerIds?: string[];
};

export type ProjectedPollAnalysis = Omit<
  StoredPollAnalysis,
  'answerHash' | 'revealed' | 'answerIds'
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

/**
 * Free-text answers in submission order, keyed by their response ID. With
 * `canRead`, only answers whose author Mira may read are kept, so an answer
 * from a guest or member whose room Mira choice is off never reaches the
 * provider, is never counted, and can never be highlighted or revealed.
 */
export function pollAnswerEntries(
  responses: readonly AnswerResponse[],
  canRead?: (userId: string) => boolean
) {
  return responses.flatMap(({ id, userId, response }) =>
    id &&
    isAnswerPollType(response.type) &&
    response.text &&
    (!canRead || canRead(userId))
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

/**
 * Managers see the analysis as it updates. Everyone else sees it once a host
 * shares it and the room can already see results (shown to the room or the
 * question closed). Outside managers, answer groups carry counts only: each
 * response ID becomes an empty placeholder, so no ID can be tied to a name.
 */
export function projectPollAnalysis(
  analysis: StoredPollAnalysis | undefined,
  responses: readonly AnswerResponse[],
  canManage: boolean,
  poll: { anonymous: boolean; resultsVisible: boolean; status: string },
  canRead: (userId: string) => boolean
): ProjectedPollAnalysis | undefined {
  if (
    !analysis?.generatedAt ||
    (!canManage &&
      !(analysis.shared && (poll.resultsVisible || poll.status === 'closed')))
  )
    return undefined;
  // Only answers whose author Mira may still read are quoted, named or
  // listed. An analysis that still draws on an answer from someone who has
  // since turned Mira off is withheld from the room until it is refreshed.
  responses = responses.filter(({ id, userId }) => id && canRead(userId));
  const readable = new Set(responses.map(({ id }) => id));
  if (!canManage && analysisIds(analysis).some((id) => !readable.has(id)))
    return undefined;
  const { answerHash: _, answerIds: _ids, revealed, ...rest } = analysis;
  const highlighted = new Set(
    analysis.data.highlights.map(({ responseId }) => responseId)
  );
  const authors: Record<string, string> = {};
  if (!poll.anonymous)
    for (const id of revealed) {
      if (!highlighted.has(id)) continue;
      const name = responses.find((entry) => entry.id === id)?.displayName;
      if (name) authors[id] = name;
    }
  const counts = (ids: string[]) => {
    const current = ids.filter((id) => readable.has(id));
    return canManage ? current : current.map(() => '');
  };
  rest.data = {
    ...rest.data,
    clusters: rest.data.clusters.map((cluster) => ({
      ...cluster,
      responseIds: counts(cluster.responseIds),
    })),
    misconceptions: rest.data.misconceptions.map((item) => ({
      ...item,
      responseIds: counts(item.responseIds),
    })),
    highlights: rest.data.highlights.filter(({ responseId }) =>
      readable.has(responseId)
    ),
  };
  const quotes: Record<string, string> = {};
  for (const { responseId } of analysis.data.highlights) {
    const text = responses.find((entry) => entry.id === responseId)?.response
      .text;
    if (text) quotes[responseId] = text;
  }
  return { ...rest, authors, quotes };
}

/** Every answer ID a stored analysis drew on or refers to. */
function analysisIds(analysis: StoredPollAnalysis) {
  const { clusters, misconceptions, highlights } = analysis.data;
  if (analysis.answerIds) return analysis.answerIds;
  return [
    ...clusters.flatMap(({ responseIds }) => responseIds),
    ...misconceptions.flatMap(({ responseIds }) => responseIds),
    ...highlights.map(({ responseId }) => responseId),
  ];
}

export const pollAnalysisCommands = [
  z.strictObject({
    action: z.literal('poll.analysis.input'),
    pollId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('poll.analysis.release'),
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
  | { body: unknown; poll?: RoomPoll; quiet?: true }
  | { poll: RoomPoll; withdrawn?: true };

/**
 * The room event for an analysis change. Unsharing says so, so every client
 * drops the participants' report at once instead of after its next read.
 */
export function pollAnalysisEvents(pollId: string, result: AnalysisResult) {
  if ('quiet' in result && result.quiet) return undefined;
  const withdrawn = 'withdrawn' in result && result.withdrawn;
  return [
    {
      type: 'polls.changed' as const,
      pollId,
      ...(withdrawn ? { analysisWithdrawn: true as const } : {}),
    },
  ];
}

/**
 * Room-side analysis commands. The room's poll managers reach them; the
 * input and save commands come only from the server's analysis action.
 */
export function applyPollAnalysis(
  poll: RoomPoll,
  command: AnalysisCommand,
  now: number,
  storageLeft: number,
  canRead: (userId: string) => boolean
): AnalysisResult {
  if (!isAnswerPollType(poll.type))
    return { error: 'Poll has no answers to analyze', status: 409 };
  const answers = pollAnswerEntries(poll.responses, canRead);
  const known = new Set(answers.map(({ id }) => id));
  switch (command.action) {
    case 'poll.analysis.input': {
      if (poll.status === 'draft')
        return { error: 'Poll has not launched', status: 409 };
      const answerHash = pollAnswerHash(answers);
      const analyzed = poll.analysis;
      // An analysis that draws on an answer no longer in the readable set
      // (its author turned Mira off) is always refreshed.
      const dropped =
        !!analyzed && analysisIds(analyzed).some((id) => !known.has(id));
      // Otherwise an unchanged set reuses the stored analysis without a
      // model call. Any changed set, even one answer, gets a fresh run.
      if (
        (!answers.length && !dropped) ||
        (analyzed && !dropped && analyzed.answerHash === answerHash)
      )
        return { body: { current: true } };
      // Every answer it drew on was withdrawn and none remain: drop it
      // without a model call.
      if (dropped && !answers.length)
        return {
          poll: { ...poll, analysis: undefined },
          body: { current: true },
        };
      if ((poll.analysisLeaseUntil ?? 0) > now)
        return { error: 'Analysis in progress', status: 409 };
      if (storageLeft < ANALYSIS_STORAGE_HEADROOM)
        return { error: 'Room poll storage is full', status: 409 };
      return {
        quiet: true,
        poll: { ...poll, analysisLeaseUntil: now + ANALYSIS_LEASE_MS },
        body: {
          question: poll.question,
          type: poll.type,
          status: poll.status,
          modelAnswer: 'modelAnswer' in poll ? poll.modelAnswer : undefined,
          answers,
          answerHash,
        },
      };
    }
    case 'poll.analysis.release':
      return {
        quiet: true,
        body: { ok: true },
        poll: { ...poll, analysisLeaseUntil: undefined },
      };
    case 'poll.analysis.save': {
      // A late save for an older answer set never replaces a newer one.
      if (command.answerHash !== pollAnswerHash(answers))
        return { error: 'Answers changed', status: 409 };
      const highlighted = new Set(
        command.analysis.highlights.map(({ responseId: id }) => id)
      );
      return {
        poll: {
          ...poll,
          analysisLeaseUntil: undefined,
          analysis: {
            data: boundPollAnalysis(command.analysis, known),
            answerCount: command.answerCount,
            answerHash: command.answerHash,
            answerIds: [...known],
            generatedAt: now,
            shared: poll.analysis?.shared ?? false,
            // A reveal holds only while the answer stays highlighted.
            revealed: (poll.analysis?.revealed ?? []).filter(
              (id) => known.has(id) && highlighted.has(id)
            ),
          },
        },
      };
    }
    case 'poll.analysis_share':
      if (!poll.analysis) return { error: 'Analysis not found', status: 404 };
      return {
        poll: {
          ...poll,
          analysis: { ...poll.analysis, shared: command.shared },
        },
        ...(poll.analysis.shared && !command.shared
          ? { withdrawn: true as const }
          : {}),
      };
    case 'poll.analysis_reveal':
      // Only a current outstanding answer can be named.
      if (
        !poll.analysis ||
        poll.anonymous ||
        !known.has(command.responseId) ||
        !poll.analysis.data.highlights.some(
          ({ responseId: id }) => id === command.responseId
        )
      )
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
