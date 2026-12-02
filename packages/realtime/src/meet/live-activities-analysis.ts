import { z } from 'zod';
import { MEET_LIVE_ASSESSMENT_ENABLED } from './live-activities-schema';
import { EMPTY_ACTIVITIES } from './live-activity-views';
import { isCurrentMiraRoomOn } from './room-mira-choices';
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
  /** Written answers from people whose room Mira choice is on, unnamed. */
  answers?: string[];
  /** Written answers left out because their author has Mira off. */
  withheld?: number;
};

export type AssessmentAnalysisInput =
  | { empty: true }
  | {
      empty: false;
      status: 'open' | 'closed';
      items: AssessmentAnalysisItem[];
    };

/**
 * The part of the room's assessment Mira may read for a manager's analysis:
 * questions, the answer key, anonymous per-option counts and the written
 * answers of people whose current room Mira choice is on. Names and
 * participant ids never leave the room.
 */
export function assessmentAnalysisInput(
  state: RoomServiceState,
  meetingId: string | undefined,
  enabled = MEET_LIVE_ASSESSMENT_ENABLED
): AssessmentAnalysisInput {
  const { assessment } = state.liveActivities ?? EMPTY_ACTIVITIES;
  if (
    !enabled ||
    assessment.status === 'draft' ||
    !assessment.items.length ||
    !assessment.responses.length
  )
    return { empty: true };
  const reads = (participantId: string) =>
    isCurrentMiraRoomOn(
      state,
      meetingId,
      state.presence[participantId]?.accountId ?? participantId
    );
  const { answersPerItem, answerChars } = ASSESSMENT_ANALYSIS_LIMITS;
  return {
    empty: false,
    status: assessment.status,
    items: assessment.items.map((item) => {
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
      const readable = written.filter(({ participantId }) =>
        reads(participantId)
      );
      return {
        ...base,
        answers: readable
          .slice(-answersPerItem)
          .map(({ answer }) => (answer ?? '').trim().slice(0, answerChars)),
        withheld: written.length - readable.length,
      };
    }),
  };
}

/**
 * Room-service actions for activity managers: `activities.authorize` checks
 * the caller may run activities; `activities.assessment.analysis` also
 * returns what Mira may read of the assessment.
 */
export const activityAction = z.enum([
  'activities.authorize',
  'activities.assessment.analysis',
]);

export const isActivityAction = <T extends { action: string }>(
  message: T
): message is Extract<T, { action: z.infer<typeof activityAction> }> =>
  activityAction.safeParse(message.action).success;

export function activityReply(
  action: string,
  state: RoomServiceState,
  meetingId: string | undefined
) {
  return {
    state,
    body:
      action === 'activities.authorize'
        ? { ok: true, admitted: true }
        : assessmentAnalysisInput(state, meetingId),
  };
}
