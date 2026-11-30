import 'server-only';
import { capMaxOutputTokensByCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import type { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import type { AiCredential } from '@tuturuuu/ai/routing';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetCallAccessError } from '../lib/call-access';
import {
  billMeetChat,
  type FinalizeMeetChat,
  type FinalizePrivateMeetChat,
} from './chat-billing';
import type {
  RoomBillingKey,
  RoomChatProviderBilling,
} from './room-chat-billing-receipt';

export async function runMeetChatAttempt(
  input: {
    userId: string;
    workspaceId: string;
    meetingId: string;
    requestId: string;
    inputBudget: number;
    outputBudget?: number;
    privateChat?: true;
    allowSearch: boolean;
    model: MeetChatModel;
    credential: AiCredential;
    finalizePrivateChat?: FinalizePrivateMeetChat;
    finalizeChat?: FinalizeMeetChat;
    roomBilling?: RoomBillingKey;
    candidate?: { index: 0 | 1; hasNext: boolean };
  },
  generate: (
    outputCap: number,
    allowSearch: boolean,
    providerBilling?: RoomChatProviderBilling
  ) => ReturnType<typeof answerMeetChat>
) {
  const { model, workspaceId, userId } = input;
  const byok = input.credential.billing === 'byok';
  let cap = input.outputBudget ?? 2048;
  let remainingCredits = 0;
  if (!byok) {
    const allowance = await checkAiCredits(workspaceId, model.id, 'chat', {
      userId,
      estimatedInputTokens: input.inputBudget,
    });
    if (!allowance.allowed) {
      const code = allowance.errorCode;
      throw new MeetCallAccessError(
        code === 'CREDIT_CHECK_FAILED' ? 503 : 402,
        'AI credits unavailable in the paying workspace',
        code && code !== 'NO_ALLOCATION' ? code : 'MIRA_CREDITS_UNAVAILABLE'
      );
    }
    const db = await createAdminClient({ noCookie: true });
    const affordable = await capMaxOutputTokensByCredits(
      db,
      model.id,
      Math.min(allowance.maxOutputTokens ?? cap, cap),
      allowance.remainingCredits
    );
    if (!affordable)
      throw new MeetCallAccessError(
        402,
        'AI quota is exhausted',
        'MIRA_CREDITS_UNAVAILABLE'
      );
    cap = affordable;
    remainingCredits = allowance.remainingCredits;
  }
  try {
    return await billMeetChat(
      { ...input, maxOutputTokens: cap, remainingCredits },
      (allowSearch, providerBilling) => generate(cap, allowSearch, providerBilling)
    );
  } catch (error) {
    if (error instanceof AiStudioError && error.code === 'insufficient_credits')
      throw new MeetCallAccessError(
        402,
        'AI quota is exhausted',
        'MIRA_CREDITS_UNAVAILABLE'
      );
    if (error instanceof AiStudioError && error.code === 'model_not_found')
      throw new MeetCallAccessError(
        402,
        'The workspace plan does not allow this model',
        'model_not_on_plan'
      );
    if (error instanceof AiStudioError && error.code === 'rate_limit_exceeded')
      throw new MeetCallAccessError(
        429,
        'AI is temporarily rate limited',
        'rate_limited'
      );
    throw error;
  }
}
