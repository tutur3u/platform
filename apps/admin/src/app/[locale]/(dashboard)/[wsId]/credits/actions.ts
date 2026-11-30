'use server';

import { getAiCreditGrantLimits } from '@/lib/ai-credit-grants/config';
import {
  authorizeAiCreditGrantRequest,
  privateTransport,
} from '@/lib/ai-credit-grants/server';
import {
  type AiCreditGrantResult,
  grantWorkspaceAiCredits,
} from '@/lib/ai-credit-grants/service';

/** Grants AI credits to a workspace for the current billing period. */
export async function grantWorkspaceAiCreditsAction(
  input: unknown
): Promise<AiCreditGrantResult> {
  const auth = await authorizeAiCreditGrantRequest();
  if (!auth.ok) return { status: 'error', code: 'forbidden' };

  return grantWorkspaceAiCredits({
    transport: privateTransport(auth.sbAdmin),
    actorId: auth.user.id,
    input,
    limits: getAiCreditGrantLimits(),
  });
}
