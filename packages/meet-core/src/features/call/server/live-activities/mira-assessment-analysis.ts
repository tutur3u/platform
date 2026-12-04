import 'server-only';

import {
  ASSESSMENT_ANALYSIS_STALE,
  type AssessmentAnalysisPreparation,
  type AssessmentAnalysisRefusalReason,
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

const unavailable = () =>
  new MeetCallAccessError(
    503,
    'Mira could not analyze the answers. Try again.',
    'ASSESSMENT_ANALYSIS_UNAVAILABLE'
  );

const stale = () =>
  new MeetCallAccessError(
    409,
    'The assessment changed while Mira was reading it.',
    ASSESSMENT_ANALYSIS_STALE
  );

type FenceReply = {
  current?: boolean;
  reason?: AssessmentAnalysisRefusalReason;
};

/**
 * The refusal for a run the room no longer holds current. Only the room's
 * `consent` reason, or a room that names no reason, is a consent refusal.
 */
function notCurrent({ reason }: FenceReply) {
  if (reason === 'stale') return stale();
  if (reason === 'expired') return unavailable();
  return consentChanged();
}

const isConsentRefusal = (error: unknown) =>
  !!error &&
  typeof error === 'object' &&
  Reflect.get(error, 'code') === 'MIRA_ROOM_CONSENT_REQUIRED';

function cachedReport(report: unknown): AssessmentAnalysisResult {
  const cached = cachedAnalysisSchema.safeParse(report);
  // A kept report this Worker cannot read is a failure, not a conflict.
  if (!cached.success) throw unavailable();
  return { kind: 'ready', analysis: cached.data };
}

/**
 * Reads the room's assessment with Private Mira for its managers: difficulty
 * per question, misconceptions from wrong options and written answers, a
 * summary and follow-ups. The room supplies the questions and only the
 * votes (one per account) and written answers whose authors currently have
 * room Mira on under its notice, with per-option counts only above its
 * response thresholds and totals only as bands, so the browser never chooses
 * what Mira reads. Every Private Mira gate of activity drafting applies, and
 * the meeting's credit source is billed through `generateMeetJson`. Empty
 * reads and cached reports use no credits.
 *
 * A fresh room read immediately before prompt construction binds its authors
 * to their current Mira choice revisions. Provider transport rechecks those
 * revisions. The validated report must finish in the room before charging
 * the reservation or returning it.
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
      const reserved = await callRoomService<AssessmentAnalysisReply>(
        access,
        { action: 'activities.assessment.analysis' },
        roomOptions
      );
      // Too few accounts changed since the last report: the room returns it
      // again, and nothing is generated or billed.
      if ('cached' in reserved) return cachedReport(reserved.report);
      if ('empty' in reserved) return { kind: 'empty' };
      const { requestId } = reserved;
      const finish = (report?: AssessmentAnalysis) =>
        callRoomService<FenceReply>(
          access,
          {
            action: 'activities.assessment.analysis.finish',
            requestId,
            ...(report ? { report } : {}),
          },
          roomOptions
        );
      let finished: Promise<FenceReply> | undefined;
      try {
        const input = await callRoomService<AssessmentAnalysisPreparation>(
          access,
          { action: 'activities.assessment.analysis.prepare', requestId },
          roomOptions
        );
        if ('cached' in input) return cachedReport(input.report);
        if (input.empty) return { kind: 'empty' };
        let analysis: AssessmentAnalysis | undefined;
        await generateMeetJson(
          { meeting: access.meeting, userId },
          {
            prompt: buildAssessmentAnalysisPrompt(input, locale),
            title: 'Assessment analysis',
            task: 'chat',
            requestId: `${access.meeting.id}:assessment-analysis:${requestId}`,
            outputBudget: 4096,
            environmentKey,
            checkConsent,
            acceptAnswer: async (text) => {
              await checkConsent();
              const parsed = assessmentAnalysisOutputSchema.safeParse(
                readJson(text)
              );
              if (!parsed.success) throw unavailable();
              const accepted = settleAssessmentAnalysis(input, parsed.data);
              finished = finish(accepted);
              const settled = await finished;
              if (settled.current !== true) throw notCurrent(settled);
              analysis = accepted;
            },
            guardProvider: (upstream, model, brokered) =>
              roomMiraProviderFetch(
                access,
                requestId,
                model,
                upstream,
                undefined,
                { ...ANALYSIS_FENCE, options: roomOptions },
                brokered
              ),
          }
        );
        if (!analysis) throw unavailable();
        await checkConsent();
        const confirmed = await callRoomService<FenceReply>(
          access,
          { action: 'activities.assessment.analysis.confirm', requestId },
          roomOptions
        );
        if (confirmed.current !== true) throw notCurrent(confirmed);
        return { kind: 'ready', analysis };
      } catch (error) {
        // A provider lease the room refused is reported as a consent change.
        // Ending the run asks the room why, so a run refused only because
        // its answers changed is not mistaken for one.
        if (finished || !isConsentRefusal(error)) throw error;
        finished = finish();
        const settled = await finished.catch(() => undefined);
        throw settled && settled.current !== true ? notCurrent(settled) : error;
      } finally {
        // A failed run still ends its slot and starts the cooldown.
        if (!finished) await finish().catch(() => undefined);
      }
    },
    'activities.assessment.analysis.authorize'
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
