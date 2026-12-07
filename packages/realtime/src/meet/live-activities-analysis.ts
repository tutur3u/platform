import { z } from 'zod';
import type { MeetAssistantLanguage } from './assistant-language';
import { MEET_LIVE_ASSESSMENT_ENABLED } from './live-activities-schema';
import { EMPTY_ACTIVITIES } from './live-activity-views';
import {
  applyAssessmentAnalysisFence,
  assessmentAnalysisAdmitsAt,
  assessmentAnalysisFenceCommand,
  assessmentAnalysisRefused,
  assessmentAnalysisRefusalReason,
  assessmentAnalysisToPrepare,
  busy,
  reserveAssessmentAnalysis,
} from './live-activities-analysis-fence';
import {
  assessmentAnalysisScope,
  assessmentReportReuse,
} from './live-activities-analysis-release';
import {
  canMeetRealtimeManageParticipants,
  canMeetRealtimeRunActivities,
} from './permissions';
import { currentMiraRoomAcceptance } from './room-mira-acceptance';
import type { MeetRealtimeTokenPayload } from './primitives';
import {
  currentMiraRoomOnRevision,
  type MiraRoomSources,
} from './room-mira-choices';
import type { RoomServiceState } from './room-service';
import type { MeetRoomSnapshot } from './room';

/**
 * What Mira may read per question: written answers and characters per
 * answer, and the fewest consenting voters a choice question needs before
 * its per-option counts are sent.
 */
export const ASSESSMENT_ANALYSIS_LIMITS = {
  answersPerItem: 60,
  answerChars: 400,
  minVoters: 5,
} as const;

/**
 * A count shown or sent only as a coarse band, so repeated runs cannot be
 * compared to find one person's change.
 */
export type AssessmentCountBand = '<5' | '5-9' | '10+';

export type AssessmentWithheldBand = 'none' | AssessmentCountBand;

export function assessmentCountBand(count: number): AssessmentCountBand {
  return count < 5 ? '<5' : count < 10 ? '5-9' : '10+';
}

export type AssessmentAnalysisItem = {
  id: string;
  kind: 'short' | 'long' | 'choice';
  prompt: string;
  options?: string[];
  /** The answer key of a choice question, when it has one. */
  correct: number | null;
  /**
   * Responses Mira reads, from authors whose current choice covers them: one
   * vote per account for a choice question, and every covered written
   * answer. Excluded responses never count here.
   */
  responseCount: number;
  /**
   * Anonymous votes per option, sent only when enough consenting voters
   * answered and no single option holds every vote but one.
   */
  counts?: number[];
  /** A choice question whose per-option counts are withheld. */
  breakdown?: 'insufficient';
  /** Written answers Mira's room notice covers, unnamed. */
  answers?: string[];
};

export type AssessmentAnalysisInput =
  | {
      empty: true;
      /** Responses that exist but that no current choice covers, banded. */
      withheld?: AssessmentWithheldBand;
    }
  | {
      empty: false;
      status: 'open' | 'closed';
      items: AssessmentAnalysisItem[];
      /**
       * Responses left out across questions, banded: their author has Mira
       * off, or gave them under another choice than their current on.
       */
      withheld: AssessmentWithheldBand;
      /**
       * The room's meeting language for Mira, when the room set one. Only a
       * preparation carries it; the report is written in it.
       */
      language?: MeetAssistantLanguage;
    };

/**
 * The reservation returns a run id, an empty result or an eligible cached
 * report. Only preparation returns submitted answers for a new prompt.
 */
export type AssessmentAnalysisReply =
  | Extract<AssessmentAnalysisInput, { empty: true }>
  | { requestId: string }
  | { cached: true; report: unknown };

export type AssessmentAnalysisPreparation =
  | AssessmentAnalysisInput
  | { cached: true; report: unknown };

type Response = NonNullable<
  RoomServiceState['liveActivities']
>['assessment']['responses'][number] & {
  mira?: { accountId: string; revision: number; order?: number };
};

/**
 * One vote per account: an account voting from several devices counts once,
 * with its latest submission (the highest room submission order, then the
 * later stored entry).
 */
function latestPerAccount(read: Response[]) {
  const latest = new Map<string, Response>();
  for (const response of read) {
    const accountId = response.mira!.accountId;
    const held = latest.get(accountId);
    if (!held || (response.mira!.order ?? -1) >= (held.mira!.order ?? -1))
      latest.set(accountId, response);
  }
  return [...latest.values()];
}

/**
 * Per-option counts that cannot single anyone out: at least `minVoters`
 * consenting voters, and no option holding every vote but one.
 */
export function shareableAssessmentCounts(
  counts: readonly number[] | undefined,
  voters: number
) {
  if (!counts || voters < ASSESSMENT_ANALYSIS_LIMITS.minVoters) return;
  return Math.max(0, ...counts) >= voters - 1 ? undefined : [...counts];
}

