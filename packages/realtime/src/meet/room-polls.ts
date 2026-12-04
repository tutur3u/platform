import { z } from 'zod';
import { takeActorRateLimitWindow } from './actor-rate-limit';
import type { MeetRealtimeServerMessage } from './messages';
import { isMeetRoomAdmin } from './room-admins';
import { isCurrentMiraRoomOn } from './room-mira-choices';
import type { MeetRealtimeTokenPayload } from './primitives';
import { isGuestRemovalBlocked } from './room-removed-guests';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import {
  applyPollAnalysis,
  pollAnalysisEvents,
  isAnswerPollType,
  LONG_ANSWER_MAX,
  type ManagerPollAnalysis,
  pollAnalysisCommands,
  type PollAnalysisRoom,
  projectPollAnalyses,
  type ProjectedPollAnalysis,
  SHORT_ANSWER_MAX,
  type StoredPollAnalysis,
} from './room-polls-analysis';

import { exportPollCsv, exportPollJson } from './room-polls-export';
import { pollResults } from './room-polls-results';
import { normalizedPhrase, wordKey } from './room-polls-text';
import {
  archiveEndedPolls,
  archivePoll,
  isPollArchived,
  pollResultsShared,
  pollRevealed,
  unarchivePoll,
} from './room-polls-archive';

export * from './room-polls-analysis';
export { exportPollCsv, exportPollJson } from './room-polls-export';
export {
  isPollArchived,
  pollResultsShared,
  pollRevealed,
} from './room-polls-archive';

const MAX_POLLS = 50;
const MAX_RESPONSES = 500;
const MAX_POLL_BYTES = 256 * 1024;
export const MEET_POLL_VOTE_LIMIT = 20;
export const MEET_POLL_VOTE_WINDOW_MS = 60_000;
const optionIds = z.array(z.uuid()).min(1).max(10);
const options = z
  .array(z.string().trim().min(1).max(120))
  .min(2)
  .max(10)
  .refine((labels) => new Set(labels.map(wordKey)).size === labels.length);
const fields = { question: z.string().trim().min(1).max(240) };
/** A host's reference answer; participants see it once the poll closes. */
const modelAnswer = z.string().trim().min(1).max(1000).optional();
export const pollDefinitionSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ ...fields, type: z.literal('single_choice'), options }),
    z.strictObject({
      ...fields,
      type: z.literal('multiple_choice'),
      options,
      maxChoices: z.number().int().min(1).max(10),
    }),
    z.strictObject({
      ...fields,
      type: z.literal('rating'),
      min: z.literal(1),
      max: z.union([z.literal(5), z.literal(10)]),
    }),
    z.strictObject({ ...fields, type: z.literal('word_cloud') }),
    z.strictObject({ ...fields, type: z.literal('open_text') }),
    z.strictObject({ ...fields, type: z.literal('short_answer'), modelAnswer }),
    z.strictObject({ ...fields, type: z.literal('long_answer'), modelAnswer }),
  ])
  .refine(
    (poll) =>
      poll.type !== 'multiple_choice' || poll.maxChoices <= poll.options.length
  );

const responseSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('single_choice'), optionId: z.uuid() }),
  z.strictObject({ type: z.literal('multiple_choice'), optionIds }),
  z.strictObject({
    type: z.literal('rating'),
    rating: z.number().int().min(1).max(10),
  }),
  z.strictObject({
    type: z.literal('word_cloud'),
    text: z
      .string()
      .max(240)
      .transform(normalizedPhrase)
      .pipe(z.string().min(1).max(60)),
  }),
  z.strictObject({
    type: z.literal('open_text'),
    text: z.string().trim().min(1).max(500),
  }),
  z.strictObject({
    type: z.literal('short_answer'),
    text: z.string().trim().min(1).max(SHORT_ANSWER_MAX),
  }),
  z.strictObject({
    type: z.literal('long_answer'),
    text: z.string().trim().min(1).max(LONG_ANSWER_MAX),
  }),
]);
export type PollDefinition = z.infer<typeof pollDefinitionSchema>;
export type PollResponse = z.infer<typeof responseSchema>;

const pollId = z.uuid();
const vote = { pollId, response: responseSchema };
const create = { definition: pollDefinitionSchema, anonymous: z.boolean() };
const visibility = { pollId, resultsVisible: z.boolean() };
const edit = { pollId, ...create };

