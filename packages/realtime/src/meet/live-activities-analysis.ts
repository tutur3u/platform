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
import { canMeetRealtimeRunActivities } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import { isCurrentMiraRoomOn, type MiraRoomSources } from './room-mira-choices';
import type { RoomServiceState } from './room-service';

/** Written answers per question, and characters per answer, Mira may read. */
export const ASSESSMENT_ANALYSIS_LIMITS = {
  answersPerItem: 60,
  answerChars: 400,
} as const;

export type AssessmentAnalysisItem = {
  id: string;
  kind: 'short' | 'long' | 'choice';
  prompt: string;
  options?: string[];
  /** The answer key of a choice question, when it has one. */
  correct: number | null;
  responseCount: number;
  /** Answers per option, anonymous counts only. */
  counts?: number[];
  /** Written answers Mira's room notice covers, unnamed. */
  answers?: string[];
  /**
   * Written answers left out: their author has Mira off, or wrote them
   * before turning it on under the current notice.
   */
  withheld?: number;
};

export type AssessmentAnalysisInput =
  | { empty: true }
  | {
      empty: false;
      status: 'open' | 'closed';
      items: AssessmentAnalysisItem[];
      /** The reserved run; dispatch, release and finish name it. */
      requestId?: string;
    };

/**
 * The part of the room's assessment Mira may read for a manager's analysis:
 * questions, the answer key, anonymous per-option counts and the written
 * answers Mira's room notice covers. A written answer counts only when its
 * author's current room Mira choice is on and was recorded before the answer
 * was submitted, so an answer written before the author opted in, or under
 * an older notice, stays out and counts as withheld. Names and participant
 * ids never leave the room; `sources` binds each included author's account
 * to the choice revision it was read under.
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
  const author = (participantId: string) =>
    state.presence[participantId]?.accountId ?? participantId;
  const covered = (participantId: string, submittedAt?: number) => {
    const accountId = author(participantId);
    const choice = state.miraRoom?.choices[accountId];
    return (
      submittedAt !== undefined &&
      choice !== undefined &&
      submittedAt >= choice.recordedAt &&
      isCurrentMiraRoomOn(state, meetingId, accountId)
    );
  };
  const { answersPerItem, answerChars } = ASSESSMENT_ANALYSIS_LIMITS;
  const items = assessment.items.map((item): AssessmentAnalysisItem => {
    const given = assessment.responses.filter(
      ({ itemId }) => itemId === item.id
    );
    const base = {
      id: item.id,
      kind: item.kind,
      prompt: item.prompt,
      correct: item.answer ?? null,
      responseCount: given.length,
    };
    if (item.kind === 'choice') {
      const options = item.options ?? [];
      return {
        ...base,
        options,
        counts: options.map(
          (_, index) => given.filter(({ choice }) => choice === index).length
        ),
      };
    }
    const written = given.filter(({ answer }) => !!answer?.trim());
    const readable = written
      .filter(({ participantId, submittedAt }) =>
        covered(participantId, submittedAt)
      )
      .slice(-answersPerItem);
    for (const { participantId } of readable) {
      const accountId = author(participantId);
      sources[accountId] = state.miraRoom?.choices[accountId]?.revision ?? 0;
    }
    return {
      ...base,
      answers: readable.map(({ answer }) =>
        (answer ?? '').trim().slice(0, answerChars)
      ),
      withheld: written.length - readable.length,
    };
  });
  return {
    input: { empty: false, status: assessment.status, items },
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
  const admitsAt = assessmentAnalysisAdmitsAt(state, now);
  if (admitsAt) return busy(state, admitsAt, now);
  const read = assessmentAnalysisRead(state, token.meetingId);
  if (read.input.empty) return { state, body: read.input };
  const reserved = reserveAssessmentAnalysis(state, token, read.sources, now);
  return {
    state: reserved.state,
    body: { ...read.input, requestId: reserved.run.requestId },
  };
}
