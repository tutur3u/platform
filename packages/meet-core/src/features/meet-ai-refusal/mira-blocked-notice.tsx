'use client';

import type { ReactNode } from 'react';
import { MeetAiRefusalState } from './meet-ai-refusal-state';
import { structuredMeetAiRefusal } from './refusal-from-error';
import type { MeetAiRefusalCode } from './refusal-types';

/**
 * Refusals caused by a workspace, payer or account setting, which someone
 * can fix. Transient failures, rate limits and a surface's own states keep
 * the surface's message.
 */
const SETTING_BLOCKS = new Set<MeetAiRefusalCode>([
  'owner_must_enable',
  'terms_required',
  'room_mira_disabled',
  'operator_disabled',
  'out_of_credits',
  'daily_credit_limit',
  'credit_source_revoked',
  'model_not_on_plan',
  'provider_not_configured',
  'account_ineligible',
  'plan_required',
  'account_confirmation_required',
  'ai_data_consent_required',
]);

/** The refusal an error carries when a fixable setting blocks Mira. */
export function miraSettingBlock(error: unknown) {
  const refusal = structuredMeetAiRefusal(error);
  return refusal && SETTING_BLOCKS.has(refusal.code) ? refusal : null;
}

/**
 * In a surface's error slot: a Mira action refused by a setting shows its
 * reason and the one action this viewer can take, in place. Owners, admins
 * and staff accept the Mira terms in the Mira dialog and `retry` runs the
 * action again; others can request a fix in the call. Any other failure
 * keeps the surface's own message.
 */
export function MiraBlockedNotice({
  error,
  meetingId,
  wsId,
  retry,
  children,
}: {
  error: unknown;
  meetingId?: string;
  wsId?: string;
  retry?: () => void;
  /** The surface's own message for every other failure. */
  children?: ReactNode;
}) {
  const refusal = miraSettingBlock(error);
  if (!refusal) return children ?? null;
  return (
    <MeetAiRefusalState
      refusal={refusal}
      meetingId={meetingId}
      wsId={wsId}
      onRetry={retry ? () => retry() : undefined}
    />
  );
}
