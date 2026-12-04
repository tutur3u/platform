import { z } from 'zod';
import { meetRoomTextLocale } from './assistant-language';
import type { RoomPoll } from './room-polls';
import { pollResultsShared } from './room-polls-archive';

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

/** The room's refusal while another request holds the analysis lease. */
export const POLL_ANALYSIS_BUSY = 'POLL_ANALYSIS_BUSY';

/** How long one analysis may hold a question before another can start. */
export const ANALYSIS_LEASE_MS = 90_000;
/**
 * How long after a failed analysis the room refuses another request that a
 * manager did not ask for explicitly, so a failing provider is never called
 * in a loop.
 */
export const ANALYSIS_FAILURE_COOLDOWN_MS = 5 * 60_000;
/** The room's refusal of an automatic request during the failure cooldown. */
export const POLL_ANALYSIS_COOLDOWN = 'POLL_ANALYSIS_COOLDOWN';
/** The room's refusal of an automatic request for an archived question. */
export const POLL_ANALYSIS_ARCHIVED = 'POLL_ANALYSIS_ARCHIVED';
/** The room's refusal of a save for an answer set that has since changed. */
export const POLL_ANALYSIS_STALE = 'POLL_ANALYSIS_STALE';
/** Room poll storage an analysis needs before a model call starts: room
 * for the largest stored analysis in multi-byte UTF-8. */
export const ANALYSIS_STORAGE_HEADROOM = 96_000;

export type StoredPollAnalysis = {
  data: PollAnalysis;
  answerCount: number;
  /**
   * How many of the latest answers the model read, when it read fewer than
   * `answerCount`. Absent when it read every answer.
   */
  sampledCount?: number;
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
  /**
   * The room language the analysis was written in. A stored analysis in
   * another language than the room's is not current, so it is rewritten.
   */
  language?: 'en' | 'vi';
};

/**
 * What the room tells the analysis about itself: its language setting (any
 * meeting language; only English and Vietnamese set analysis text) and its
 * clock, for the running-analysis status.
 */
export type PollAnalysisRoom = { language?: unknown; now?: number };

export type ProjectedPollAnalysis = Omit<
  StoredPollAnalysis,
  'answerHash' | 'revealed' | 'answerIds'
