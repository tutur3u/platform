import { workspaceOptInErrorCode } from '../../live-assistant/server/refusals';
import 'server-only';
import { readMiraDemoAuthority } from '../../live-assistant/server/demo-authority';
import { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';
import { MeetAiError } from './access';
import { resolveMeetingWorkspaceTier } from './meeting-workspace-tier';
import { meetAiGateEnv } from './workspace-gate';

/** Check the host’s entitlement and resolve the meeting’s billing workspace. */
export async function requireMeetTranscriptPayer(input: {
  userId: string;
  wsId: string;
  meetingId: string;
}) {
  const env = await meetAiGateEnv();
  const authority = await readMiraDemoAuthority({
    accountId: input.userId,
    workspaceId: input.wsId,
    meetingId: input.meetingId,
    admitted: true,
    workspaceMember: true,
    disabledBinding: env ? Reflect.get(env, 'MEET_AI_DISABLED') : undefined,
  });
  if (!authority.allowed)
    throw authority.reason === 'plan' || authority.reason === 'account'
      ? new MeetAiError(
          403,
          authority.reason === 'plan'
            ? 'Meet AI needs a Pro workspace or a paid Personal plan'
            : 'Meet AI needs a confirmed account',
          authority.reason === 'plan'
            ? 'MIRA_PLAN_REQUIRED'
            : 'MEET_AI_ACCOUNT_UNAVAILABLE'
        )
      : new MeetAiError(
          403,
          'Meet AI is temporarily unavailable',
          authority.reason === 'workspace'
            ? workspaceOptInErrorCode(
                'optIn' in authority ? authority.optIn : undefined
              )
            : 'MEET_AI_WORKSPACE_NOT_ENABLED',
          undefined,
          {
            userId: input.userId,
            workspaceId: input.wsId,
            meetingId: input.meetingId,
            isHost: true,
          }
        );
  const billing = await resolveRoomAiPayer({
    id: input.meetingId,
    ws_id: input.wsId,
  }).catch((cause: unknown) => {
    if (
      cause &&
      typeof cause === 'object' &&
      'code' in cause &&
      cause.code === 'credit_source_revoked'
    )
      throw new MeetAiError(
        403,
        'The selected Meet AI credit source is unavailable',
        'credit_source_revoked'
      );
    throw new MeetAiError(
      503,
      'Meeting AI billing settings are unavailable',
      'temporary_error_retry'
    );
  });
  if (authority.payer === 'account') {
    const { plan } = await resolveMeetingWorkspaceTier({
      ws_id: billing.workspaceId,
    }).catch(() => {
      throw new MeetAiError(
        503,
        'Meeting workspace tier unavailable',
        'MEET_AI_CREDIT_CHECK_FAILED'
      );
    });
    if (!plan.features.liveTranscription)
      throw new MeetAiError(
        402,
        'The meeting workspace plan does not include live transcription',
        'MEET_AI_MODEL_NOT_ON_PLAN'
      );
  }
  return {
    payer: authority.payer,
    billingWorkspaceId: billing.workspaceId,
    billing,
  };
}
