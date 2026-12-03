import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import type { MeetAiCreditSource } from './meet-ai-settings';

/** Who pays for a meeting's AI, as the host and room admins see it. */
export type MeetAiUsagePayer = {
  sourceKind: MeetAiCreditSource['kind'];
  workspaceName: string | null;
  personal: boolean;
};

/**
 * The paying workspace's credits this period. Someone else's personal
 * workspace is never shown in numbers, and neither is any participant's own
 * balance on a free plan; a workspace key pays the provider
 * directly, so no Tuturuuu credits apply.
 */
export type MeetAiUsageBalance =
  | {
      kind: 'credits';
      tier: string;
      periodEnd: string | null;
      included: { allocated: number; used: number; remaining: number };
      purchased: { granted: number; remaining: number };
      remaining: number;
    }
  | { kind: 'not_started'; tier: string }
  /** Free plans: each participant uses their own credits. */
  | { kind: 'per_person'; tier: string }
  | { kind: 'workspace_key' }
  | { kind: 'personal_hidden' };

export type MeetAiUsageFeature = {
  feature: string;
  credits: number;
  requests: number;
};

/** AI credits this meeting has used so far, across everyone in it. */
export type MeetAiMeetingUsage = {
  credits: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  byFeature: MeetAiUsageFeature[];
  /** True when the meeting has more usage rows than one read sums. */
  truncated: boolean;
};

export type MeetAiUsageResponse =
  | {
      status: 'ok';
      payer: MeetAiUsagePayer;
      balance: MeetAiUsageBalance;
      meeting: MeetAiMeetingUsage | null;
    }
  | { status: 'credit_source_revoked' };

export function readMeetAiUsage(
  meetingId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetAiUsageResponse>(
    `/api/meet-call/${encodePathSegment(meetingId)}/ai-usage`,
    { cache: 'no-store' }
  );
}
