'use client';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import type { CallLifecycle, CallState } from '../lib/call-state';
import { canReadEndedCallRecordings } from '../lib/recording-access';
import { CallEnded } from './call-ended';
import { meetingListHref } from './leave-call';

/**
 * The recap a live call turns into when the viewer leaves or the room ends.
 * Notes and recordings follow the room's sharing rules as the call last
 * knew them; the recap's own reads ask the room again.
 */
export function CallShellEnded({
  state,
  lifecycle,
  accountId,
  canManage,
  canReadNotes,
  canReadWorkspace,
  wsId,
  meetingId,
  meetingName,
  leaveHref,
  saving,
  guestLeft = false,
}: {
  state: CallState;
  lifecycle: CallLifecycle;
  accountId: string;
  canManage: boolean;
  canReadNotes: boolean;
  canReadWorkspace: boolean;
  wsId: string;
  meetingId: string;
  meetingName: string;
  leaveHref: string;
  saving: boolean;
  /** A guest pressed Leave: their session ends, so nothing is read for them. */
  guestLeft?: boolean;
}) {
  return (
    <CallEnded
      accountId={accountId}
      lifecycle={lifecycle}
      canManage={canManage}
      canReadNotes={
        !guestLeft &&
        (state.ended ? !!state.settings.shareNotesAfterMeeting : canReadNotes)
      }
      canRate={!guestLeft}
      canStartMeeting={canReadWorkspace && MEETING_APP !== 'parley'}
      canReadWorkspace={canReadWorkspace}
      canReadRecordings={canReadEndedCallRecordings(
        canManage,
        canReadWorkspace,
        state
      )}
      wsId={wsId}
      meetingId={meetingId}
      meetingName={state.title ?? meetingName}
      backHref={meetingListHref(leaveHref)}
      saving={saving}
    />
  );
}
