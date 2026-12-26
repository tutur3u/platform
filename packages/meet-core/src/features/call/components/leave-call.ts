import { toast } from '@tuturuuu/ui/sonner';
import { showMeetingAiFailure } from '../../meeting-ai/failure-toast';
import { forgetMiraJoinTick } from '../../live-assistant/mira-join-choice';
import { LEAVE_AUDIO_DRAIN_MS } from '../../meeting-ai/leave-drain';

export type SelfDrain = (deadlineMs: number) => Promise<boolean>;
type FailureTranslator = Parameters<typeof showMeetingAiFailure>[0];

/**
 * Ends recording and capture at once, then finishes the transcript while
 * consent and the room connection still exist.
 */
export async function leaveCall(
  {
    endCapture,
    drainRoom,
    drainSelf,
    disconnect,
    onDisconnected,
    finish,
    stopRecording,
    guestMeetingId,
  }: {
    endCapture: () => void;
    drainRoom: (deadlineMs: number) => Promise<void>;
    drainSelf: SelfDrain | null;
    disconnect: () => void;
    onDisconnected: () => void;
    finish: (selfTailIncomplete: boolean) => Promise<unknown>;
    stopRecording: () => Promise<unknown>;
    /** Set when a guest leaves: their kept Mira tick ends with the visit. */
    guestMeetingId: string | undefined;
  },
  t: (key: Parameters<FailureTranslator>[0] | 'partial') => string
) {
  if (guestMeetingId) forgetMiraJoinTick(guestMeetingId);
  // The recorder ends here; saving what it has goes on next to the transcript.
  const recorded = Promise.allSettled([(async () => stopRecording())()]);
  // Both take over what was already heard before they first wait.
  const drained = Promise.allSettled([
    (async () => drainRoom(LEAVE_AUDIO_DRAIN_MS))(),
    (async () => drainSelf?.(LEAVE_AUDIO_DRAIN_MS))(),
  ]);
  endCapture();
  const [room, self] = await drained;
  const incomplete =
    room.status === 'rejected' ||
    self.status === 'rejected' ||
    self.value === false;
  const finished = Promise.allSettled([finish(incomplete)]);
  disconnect();
  onDisconnected();
  // A tick being recorded while the audio drained is kept again on success.
  if (guestMeetingId) forgetMiraJoinTick(guestMeetingId);
  const [aiResult] = await finished;
  const [recordingResult] = await recorded;
  if (aiResult.status === 'rejected') showMeetingAiFailure(t, aiResult.reason);
  else if (recordingResult.status === 'rejected') toast.error(t('failed'));
  else if (incomplete) toast.warning(t('partial'));
}

/**
 * The workspace's Meetings list for a room's leave destination: a meeting's
 * details path or the Meetings list itself (an instant meeting's start
 * page). Anything else goes to the home page.
 */
export function meetingListHref(leaveHref: string) {
  if (leaveHref.includes('/meetings/'))
    return `${leaveHref.split('/meetings/')[0]}/meetings`;
  return /^(?:\/[\w-]+)+\/meetings$/u.test(leaveHref) ? leaveHref : '/';
}