/**
 * The part of the room's assessment Mira may read for a manager's analysis:
 * questions, the answer key, anonymous per-option counts and the written
 * answers Mira's room notice covers. A response counts only when the room
 * stored it under its author's room Mira on revision and that exact choice
 * is still the author's current on under the current notice, so a response
 * submitted before the author opted in, under an older notice or before
 * they turned Mira off and on again stays out and counts as withheld. Names
 * and participant ids never leave the room; `sources` binds every author
 * whose vote or answer is read to that revision. With no such author there
 * is nothing to read.
 */
export function assessmentAnalysisRead(
  state: RoomServiceState,
  meetingId: string | undefined,
  enabled = MEET_LIVE_ASSESSMENT_ENABLED
): {
  input: AssessmentAnalysisInput;
  sources: MiraRoomSources;
  responseKeys: (number | string)[];
  responseSlots: string[];
} {
  const sources: MiraRoomSources = {};
  const responseKeys: (number | string)[] = [];
  const responseSlots: string[] = [];
  const { assessment } = state.liveActivities ?? EMPTY_ACTIVITIES;
  if (
    !enabled ||
    assessment.status === 'draft' ||
    !assessment.items.length ||
    !assessment.responses.length
  )
    return { input: { empty: true }, sources, responseKeys, responseSlots };
  const covered = ({ mira }: Response) =>
    !!mira &&
    currentMiraRoomOnRevision(state, meetingId, mira.accountId) ===
      mira.revision;
  const bind = (read: Response[]) => {
    for (const { mira, itemId, participantId, revision } of read) {
      if (!mira) continue;
      sources[mira.accountId] = mira.revision;
      responseKeys.push(
        mira.order ?? JSON.stringify([itemId, participantId, revision ?? 0])
      );
      responseSlots.push(JSON.stringify([itemId, participantId]));
    }
  };
  const { answersPerItem, answerChars } = ASSESSMENT_ANALYSIS_LIMITS;
  let withheld = 0;
  const items = assessment.items.map((item): AssessmentAnalysisItem => {
    const given: Response[] = assessment.responses.filter(
      ({ itemId }) => itemId === item.id
    );
    const base = {
      id: item.id,
      kind: item.kind,
      prompt: item.prompt,
      correct: item.answer ?? null,
    };
    if (item.kind === 'choice') {
      const options = item.options ?? [];
      const voted = given.filter(({ choice }) => choice !== undefined);
      const covering = voted.filter(covered);
      const read = latestPerAccount(covering);
      bind(read);
      withheld += voted.length - covering.length;
      const counts = shareableAssessmentCounts(
        options.map(
          (_, index) => read.filter(({ choice }) => choice === index).length
        ),
        read.length
      );
      return {
        ...base,
        options,
        responseCount: read.length,
        ...(counts ? { counts } : { breakdown: 'insufficient' as const }),
      };
    }
    const written = given.filter(({ answer }) => !!answer?.trim());
    const covering = written.filter(covered);
    const read = covering.slice(-answersPerItem);
    bind(read);
    withheld += written.length - covering.length;
    return {
      ...base,
      responseCount: read.length,
      answers: read.map(({ answer }) =>
        (answer ?? '').trim().slice(0, answerChars)
      ),
    };
  });
  const withheldBand = withheld === 0 ? 'none' : assessmentCountBand(withheld);
  if (!Object.keys(sources).length)
    return {
      input: { empty: true, withheld: withheldBand },
      sources,
      responseKeys,
      responseSlots,
    };
  return {
    input: {
      empty: false,
      status: assessment.status,
      items,
      withheld: withheldBand,
    },
    sources,
    responseKeys,
    responseSlots,
  };
}

/** Drop results tied to responses the assessment no longer selects. */
export function invalidateExcludedAssessmentResponses(
  state: MeetRoomSnapshot,
  meetingId: string | undefined
): MeetRoomSnapshot {
  const { assessmentAnalysis: run, assessmentAnalysisRelease: released } =
    state;
  const assessment = state.liveActivities?.assessment;
  if (!assessment || (!run?.prepared && released?.report === undefined))
    return state;
  const attempt = assessment.attempt ?? null;
  const eligible = new Set(
    assessmentAnalysisRead(state, meetingId).responseKeys
  );
  const includes = (keys: (number | string)[] | undefined) =>
    !!keys?.length && keys.every((key) => eligible.has(key));
  const invalidateRun =
    run?.prepared &&
    run.finishedAt === undefined &&
    !run.invalidated &&
    (run.scope?.attempt !== attempt || !includes(run.responseKeys));
  const invalidateReport =
    released?.report !== undefined &&
    (released.attempt !== attempt || !includes(released.responseKeys));
  if (!invalidateRun && !invalidateReport) return state;
  return {
    ...state,
    ...(invalidateRun
      ? { assessmentAnalysis: { ...run, invalidated: true } }
      : {}),
    ...(invalidateReport
      ? { assessmentAnalysisRelease: { ...released, report: undefined } }
      : {}),
  };
}