export const pollMutationSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), ...create }),
  z.strictObject({ action: z.literal('edit'), ...edit }),
  z.strictObject({ action: z.literal('launch'), pollId }),
  z.strictObject({ action: z.literal('reopen'), pollId }),
  z.strictObject({ action: z.literal('vote'), ...vote }),
  z.strictObject({ action: z.literal('close'), pollId }),
  z.strictObject({ action: z.literal('visibility'), ...visibility }),
  z.strictObject({ action: z.literal('delete'), pollId }),
  z.strictObject({ action: z.literal('archive'), pollId }),
  z.strictObject({ action: z.literal('unarchive'), pollId }),
  z.strictObject({ action: z.literal('archive_ended') }),
  z.strictObject({
    action: z.literal('analysis_share'),
    pollId,
    shared: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('analysis_reveal'),
    pollId,
    responseId: z.string().min(1).max(64),
  }),
]);

export const pollRoomCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('poll.list') }),
  z.strictObject({ action: z.literal('poll.create'), ...create }),
  z.strictObject({ action: z.literal('poll.edit'), ...edit }),
  z.strictObject({ action: z.literal('poll.launch'), pollId }),
  z.strictObject({ action: z.literal('poll.reopen'), pollId }),
  z.strictObject({ action: z.literal('poll.vote'), ...vote }),
  z.strictObject({ action: z.literal('poll.close'), pollId }),
  z.strictObject({ action: z.literal('poll.visibility'), ...visibility }),
  z.strictObject({ action: z.literal('poll.delete'), pollId }),
  z.strictObject({ action: z.literal('poll.archive'), pollId }),
  z.strictObject({ action: z.literal('poll.unarchive'), pollId }),
  z.strictObject({ action: z.literal('poll.archive_ended') }),
  z.strictObject({
    action: z.literal('poll.export'),
    pollId,
    format: z.enum(['csv', 'json']),
  }),
  z.strictObject({ action: z.literal('poll.summary'), pollId }),
  z.strictObject({ action: z.literal('poll.authorize') }),
  ...pollAnalysisCommands,
]);

type PollCommand = z.infer<typeof pollRoomCommandSchema>;
type PollOption = { id: string; label: string };
type PollQuestion =
  | Exclude<PollDefinition, { options: string[] }>
  | (Omit<Extract<PollDefinition, { type: 'single_choice' }>, 'options'> & {
      options: PollOption[];
    })
  | (Omit<Extract<PollDefinition, { type: 'multiple_choice' }>, 'options'> & {
      options: PollOption[];
    });

type StoredResponse = {
  /** Set on free-text answers, so an analysis can cite them. */
  id?: string;
  userId: string;
  displayName: string;
  response: PollResponse;
  submittedAt?: number;
};
type PollQuizMeta = {
  timeLimitSec?: number;
  points?: number;
  explanation?: string;
  correctOptionIds?: string[];
};
export type RoomPoll = PollQuestion & {
  id: string;
  kind?: 'poll' | 'quiz' | 'assignment';
  quizMeta?: PollQuizMeta;
  status: 'draft' | 'active' | 'closed';
  anonymous: boolean;
  resultsVisible: boolean;
  responses: StoredResponse[];
  analysis?: StoredPollAnalysis;
  /** Expiry of the running analysis, so racing hosts make one model call. */
  analysisLeaseUntil?: number;
  /** When its last analysis failed, so automatic requests back off. */
  analysisFailedAt?: number;
  /** When a host archived it; an archived poll takes no responses. */
  archivedAt?: number;
  archivedBy?: string;
  /** Archiving closed it while its results were hidden from the room. */
  resultsWithheld?: true;
};
export type PollTally = { label: string; count: number };
export type PollResults = {
  responseCount: number;
  tally: PollTally[];
  average?: number;
  answers?: string[];
};
export type ProjectedPoll = PollQuestion &
  Omit<
    RoomPoll,
    | keyof PollQuestion
    | 'responses'
    | 'analysis'
    | 'analysisLeaseUntil'
    | 'analysisFailedAt'
  > & {
    myResponse: PollResponse | null;
    results: PollResults | null;
    analysis?: ProjectedPollAnalysis;
  } & ManagerPollAnalysis;
export type PollsView = { canManage: boolean; polls: ProjectedPoll[] };