> & {
  /** Author names for revealed highlights only. */
  authors: Record<string, string>;
  /** The text of each highlighted answer. */
  quotes: Record<string, string>;
  /** Managers of a named question only: each cited answer's author. */
  names?: Record<string, string>;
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
 * `canRead`, only answers the analysis may use are kept; an answer left out
 * never reaches the provider, is never counted, and can never be
 * highlighted or revealed. The room passes every answer for a manager's
 * analysis.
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

/**
 * Whether the stored analysis already covers every answer it may use, so
 * an analysis request would make no model call. Shared by the room's input
 * command and the managers' projection so both always agree.
 */
function analysisCurrent(
  analyzed: StoredPollAnalysis | undefined,
  answers: readonly { id: string; text: string }[],
  language: 'en' | 'vi' | undefined
) {
  const known = new Set(answers.map(({ id }) => id));
  // An analysis that draws on an answer no longer in the usable set (its
  // author replaced it) is always refreshed.
  const dropped =
    !!analyzed && analysisIds(analyzed).some((id) => !known.has(id));
  const current =
    (!answers.length && !dropped) ||
    (!!analyzed && !dropped && analyzed.answerHash === pollAnswerHash(answers));
  return {
    dropped,
    current,
    // Covers every answer but in another language than the room's: only an
    // explicit request rewrites it, so a language change never re-runs the
    // room's analyses on its own.
    languageStale:
      current && !!analyzed && !!language && analyzed.language !== language,
  };
}

/** Manager-only analysis fields on a projected poll. */
export type ManagerPollAnalysis = {
  /** The report exactly as participants receive it. */
  roomAnalysis?: ProjectedPollAnalysis;
  /**
   * Whether the stored analysis already covers the current answers, so
   * Analyze now can say there is nothing new instead of asking again.
   */
  analysisCurrent?: boolean;
  /**
   * The stored analysis covers every answer but is written in another
   * language than the room's; a manager can refresh it in the room language.
   */
  analysisLanguageStale?: boolean;
  /**
   * While an analysis runs, when its lease ends on the room's clock, so
   * every manager sees it running, not only the one who asked.
   */
  analysisRunningUntil?: number;
};

/** A viewer's analysis fields: the report, plus manager-only fields. */
export function projectPollAnalyses(
  poll: RoomPoll,
  canManage: boolean,
  canRead: (userId: string) => boolean,
  room: PollAnalysisRoom = {}
): ManagerPollAnalysis & { analysis?: ProjectedPollAnalysis } {
  const report = (manage: boolean) =>
    projectPollAnalysis(poll.analysis, poll.responses, manage, poll, canRead);
  const analysis = report(canManage);
  if (!canManage) return { analysis };
  const roomAnalysis = report(false);
  if (!isAnswerPollType(poll.type)) return { analysis, roomAnalysis };
  const runningUntil = poll.analysisLeaseUntil ?? 0;
  const { current, languageStale } = analysisCurrent(
    poll.analysis,
    pollAnswerEntries(poll.responses, canRead),
    meetRoomTextLocale(room.language)
  );
  return {
    analysis: analysis && withAuthorNames(analysis, poll, canRead),
    roomAnalysis,
    analysisCurrent: current,
    ...(languageStale ? { analysisLanguageStale: true } : {}),
    ...(runningUntil > (room.now ?? Date.now())
      ? { analysisRunningUntil: runningUntil }
      : {}),
  };
}

/**
 * Managers' author names for every answer the report cites, taken from the
 * names the room stamped on each response. An anonymous question stores no
 * names, so it never gets any.
 */
function withAuthorNames(
  analysis: ProjectedPollAnalysis,
  poll: RoomPoll,
  canRead: (userId: string) => boolean
): ProjectedPollAnalysis {
  if (poll.anonymous) return analysis;
  const cited = new Set([
    ...analysis.data.clusters.flatMap(({ responseIds }) => responseIds),
    ...analysis.data.misconceptions.flatMap(({ responseIds }) => responseIds),
  ]);
  const names: Record<string, string> = {};
  for (const { id, userId, displayName } of poll.responses)
    if (id && displayName && cited.has(id) && canRead(userId))
      names[id] = displayName;
  return { ...analysis, names };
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
  poll: Pick<
    RoomPoll,
    'anonymous' | 'resultsVisible' | 'resultsWithheld' | 'status'
  >,
  canRead: (userId: string) => boolean
): ProjectedPollAnalysis | undefined {
  if (
    !analysis?.generatedAt ||
    (!canManage && !(analysis.shared && pollResultsShared(poll)))
  )
    return undefined;
  // Only answers the analysis may still use are quoted, named or listed. An
  // analysis that still draws on an answer outside that set (its author
  // replaced it, or the reader excludes it) is withheld from the room until
  // it is refreshed.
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
    /** A manager asked for this run; automatic requests omit it. */
    explicit: z.literal(true).optional(),
  }),
  z.strictObject({
    action: z.literal('poll.analysis.release'),
    pollId: z.uuid(),
    /** False when the run ended without a fault (its answers changed). */
    failed: z.literal(false).optional(),
  }),
  z.strictObject({
    action: z.literal('poll.analysis.save'),
    pollId: z.uuid(),
    answerHash: z.string().max(40),
    answerCount: z.number().int().nonnegative().max(500),
    sampledCount: z.number().int().nonnegative().max(500).optional(),
    /** Sent only to a room whose analysis input carries `language`. */
    language: z.enum(['en', 'vi']).optional(),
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
  | {
      error: string;
      status: number;
      retryAfterSeconds?: number;
      code?:
        | typeof POLL_ANALYSIS_BUSY
        | typeof POLL_ANALYSIS_COOLDOWN
        | typeof POLL_ANALYSIS_ARCHIVED
        | typeof POLL_ANALYSIS_STALE;
    }
  | { body: unknown; poll?: RoomPoll; quiet?: true; managers?: true }
  | { poll: RoomPoll; withdrawn?: true };

/**
 * The room events for an analysis change. Unsharing says so, so every client
 * drops the participants' report at once instead of after its next read. A
 * run starting or ending without a report changes only what managers see, so
 * only managers hear of it.
 */
export function pollAnalysisEvents(pollId: string, result: AnalysisResult) {
  if ('quiet' in result && result.quiet) return {};
  const withdrawn = 'withdrawn' in result && result.withdrawn;
  const events = [
    {
      type: 'polls.changed' as const,
      pollId,
      ...(withdrawn ? { analysisWithdrawn: true as const } : {}),
    },
  ];
  return 'managers' in result && result.managers
    ? { managerMessages: events }
    : { messages: events };
}

/**
 * When the question's last analysis failed: a released lease, or a lease
 * that expired because its request died before releasing it.
 */
function lastAnalysisFailure(poll: RoomPoll, now: number) {
  const lease = poll.analysisLeaseUntil ?? 0;
  return Math.max(
    poll.analysisFailedAt ?? 0,
    lease && lease <= now ? lease : 0
  );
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
  canRead: (userId: string) => boolean,
  room: PollAnalysisRoom = {}
): AnalysisResult {
  if (!isAnswerPollType(poll.type))
    return { error: 'Poll has no answers to analyze', status: 409 };
  const answers = pollAnswerEntries(poll.responses, canRead);
  const known = new Set(answers.map(({ id }) => id));
  const language = meetRoomTextLocale(room.language);
  switch (command.action) {
    case 'poll.analysis.input': {
      if (poll.status === 'draft')
        return { error: 'Poll has not launched', status: 409 };
      const answerHash = pollAnswerHash(answers);
      // An unchanged answer set reuses the stored analysis without a
      // model call. Any changed set, even one answer, gets a fresh run.
      // A stored analysis in another language than the room's is rewritten
      // only when a manager asks.
      const { dropped, current, languageStale } = analysisCurrent(
        poll.analysis,
        answers,
        language
      );
      const explicit = command.explicit === true;
      // Only a manager's own request rewrites an analysis in the room's
      // language, so a language change never starts runs on its own.
      if (current && !(languageStale && explicit))
        return { body: { current: true } };
      // Archived questions never analyze on their own.
      if (poll.archivedAt && !explicit)
        return {
          error: 'Poll is archived',
          status: 409,
          code: POLL_ANALYSIS_ARCHIVED,
        };
      // Every answer it drew on was withdrawn and none remain: drop it
      // without a model call.
      if (dropped && !answers.length)
        return {
          poll: { ...poll, analysis: undefined },
          body: { current: true },
        };
      // A lease left by a request that died before releasing it (an aborted
      // request or an evicted Worker) holds only until it expires.
      if ((poll.analysisLeaseUntil ?? 0) > now)
        return {
          error: 'Analysis in progress',
          status: 409,
          code: POLL_ANALYSIS_BUSY,
          retryAfterSeconds: Math.ceil(
            ((poll.analysisLeaseUntil ?? 0) - now) / 1000
          ),
        };
      // After a failure, only a manager's explicit request runs again before
      // the cooldown ends.
      const failedAt = lastAnalysisFailure(poll, now);
      if (
        !explicit &&
        failedAt > 0 &&
        failedAt + ANALYSIS_FAILURE_COOLDOWN_MS > now
      )
        return {
          error: 'Analysis failed recently',
          status: 409,
          code: POLL_ANALYSIS_COOLDOWN,
          retryAfterSeconds: Math.ceil(
            (failedAt + ANALYSIS_FAILURE_COOLDOWN_MS - now) / 1000
          ),
        };
      if (storageLeft < ANALYSIS_STORAGE_HEADROOM)
        return { error: 'Room poll storage is full', status: 409 };
      // Live polls already refresh. Closed polls tell their managers, so
      // each one sees the run's status; participants see nothing new.
      return {
        ...(poll.status === 'closed'
          ? { managers: true as const }
          : { quiet: true as const }),
        poll: {
          ...poll,
          analysisLeaseUntil: now + ANALYSIS_LEASE_MS,
          analysisFailedAt: failedAt || undefined,
        },
        body: {
          question: poll.question,
          type: poll.type,
          status: poll.status,
          modelAnswer: 'modelAnswer' in poll ? poll.modelAnswer : undefined,
          answers,
          answerHash,
          // The analysis save takes `sampledCount`; an older room refuses it.
          acceptsSampledCount: true,
          // The room's language decides the analysis language, whoever asks;
          // null when the room has none. Its presence says the save takes
          // `language`.
          language: language ?? null,
        },
      };
    }
    case 'poll.analysis.release':
      return {
        ...(poll.status === 'closed'
          ? { managers: true as const }
          : { quiet: true as const }),
        body: { ok: true },
        poll: {
          ...poll,
          analysisLeaseUntil: undefined,
          analysisFailedAt:
            command.failed === false ? poll.analysisFailedAt : now,
        },
      };
    case 'poll.analysis.save': {
      // A late save for an older answer set never replaces a newer one.
      if (command.answerHash !== pollAnswerHash(answers))
        return {
          error: 'Answers changed',
          status: 409,
          code: POLL_ANALYSIS_STALE,
        };
      const highlighted = new Set(
        command.analysis.highlights.map(({ responseId: id }) => id)
      );
      return {
        poll: {
          ...poll,
          analysisLeaseUntil: undefined,
          analysisFailedAt: undefined,
          analysis: {
            data: boundPollAnalysis(command.analysis, known),
            answerCount: command.answerCount,
            ...(command.sampledCount !== undefined &&
            command.sampledCount < command.answerCount
              ? { sampledCount: command.sampledCount }
              : {}),
            answerHash: command.answerHash,
            answerIds: [...known],
            ...(command.language ? { language: command.language } : {}),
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