export const assessmentAnalysisInput = (
  ...args: Parameters<typeof assessmentAnalysisRead>
) => assessmentAnalysisRead(...args).input;

/**
 * Room-service actions for activity managers: `activities.authorize` checks
 * the caller may run activities; `activities.assessment.analysis` reserves
 * the room's one analysis slot and returns what Mira may read, and the
 * `.dispatch`, `.release` and `.finish` actions fence that run (see
 * `applyAssessmentAnalysisFence`).
 */
export const activityAction = z.enum([
  'activities.authorize',
  'activities.assessment.analysis.authorize',
  'activities.assessment.analysis',
  'activities.assessment.analysis.prepare',
  'activities.assessment.analysis.dispatch',
  'activities.assessment.analysis.check',
  'activities.assessment.analysis.release',
  'activities.assessment.analysis.finish',
  'activities.assessment.analysis.confirm',
]);

export const isActivityAction = <T extends { action: string }>(
  message: T
): message is Extract<T, { action: z.infer<typeof activityAction> }> =>
  activityAction.safeParse(message.action).success;

export const activitiesAuthorizeCommand = z
  .object({
    action: z.literal('activities.authorize'),
    requireSeated: z.literal(true).optional(),
  })
  .strict();

const prepareAnalysis = z.object({ requestId: z.uuid() });

/** Analysis needs current presence and participant-management authority. */
export function activityReply(
  input: unknown,
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  admitted: boolean,
  now = Date.now()
): {
  state: RoomServiceState;
  body: unknown;
  status?: number;
  retryAfterSeconds?: number;
} {
  const manager =
    admitted &&
    !token.guest &&
    token.participantKind !== 'guest' &&
    canMeetRealtimeManageParticipants(token);
  const fence = assessmentAnalysisFenceCommand.safeParse(input);
  if (fence.success)
    return applyAssessmentAnalysisFence(
      state,
      token,
      fence.data,
      manager && !state.ended,
      now
    );
  if (state.ended)
    return { state, body: { error: 'Meeting has ended' }, status: 409 };
  const action = activityAction.parse((input as { action?: unknown }).action);
  const forbidden = { state, body: { error: 'Forbidden' }, status: 403 };
  if (action === 'activities.authorize') {
    const parsedAuthorize = activitiesAuthorizeCommand.safeParse(input);
    if (!parsedAuthorize.success)
      return { state, body: { error: 'Invalid request' }, status: 400 };
    return admitted && canMeetRealtimeRunActivities(token)
      ? { state, body: { ok: true, admitted: true } }
      : forbidden;
  }
  if (!manager) return forbidden;
  if (action === 'activities.assessment.analysis.authorize')
    return { state, body: { ok: true, admitted: true } };
  const preparing = action === 'activities.assessment.analysis.prepare';
  const preparation = preparing ? prepareAnalysis.safeParse(input) : undefined;
  const run = preparation?.success
    ? assessmentAnalysisToPrepare(state, token, preparation.data.requestId, now)
    : undefined;
  if (preparing && !run)
    return assessmentAnalysisRefused(
      state,
      preparation?.success &&
        state.assessmentAnalysis?.requestId === preparation.data.requestId &&
        !state.assessmentAnalysis.prepared
        ? assessmentAnalysisRefusalReason(
            state,
            token.meetingId,
            state.assessmentAnalysis,
            now
          )
        : 'stale'
    );
  if (!preparing && action !== 'activities.assessment.analysis')
    return { state, body: { error: 'Invalid request' }, status: 400 };

  const read = assessmentAnalysisRead(state, token.meetingId);
  const scope = assessmentAnalysisScope(
    state,
    currentMiraRoomAcceptance(state)?.revision ?? 0
  );
  const reuse = assessmentReportReuse(state, scope, read, token.meetingId);
  state = reuse.state;
  if (read.input.empty) return { state, body: read.input };
  if (reuse.decision === 'consent' || reuse.decision === 'needs_more_answers')
    return assessmentAnalysisRefused(state, reuse.decision);
  if (reuse.decision === 'reuse')
    return { state, body: { cached: true, report: reuse.report } };
  // The Worker builds the prompt from this read and each transport verifies
  // its exact sources. The reservation alone never carries submitted text.
  if (run) {
    const language = state.settings?.assistantLanguage;
    return {
      state: {
        ...state,
        assessmentAnalysis: {
          ...run,
          prepared: true,
          sources: read.sources,
          responseKeys: read.responseKeys,
          responseSlots: read.responseSlots,
        },
      },
      body: language ? { ...read.input, language } : read.input,
    };
  }
  const admitsAt = assessmentAnalysisAdmitsAt(state, now);
  if (admitsAt) return busy(state, admitsAt, now);
  const reserved = reserveAssessmentAnalysis(state, token, now, scope);
  return {
    state: reserved.state,
    body: { requestId: reserved.run.requestId },
  };
}
