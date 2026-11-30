import 'server-only';
import { capMaxOutputTokensByCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import { PlanModelResolutionError } from '@tuturuuu/ai/credits/resolve-plan-model';
import { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import { describeMeetAiFailure } from '@tuturuuu/ai/meetings/failure';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MEETING_APP } from '../../../runtime';
import { meetingProviderTransport } from '../../meeting-ai/server/provider-transport';
import { MeetCallAccessError } from '../lib/call-access';
import {
  billMeetChat,
  type FinalizePrivateMeetChat,
  withObservedUsage,
} from './chat-billing';
import { getMeetChatModel } from './chat-model';
import { privateChatBillingRequestId } from './private-chat-billing-receipt';
import { meetAiBillingWorkspaceId } from '../../live-assistant/server/mira-billing';

/** No room-service call or shared history: output is returned only to this requester. */
export async function answerPersonalMeetChat(
  actor: { userId: string; meeting: { id: string; ws_id: string } },
  input: {
    requestId?: string;
    question: string;
    timezone: string;
    history: Array<{ body: string; assistant: boolean }>;
  },
  privateProvider?: {
    apiKey: string;
    checkConsent: () => Promise<void>;
  },
  finalizePrivateChat?: FinalizePrivateMeetChat
) {
  const contextBytes = new TextEncoder().encode(
    JSON.stringify({
      question: input.question,
      history: input.history.map((message) => ({
        ...message,
        body: message.body.slice(0, 1250),
      })),
    })
  ).byteLength;
  // Reserve repeated context across the bounded tool loop, not a flat maximum
  // for every short question. Output and tool-result headroom remain bounded.
  const estimatedContextTokens = contextBytes;
  const inputBudget = 3 * (estimatedContextTokens + 6000) + 8192;
  const { userId, meeting } = actor;
  const wsId = meetAiBillingWorkspaceId(meeting);
  const model = await getMeetChatModel(wsId).catch((error: unknown) => {
    if (error instanceof PlanModelResolutionError) {
      if (error.code === 'NO_ALLOCATION')
        throw new MeetCallAccessError(
          403,
          'AI quota is unavailable',
          'MIRA_CREDITS_UNAVAILABLE'
        );
      throw new MeetCallAccessError(
        503,
        'No eligible Private Mira model is available',
        'MIRA_PRIVATE_MODEL_UNAVAILABLE'
      );
    }
    if (error instanceof MeetCallAccessError)
      throw new MeetCallAccessError(
        503,
        'No eligible Private Mira model is available',
        'MIRA_PRIVATE_MODEL_UNAVAILABLE'
      );
    throw error;
  });
  const allowance = await checkAiCredits(wsId, model.id, 'chat', {
    userId,
    estimatedInputTokens: inputBudget,
  });
  if (!allowance.allowed)
    throw new MeetCallAccessError(
      allowance.errorCode === 'CREDIT_CHECK_FAILED' ? 503 : 402,
      'AI credits unavailable in the hosting workspace',
      allowance.errorCode && allowance.errorCode !== 'NO_ALLOCATION'
        ? allowance.errorCode
        : 'MIRA_CREDITS_UNAVAILABLE'
    );
  const db = await createAdminClient({ noCookie: true });
  const cap = await capMaxOutputTokensByCredits(
    db,
    model.id,
    Math.min(allowance.maxOutputTokens ?? 2048, 2048),
    allowance.remainingCredits
  );
  if (!cap)
    throw new MeetCallAccessError(
      403,
      'AI quota is exhausted',
      'MIRA_CREDITS_UNAVAILABLE'
    );
  const answer = await billMeetChat(
    {
      userId,
      workspaceId: wsId,
      model,
      maxOutputTokens: cap,
      inputBudget,
      remainingCredits: allowance.remainingCredits,
      requestId: privateChatBillingRequestId(
        meeting.id,
        userId,
        input.requestId ?? crypto.randomUUID()
      ),
      meetingId: meeting.id,
      privateChat: true,
      finalizePrivateChat,
      allowSearch: !privateProvider && MEETING_APP !== 'parley',
    },
    async (allowSearch) => {
      await privateProvider?.checkConsent();
      const result = await answerMeetChat(
        input.history.map((message) => ({
          ...message,
          displayName: message.assistant ? 'Mira' : 'You',
        })),
        cap,
        input.question,
        model,
        {
          title: 'Personal conversation',
          observedAt: new Date().toISOString(),
          timezone: input.timezone,
          participantCount: 1,
          deviceCount: 1,
          participants: [],
        },
        {
          audience: 'private',
          provider: privateProvider
            ? { apiKey: privateProvider.apiKey }
            : await meetingProviderTransport(),
          allowSearch,
        }
      ).catch((error: unknown) => {
        const { reason, providerStatus } = describeMeetAiFailure(error);
        console.warn('Private Mira generation failed', {
          reason,
          providerStatus,
        });
        if (providerStatus === 429)
          throw new MeetCallAccessError(
            429,
            'Private Mira is rate limited',
            'MIRA_PRIVATE_RATE_LIMITED'
          );
        throw new MeetCallAccessError(
          502,
          'Private Mira provider request failed',
          'MIRA_PRIVATE_PROVIDER_FAILED'
        );
      });
      if (result.finishReason === 'content-filter')
        throw withObservedUsage(
          new MeetCallAccessError(
            422,
            'Private Mira could not answer because of the content filter',
            'MIRA_PRIVATE_CONTENT_FILTERED'
          ),
          result
        );
      if (!result.text.trim())
        throw withObservedUsage(
          result.finishReason === 'length'
            ? new MeetCallAccessError(
                422,
                'Private Mira reached its output limit',
                'MIRA_PRIVATE_OUTPUT_LIMIT'
              )
            : new MeetCallAccessError(
                502,
                'Private Mira provider returned no answer',
                'MIRA_PRIVATE_PROVIDER_FAILED'
              ),
          result
        );
      return result;
    }
  ).catch((error: unknown) => {
    if (error instanceof AiStudioError && error.code === 'insufficient_credits')
      throw new MeetCallAccessError(
        403,
        'AI quota is unavailable',
        'MIRA_CREDITS_UNAVAILABLE'
      );
    if (error instanceof AiStudioError && error.code === 'rate_limit_exceeded')
      throw new MeetCallAccessError(
        429,
        'Private Mira is rate limited',
        'MIRA_PRIVATE_RATE_LIMITED'
      );
    throw error;
  });
  return { text: answer.text.slice(0, 16000) };
}
