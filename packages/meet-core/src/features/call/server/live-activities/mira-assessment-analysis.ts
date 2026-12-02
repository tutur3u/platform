import 'server-only';

import {
  type AssessmentAnalysisReply,
  MIRA_ROOM_CONSENT_REQUIRED,
} from '@tuturuuu/realtime/meet';
import { roomMiraProviderFetch } from '../../../live-assistant/server/room-mira-provider-fetch';
import { MeetCallAccessError } from '../../lib/call-access';
import { generateMeetJson } from '../meet-json-generation';
import { callRoomService, type MeetCallRouteAccess } from '../room-service';
import { requireSignedInAccess, runActivityMira } from './mira-activity-gate';
import {
  type AssessmentAnalysis,
  type AssessmentAnalysisResult,
  assessmentAnalysisOutputSchema,
  cachedAnalysisSchema,
  assessmentAnalysisRequestSchema,
  buildAssessmentAnalysisPrompt,
  settleAssessmentAnalysis,
} from './mira-assessment-analysis-schema';

/** Room actions that fence one reserved analysis run. */
const ANALYSIS_FENCE = {
  dispatch: 'activities.assessment.analysis.dispatch',
  check: 'activities.assessment.analysis.check',
  release: 'activities.assessment.analysis.release',
  key: 'requestId',
} as const;

const consentChanged = () =>
  new MeetCallAccessError(
    409,
    MIRA_ROOM_CONSENT_REQUIRED,
    'MIRA_ROOM_CONSENT_REQUIRED'
  );

/**
 * Reads the room's assessment with Private Mira for its managers: difficulty
 * per question, misconceptions from wrong options and written answers, a
 * summary and follow-ups. The room supplies the questions and only the
 * votes (one per account) and written answers whose authors currently have
 * room Mira on under its notice, with per-option counts only above its
 * response thresholds and totals only as bands, so the browser never chooses
 * what Mira reads. Every Private Mira gate of activity drafting applies, and
 * the meeting's credit source is billed through `generateMeetJson`. Nothing
 * is billed when there are no answers, or when fewer than five accounts
 * changed since the last report, which the room then returns again.
 *
 * The read reserves the room's one analysis slot (429 while another runs or
 * during its cooldown) and binds each included author to their exact room
 * Mira choice revision. Every provider request holds a room lease admitted
 * only while those revisions hold and is checked again immediately before
 * transport, and the run is finished in the room, which checks them again
 * and keeps the report, before it is returned. An author who opts out at any
 * point stops the run with 409 `MIRA_ROOM_CONSENT_REQUIRED`; incurred cost
 * still settles.
 */
export async function analyzeMeetAssessment(
  rawAccess: MeetCallRouteAccess,
  rawInput: unknown
): Promise<AssessmentAnalysisResult> {
  const access = requireSignedInAccess(rawAccess);
  const { locale } = assessmentAnalysisRequestSchema.parse(rawInput);
  const roomOptions = access.isHost ? undefined : { coHost: true };
  return runActivityMira(
    access,
    async ({ userId, environmentKey, checkConsent }) => {
      const input = await callRoomService<AssessmentAnalysisReply>(
        access,
        { action: 'activities.assessment.analysis' },
        roomOptions
      );
      // Too few accounts changed since the last report: the room returns it
      // again, and nothing is generated or billed.
      if ('cached' in input) {
        const cached = cachedAnalysisSchema.safeParse(input.report);
        if (!cached.success) throw consentChanged();
        return { kind: 'ready', analysis: cached.data };
      }
      if (input.empty) return { kind: 'empty' };
      const { requestId } = input;
      if (!requestId) throw consentChanged();
      const finish = (report?: AssessmentAnalysis) =>
        callRoomService<{ current?: boolean }>(
          access,
          {
            action: 'activities.assessment.analysis.finish',
            requestId,
            ...(report ? { report } : {}),
          },
          roomOptions
        );
      let finished: Promise<{ current?: boolean }> | undefined;
      try {
        const { result: answer } = await generateMeetJson(
          { meeting: access.meeting, userId },
          {
            prompt: buildAssessmentAnalysisPrompt(input, locale),
            title: 'Assessment analysis',
            task: 'chat',
            requestId: `${access.meeting.id}:assessment-analysis:${requestId}`,
            outputBudget: 4096,
            environmentKey,
            checkConsent,
            guardProvider: (upstream, model) =>
              roomMiraProviderFetch(
                access,
                requestId,
                model,
                upstream,
                undefined,
                { ...ANALYSIS_FENCE, options: roomOptions }
              ),
          }
        );
        await checkConsent();
        const parsed = assessmentAnalysisOutputSchema.safeParse(
          readJson(answer.text)
        );
        const analysis = parsed.success
          ? settleAssessmentAnalysis(input, parsed.data)
          : undefined;
        // The room keeps a current run's report for re-runs.
        finished = finish(analysis);
        if ((await finished).current !== true) throw consentChanged();
        if (!analysis)
          throw new MeetCallAccessError(
            503,
            'Mira could not analyze the answers. Try again.',
            'ASSESSMENT_ANALYSIS_UNAVAILABLE'
          );
        return { kind: 'ready', analysis };
      } finally {
        // A failed run still ends its slot and starts the cooldown.
        if (!finished) await finish().catch(() => undefined);
      }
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