function responseFits(poll: RoomPoll, response: PollResponse) {
  switch (response.type) {
    case 'single_choice':
      return (
        poll.type === response.type &&
        poll.options.some(({ id }) => id === response.optionId)
      );
    case 'multiple_choice':
      return (
        poll.type === response.type &&
        response.optionIds.length > 0 &&
        response.optionIds.length <= poll.maxChoices &&
        new Set(response.optionIds).size === response.optionIds.length &&
        response.optionIds.every((id) =>
          poll.options.some((option) => option.id === id)
        )
      );
    case 'rating':
      return (
        poll.type === response.type &&
        response.rating >= poll.min &&
        response.rating <= poll.max
      );
    default:
      return poll.type === response.type;
  }
}

// Preserve IDs for retained labels when editing a draft.
function storedQuestion(
  definition: PollDefinition,
  previous?: RoomPoll
): PollQuestion {
  if (!('options' in definition)) return definition;
  const previousOptions =
    previous && 'options' in previous ? previous.options : [];
  const ids = new Map(
    previousOptions.map(({ id, label }) => [wordKey(label), id])
  );
  return {
    ...definition,
    options: definition.options.map((label) => ({
      id: ids.get(wordKey(label)) ?? crypto.randomUUID(),
      label,
    })),
  };
}

export function projectPollsForUser(
  polls: readonly RoomPoll[],
  userId: string,
  canManage: boolean,
  /** Whose answers Mira may read; quotes and names come only from these. */
  canRead: (userId: string) => boolean = () => false,
  room: PollAnalysisRoom = {}
): ProjectedPoll[] {
  return polls.flatMap((poll) => {
    if (poll.status === 'draft' && !canManage) return [];
    const {
      responses,
      quizMeta,
      analysis: _analysis,
      analysisLeaseUntil: _lease,
      analysisFailedAt: _failed,
      ...stored
    } = poll;
    const revealed = pollRevealed(poll);
    // Views carry no account ids; why results stay hidden is for hosts.
    const { archivedBy: _by, ...hostFields } = stored;
    const { resultsWithheld: _withheld, ...shared } = hostFields;
    const rest = canManage ? hostFields : shared;
    const fields =
      'modelAnswer' in rest && !canManage && !revealed
        ? { ...rest, modelAnswer: undefined }
        : rest;
    const visibleQuizMeta =
      canManage || revealed
        ? quizMeta
        : quizMeta && {
            timeLimitSec: quizMeta.timeLimitSec,
            points: quizMeta.points,
          };
    return [
      {
        ...fields,
        kind: fields.kind ?? 'poll',
        quizMeta: visibleQuizMeta,
        myResponse:
          responses.find((entry) => entry.userId === userId)?.response ?? null,
        results:
          canManage || pollResultsShared(poll) ? pollResults(poll) : null,
        ...projectPollAnalyses(
          revealed || canManage ? poll : { ...poll, status: 'active' },
          canManage,
          canRead,
          room
        ),
      },
    ];
  });
}

