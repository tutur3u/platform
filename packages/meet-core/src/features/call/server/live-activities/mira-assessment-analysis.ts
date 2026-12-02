import 'server-only';

import type { AssessmentAnalysisInput } from '@tuturuuu/realtime/meet';
import { MeetCallAccessError } from '../../lib/call-access';
import { generateMeetJson } from '../meet-json-generation';
import { callRoomService, type MeetCallRouteAccess } from '../room-service';
import { requireSignedInAccess, runActivityMira } from './mira-activity-gate';
import {
  type AssessmentAnalysisResult,
  assessmentAnalysisOutputSchema,
  assessmentAnalysisRequestSchema,
  buildAssessmentAnalysisPrompt,
  settleAssessmentAnalysis,
} from './mira-assessment-analysis-schema';

/**
 * Reads the room's assessment with Private Mira for its managers: difficulty
 * per question, misconceptions from wrong options and written answers, a
 * summary and follow-ups. The room supplies the questions, anonymous counts
 * and only the written answers of people whose room Mira choice is on, so
 * the browser never chooses what Mira reads. Every Private Mira gate of
 * activity drafting applies, and the meeting's credit source is billed
 * through `generateMeetJson`. Nothing is billed when there are no answers.
 */
export async function analyzeMeetAssessment(
  rawAccess: MeetCallRouteAccess,
  rawInput: unknown
): Promise<AssessmentAnalysisResult> {
  const access = requireSignedInAccess(rawAccess);
  const { locale } = assessmentAnalysisRequestSchema.parse(rawInput);
  return runActivityMira(
    access,
    async ({ userId, environmentKey, checkConsent }) => {
      const input = await callRoomService<AssessmentAnalysisInput>(
        access,
        { action: 'activities.assessment.analysis' },
        access.isHost ? undefined : { coHost: true }
      );
      if (input.empty) return { kind: 'empty' };
      const { result: answer } = await generateMeetJson(
        { meeting: access.meeting, userId },
        {
          prompt: buildAssessmentAnalysisPrompt(input, locale),
          title: 'Assessment analysis',
          task: 'chat',
          outputBudget: 4096,
          environmentKey,
          checkConsent,
        }
      );
      await checkConsent();
      const parsed = assessmentAnalysisOutputSchema.safeParse(
        readJson(answer.text)
      );
      if (!parsed.success)
        throw new MeetCallAccessError(
          503,
          'Mira could not analyze the answers. Try again.',
          'ASSESSMENT_ANALYSIS_UNAVAILABLE'
        );
      return {
        kind: 'ready',
        analysis: settleAssessmentAnalysis(input, parsed.data),
      };
    }
  );
}

function readJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
