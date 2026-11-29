import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  DEFAULT_GUEST_VERIFICATION_POLICY,
  type GuestVerificationPolicy,
  guestVerificationPolicySchema,
  isGuestVerificationOverrideActive,
} from '@tuturuuu/utils/guest-verification-override';

type PrivateRpcClient = {
  schema: (name: 'private') => {
    rpc: (
      fn: string,
      args?: Record<string, unknown>
    ) => Promise<{ data: unknown; error: unknown }>;
  };
};

/**
 * Resolves whether guest verification is required for a Meet room.
 * Always fails closed (verificationRequired: true) on any error, missing row,
 * invalid shape, or expired override.
 */
export async function resolveMeetGuestVerificationPolicy(
  input: { wsId: string; meetingId: string },
  admin?: PrivateRpcClient
): Promise<GuestVerificationPolicy> {
  try {
    const client =
      admin ??
      ((await createAdminClient({
        noCookie: true,
      })) as unknown as PrivateRpcClient);
    const { data, error } = await client
      .schema('private')
      .rpc('guest_verification_check', {
        p_product: 'meet',
        p_ws_id: input.wsId,
        p_room_id: input.meetingId,
      });
    if (error) return DEFAULT_GUEST_VERIFICATION_POLICY;
    const parsed = guestVerificationPolicySchema.safeParse(data);
    if (!parsed.success) return DEFAULT_GUEST_VERIFICATION_POLICY;
    if (parsed.data.verificationRequired || !parsed.data.activeOverride) {
      return DEFAULT_GUEST_VERIFICATION_POLICY;
    }
    if (!isGuestVerificationOverrideActive(parsed.data.activeOverride)) {
      return DEFAULT_GUEST_VERIFICATION_POLICY;
    }
    return parsed.data;
  } catch (error) {
    console.warn(
      'Meet guest verification override check failed; enforcing verification',
      {
        kind: error instanceof Error ? error.name : 'unknown',
      }
    );
    return DEFAULT_GUEST_VERIFICATION_POLICY;
  }
}

/**
 * Verifies a server-tagged QA Meet guest session has not been revoked or
 * expired. Fails closed (false) on any storage error.
 */
export async function isMeetQaGuestSessionActive(
  sessionId: string,
  meetingId: string,
  admin?: PrivateRpcClient
): Promise<boolean> {
  try {
    const client =
      admin ??
      ((await createAdminClient({
        noCookie: true,
      })) as unknown as PrivateRpcClient);
    const { data, error } = await client
      .schema('private')
      .rpc('qa_meet_guest_is_active', {
        p_session_id: sessionId,
        p_meeting_id: meetingId,
      });
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}
