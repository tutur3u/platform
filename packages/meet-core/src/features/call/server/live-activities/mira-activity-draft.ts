import 'server-only';

import { generateMeetJson } from '../meet-json-generation';
import type { MeetCallRouteAccess } from '../room-service';
import { requireSignedInAccess, runActivityMira } from './mira-activity-gate';
import {
  buildMiraActivityPrompt,
  type MiraActivityDraftResult,
  miraActivityDraftRequestSchema,
  parseMiraActivityDraftOutput,
} from './mira-activity-draft-schema';

export {
  MIRA_ACTIVITY_DIFFICULTIES,
  MIRA_ACTIVITY_KINDS,
  type MiraActivityDifficulty,
  type MiraActivityDraftRequest,
  type MiraActivityDraftResult,
  type MiraActivityKind,
  miraActivityDraftRequestSchema,
} from './mira-activity-draft-schema';

/**
 * Generates a structured live-activity draft using Private Mira under strict
 * fail-closed boundaries:
 * 1. Signed-in host or workspace co-host only (guests always rejected 401).
 * 2. Strict Zod validation on prompt length, item count, and activity kind.
 * 3. Cloudflare configuration and runtime stop controls.
 * 4. Room DO authorization (`activities.authorize`: live meeting, admitted or
 *    approved caller, `canMeetRealtimeRunActivities`) before consent and again
 *    before/after generation.
 * 5. Private Mira consent + 18+ adult-only workspace attestation & paid/staff
 *    entitlement via `readMiraDemoAuthority` with room-verified `admitted`.
 * 6. Bill the meeting's authorized credit source.
 * 7. Strict Zod validation of model JSON output before returning.
 */
export async function draftMeetLiveActivity(
  rawAccess: MeetCallRouteAccess,
  rawInput: unknown
): Promise<MiraActivityDraftResult> {
  const access = requireSignedInAccess(rawAccess);
  const input = miraActivityDraftRequestSchema.parse(rawInput);

  return runActivityMira(
    access,
    async ({ userId, environmentKey, checkConsent }) => {
      const prompt = buildMiraActivityPrompt(input);
      const { result: answer } = await generateMeetJson(
        { meeting: access.meeting, userId },
        {
          prompt,
          title: 'Live activity drafting',
          task: 'chat',
          outputBudget: 4096,
          environmentKey,
          checkConsent,
        }
      );
      await checkConsent();
      return parseMiraActivityDraftOutput(input.kind, answer.text, input.count);
    }
  );
}
