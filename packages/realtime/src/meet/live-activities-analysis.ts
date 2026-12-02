import { z } from 'zod';
import { MEET_LIVE_ASSESSMENT_ENABLED } from './live-activities-schema';
import { EMPTY_ACTIVITIES } from './live-activity-views';
import {
  applyAssessmentAnalysisFence,
  assessmentAnalysisAdmitsAt,
  assessmentAnalysisFenceCommand,
  busy,
  reserveAssessmentAnalysis,
} from './live-activities-analysis-fence';
import {
  assessmentAnalysisScope,
  cachedAssessmentReport,
} from './live-activities-analysis-release';
import { canMeetRealtimeRunActivities } from './permissions';
import { currentMiraRoomAcceptance } from './room-mira-acceptance';
import type { MeetRealtimeTokenPayload } from './primitives';
import {
  currentMiraRoomOnRevision,
  type MiraRoomSources,
} from './room-mira-choices';
import type { RoomServiceState } from './room-service';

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
      withheld?: AssessmentCountBand;
    }
  | {
      empty: false;
      status: 'open' | 'closed';
      items: AssessmentAnalysisItem[];
      /**
       * Responses left out across questions, banded: their author has Mira
       * off, or gave them under another choice than their current on.
       */
      withheld: AssessmentCountBand;
      /** The reserved run; dispatch, release and finish name it. */
      requestId?: string;
    };

/**
 * The room's answer to an analysis request: what Mira may read for a new
 * run, or the last released report when a new run would differ from it by
 * too few accounts.
 */
export type AssessmentAnalysisReply =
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
): { input: AssessmentAnalysisInput; sources: MiraRoomSources } {
  const sources: MiraRoomSources = {};
  const { assessment } = state.liveActivities ?? EMPTY_ACTIVITIES;
  if (
    !enabled ||
    assessment.status === 'draft' ||
    !assessment.items.length ||
    !assessment.responses.length
  )
    return { input: { empty: true }, sources };
  const covered = ({ mira }: Response) =>
    !!mira &&
    currentMiraRoomOnRevision(state, meetingId, mira.accountId) ===
      mira.revision;
  const bind = (read: Response[]) => {
    for (const { mira } of read)
      if (mira) sources[mira.accountId] = mira.revision;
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
      responseCount: covering.length,
      answers: read.map(({ answer }) =>
        (answer ?? '').trim().slice(0, answerChars)
      ),
    };
  });
  if (!Object.keys(sources).length)
    return {
      input: { empty: true, withheld: assessmentCountBand(withheld) },
      sources,
    };
  return {
    input: {
      empty: false,
      status: assessment.status,
      items,
      withheld: assessmentCountBand(withheld),
    },
    sources,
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
  'activities.assessment.analysis',
  'activities.assessment.analysis.dispatch',
  'activities.assessment.analysis.check',
  'activities.assessment.analysis.release',
  'activities.assessment.analysis.finish',
]);

export const isActivityAction = <T extends { action: string }>(
  message: T
): message is Extract<T, { action: z.infer<typeof activityAction> }> =>
  activityAction.safeParse(message.action).success;

/**
 * Activity manager actions. Authorize and reserve need a live meeting, an
 * admitted or approved caller and `canMeetRealtimeRunActivities`; a busy
 * room answers 429 with `ASSESSMENT_ANALYSIS_BUSY`. An assessment with
 * nothing to read reserves nothing.
 */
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
  const manager = admitted && canMeetRealtimeRunActivities(token);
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
  if (!manager) return { state, body: { error: 'Forbidden' }, status: 403 };
  const action = activityAction.parse((input as { action?: unknown }).action);
  if (action === 'activities.authorize')
    return { state, body: { ok: true, admitted: true } };
  if (action !== 'activities.assessment.analysis')
    return { state, body: { error: 'Invalid request' }, status: 400 };
  const read = assessmentAnalysisRead(state, token.meetingId);
  if (read.input.empty) return { state, body: read.input };
  // Too few accounts changed since the last released report: return it again
  // instead of a new run, without reserving or spending anything.
  const scope = assessmentAnalysisScope(
    state,
    currentMiraRoomAcceptance(state)?.revision ?? 0
  );
  const cached = cachedAssessmentReport(state, scope, read.sources);
  if (cached !== undefined)
    return { state, body: { cached: true, report: cached } };
  const admitsAt = assessmentAnalysisAdmitsAt(state, now);
  if (admitsAt) return busy(state, admitsAt, now);
  const reserved = reserveAssessmentAnalysis(
    state,
    token,
    read.sources,
    now,
    scope
  );
  return {
    state: reserved.state,
    body: { ...read.input, requestId: reserved.run.requestId },
  };
}
