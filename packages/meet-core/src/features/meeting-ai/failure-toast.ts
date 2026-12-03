'use client';
import type { RoomMiraConsent } from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { structuredMeetAiRefusal } from '../meet-ai-refusal/refusal-from-error';
import { showMeetAiRefusalToast } from '../meet-ai-refusal/refusal-toast';
import { meetingAiRequestFailure } from './request-failure';

type FailureKey = NonNullable<
  ReturnType<typeof meetingAiRequestFailure>['key']
>;
type MiraOffKey =
  | 'failure_mira_off'
  | 'failure_mira_off_host'
  | 'failure_mira_self';

/**
 * Whether room Mira is on, as the caller's room Mira state says, and whether
 * the caller's own Mira choice is on under the current notice.
 */
export type RoomMiraFailureContext = {
  on: boolean;
  canTurnOn: boolean;
  selfOn?: boolean;
};

/** The room Mira context of a refusal, when the caller's state is known. */
export function roomMiraFailureContext(
  consent: RoomMiraConsent | undefined
): RoomMiraFailureContext | undefined {
  if (!consent?.available) return undefined;
  return {
    on: !!consent.acceptance,
    canTurnOn: consent.canAccept,
    selfOn: consent.choice === 'on' && !consent.noticeStale,
  };
}

/**
 * A missing Mira choice is worded for the state the person sees: while room
 * Mira is off there is no Confirm in the Mira menu yet, so the host is asked
 * to turn it on first (or, for the host, told to). With room Mira on, a
 * caller whose own choice is off is told to turn on their own Mira.
 */
export function miraConsentKey(
  roomMira: RoomMiraFailureContext | undefined
): 'failure_mira_consent' | MiraOffKey {
  if (roomMira?.on && roomMira.selfOn === false) return 'failure_mira_self';
  if (!roomMira || roomMira.on) return 'failure_mira_consent';
  return roomMira.canTurnOn ? 'failure_mira_off_host' : 'failure_mira_off';
}

/** Never pass an exception message, response body, identity or URL to the toast/log. */
export function showMeetingAiFailure(
  t: (key: 'failed' | FailureKey | MiraOffKey) => string,
  error: unknown,
  roomMira?: RoomMiraFailureContext
) {
  const { key, status, code } = meetingAiRequestFailure(error);
  console.warn('Meeting AI request failed', { status, code });
  const refusal = structuredMeetAiRefusal(error);
  const consent =
    key === 'failure_mira_consent' || key === 'failure_transcript_consent';
  // Consent refusals keep the room Mira wording below.
  if (refusal && !consent) {
    showMeetAiRefusalToast(refusal);
    return;
  }
  if (key === 'failure_mira_consent') {
    toast.error(t(miraConsentKey(roomMira)));
    return;
  }
  if (key === 'failure_transcript_consent') {
    // The caller's own Mira being off is the reason they can fix themselves.
    const own = miraConsentKey(roomMira);
    toast.error(t(own === 'failure_mira_self' ? own : key));
    return;
  }
  toast.error(t('failed'), { description: key ? t(key) : undefined });
}