export function applyRoomPolls(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  command: PollCommand,
  now = Date.now()
): RoomServiceResult {
  const accountId = token.accountId ?? token.userId;
  // Room admins (the creator and granted accounts) run polls and quizzes.
  const canManage = isMeetRoomAdmin(token);
  const miraReads = (id: string) =>
    isCurrentMiraRoomOn(snapshot, token.meetingId, id);
  // A room manager's poll analysis covers every submitted answer, whatever
  // each author's room Mira choice; the answer field says so.
  const everyAnswer = () => true;
  const room = { language: snapshot.settings?.assistantLanguage, now };
  const present = Object.values(snapshot.presence).find(
    (person) => (person.accountId ?? person.userId) === accountId
  );
  const fail = (
    error: string,
    status: number,
    retryAfterSeconds?: number,
    code?: string
  ): RoomServiceResult => ({
    state: snapshot,
    // Unset fields drop out of the JSON body.
    body: { error, code, retryAfterSeconds },
    status,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });
  if (
    token.guest &&
    command.action !== 'poll.list' &&
    command.action !== 'poll.vote'
  )
    return fail('Sign in required', 403);
  if (
    token.guest &&
    (!token.accountId ||
      !present ||
      snapshot.ended ||
      isGuestRemovalBlocked(snapshot, accountId, now).blocked)
  )
    return fail('Forbidden', 403);
  if (
    !canManage &&
    ((!present && !snapshot.approved?.[accountId]) ||
      (command.action !== 'poll.list' && command.action !== 'poll.vote'))
  )
    return fail('Forbidden', 403);

  const polls = snapshot.polls ?? [];
  const view = (): PollsView => ({
    canManage,
    polls: projectPollsForUser(polls, accountId, canManage, everyAnswer, room),
  });
  const save = (
    next: RoomPoll[],
    body: unknown = { ok: true },
    messages?: MeetRealtimeServerMessage[]
  ) => {
    if (
      new TextEncoder().encode(JSON.stringify(next)).byteLength > MAX_POLL_BYTES
    )
      return fail('Room poll storage is full', 409);
    return {
      state: { ...snapshot, polls: next },
      body,
      ...(messages?.length ? { messages } : {}),
    };
  };
  if (
    snapshot.ended &&
    (command.action === 'poll.list' ||
      command.action === 'poll.authorize' ||
      command.action === 'poll.create' ||
      command.action === 'poll.edit' ||
      command.action === 'poll.launch' ||
      command.action === 'poll.reopen' ||
      command.action === 'poll.summary' ||
      command.action === 'poll.vote' ||
      command.action === 'poll.archive' ||
      command.action === 'poll.unarchive' ||
      command.action === 'poll.archive_ended')
  )
    return fail('Meeting has ended', 409);
  if (command.action === 'poll.list') return { state: snapshot, body: view() };
  if (command.action === 'poll.authorize')
    return { state: snapshot, body: { ok: true } };
  if (command.action === 'poll.create') {
    if (polls.length >= MAX_POLLS) return fail('Room poll limit reached', 409);
    const id = crypto.randomUUID();
    return save(
      [
        ...polls,
        {
          ...storedQuestion(command.definition),
          id,
          kind: 'poll',
          status: 'draft',
          anonymous: command.anonymous,
          resultsVisible: false,
          responses: [],
        },
      ],
      { pollId: id }
    );
  }

  if (command.action === 'poll.archive_ended') {
    const ended = archiveEndedPolls(polls, accountId, now);
    if (!ended.archived) return { state: snapshot, body: { archived: 0 } };
    return save(ended.polls, { archived: ended.archived }, ended.messages);
  }

  const poll = polls.find(({ id }) => id === command.pollId);
  if (!poll || (!canManage && poll.status === 'draft'))
    return fail('Poll not found', 404);
  const canShareWithheld =
    command.action === 'poll.visibility' &&
    command.resultsVisible &&
    poll.status === 'closed' &&
    poll.resultsWithheld === true;
  // Archived polls keep their responses. Managers can share withheld results.
  if (
    isPollArchived(poll) &&
    (command.action === 'poll.vote' ||
      command.action === 'poll.edit' ||
      command.action === 'poll.launch' ||
      command.action === 'poll.reopen' ||
      command.action === 'poll.close' ||
      (command.action === 'poll.visibility' && !canShareWithheld))
  )
    return fail('Poll is archived', 409, undefined, 'poll_archived');
  const update = (next: RoomPoll, messages?: MeetRealtimeServerMessage[]) =>
    save(
      polls.map((item) => (item === poll ? next : item)),
      { ok: true },
      messages
    );
  switch (command.action) {
    case 'poll.edit':
      if (poll.status !== 'draft' || (poll.kind && poll.kind !== 'poll'))
        return fail('Only poll drafts can be edited', 409);
      return update({
        ...storedQuestion(command.definition, poll),
        id: poll.id,
        kind: 'poll',
        status: 'draft',
        anonymous: command.anonymous,
        resultsVisible: poll.resultsVisible,
        responses: [],
      });
    case 'poll.archive': {
      const result = archivePoll(poll, accountId, now);
      if (result.poll === poll) return { state: snapshot, body: { ok: true } };
      return update(result.poll, result.message && [result.message]);
    }
    case 'poll.unarchive': {
      const result = unarchivePoll(poll);
      if (result.poll === poll) return { state: snapshot, body: { ok: true } };
      return update(result.poll, result.message && [result.message]);
    }
    case 'poll.reopen': {
      if (poll.status === 'draft' || (poll.kind && poll.kind !== 'poll'))
        return fail('Only closed polls can be reopened', 409);
      if (poll.status === 'active')
        return { state: snapshot, body: { ok: true } };
      const { resultsWithheld: _withheld, ...reopened } = poll;
      return update({ ...reopened, status: 'active' }, [
        { type: 'polls.changed', pollId: poll.id, status: 'active' },
      ]);
    }
    case 'poll.launch':
      if (poll.status === 'active')
        return { state: snapshot, body: { ok: true } };
      return poll.status === 'draft'
        ? update({ ...poll, status: 'active' }, [
            { type: 'polls.changed', pollId: poll.id, status: 'active' },
          ])
        : fail('Only drafts can be launched', 409);
    case 'poll.close':
      if (poll.status === 'closed')
        return { state: snapshot, body: { ok: true } };
      return poll.status === 'active'
        ? update({ ...poll, status: 'closed' }, [
            { type: 'polls.changed', pollId: poll.id, status: 'closed' },
          ])
        : fail('Only active polls can be closed', 409);
    case 'poll.visibility': {
      if (canShareWithheld) {
        const { resultsWithheld: _withheld, ...shared } = poll;
        return update({ ...shared, resultsVisible: true }, [
          { type: 'polls.changed', pollId: poll.id, resultsVisible: true },
        ]);
      }
      if (
        poll.status === 'closed' ||
        poll.resultsVisible === command.resultsVisible
      )
        return { state: snapshot, body: { ok: true } };
      return update(
        { ...poll, resultsVisible: command.resultsVisible },
        poll.status === 'draft'
          ? undefined
          : [
              {
                type: 'polls.changed',
                pollId: poll.id,
                resultsVisible: command.resultsVisible,
              },
            ]
      );
    }
    case 'poll.delete':
      return save(
        polls.filter((item) => item !== poll),
        { ok: true },
        poll.status === 'draft'
          ? undefined
          : [{ type: 'polls.changed', pollId: poll.id, deleted: true }]
      );
    case 'poll.export':
      return {
        state: snapshot,
        body:
          command.format === 'csv'
            ? exportPollCsv(poll)
            : exportPollJson(poll, everyAnswer),
      };
    case 'poll.analysis.input':
    case 'poll.analysis.release':
    case 'poll.analysis.save':
    case 'poll.analysis_share':
    case 'poll.analysis_reveal': {
      const used = new TextEncoder().encode(JSON.stringify(polls)).byteLength;
      const result = applyPollAnalysis(
        poll,
        command,
        now,
        MAX_POLL_BYTES - used,
        everyAnswer,
        room
      );
      if ('error' in result)
        return fail(
          result.error,
          result.status,
          result.retryAfterSeconds,
          result.code
        );
      if (!result.poll)
        return { state: snapshot, body: 'body' in result ? result.body : null };
      const events = pollAnalysisEvents(poll.id, result);
      const saved = save(
        polls.map((item) => (item === poll ? result.poll! : item)),
        'body' in result ? result.body : { ok: true },
        events.messages
      );
      return events.managerMessages && !('status' in saved && saved.status)
        ? { ...saved, managerMessages: events.managerMessages }
        : saved;
    }
    case 'poll.summary':
      if (poll.status === 'draft') return fail('Poll has not launched', 409);
      return {
        state: snapshot,
        // Summaries go to the model: any answer carrying typed text (open
        // text, word cloud, short or long answer) counts only from authors
        // whose room Mira choice is on.
        body: {
          question: poll.question,
          results: pollResults({
            ...poll,
            responses: poll.responses.filter(
              ({ userId, response }) =>
                !('text' in response) || miraReads(userId)
            ),
          }),
        },
      };
    case 'poll.vote': {
      const voteLimit = takeActorRateLimitWindow(
        `poll-vote:${token.roomId}:${accountId}`,
        MEET_POLL_VOTE_LIMIT,
        MEET_POLL_VOTE_WINDOW_MS,
        now
      );
      if (!voteLimit.ok)
        return fail('Too many poll votes', 429, voteLimit.retryAfterSeconds);
      if (poll.status !== 'active') return fail('Poll is closed', 409);
      if (!responseFits(poll, command.response))
        return fail('Invalid poll response', 400);
      const existing = poll.responses.find(
        (entry) => entry.userId === accountId
      );
      if (!existing && poll.responses.length >= MAX_RESPONSES)
        return fail('Poll response limit reached', 409);
      if (
        existing &&
        JSON.stringify(existing.response) === JSON.stringify(command.response)
      )
        return { state: snapshot, body: { ok: true } };
      return update({
        ...poll,
        responses: [
          ...poll.responses.filter((entry) => entry.userId !== accountId),
          {
            ...(isAnswerPollType(command.response.type)
              ? { id: crypto.randomUUID() }
              : {}),
            userId: accountId,
            displayName: poll.anonymous
              ? ''
              : (present?.displayName ?? token.displayName ?? ''),
            response: command.response,
            submittedAt: now,
          },
        ],
      });
    }
  }
}
