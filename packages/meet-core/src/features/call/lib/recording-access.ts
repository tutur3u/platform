/**
 * Whether a viewer may list the meeting's recordings, by the room's rule: the
 * host, or an approved account while the host shares recordings. The room
 * reports its own decision; a workspace member is approved by membership,
 * which a room-state read does not carry, so the adapter adds it here.
 */
export function canReadMeetingRecordings(
  policy: { canReadRecordings?: boolean; shareRecordings?: boolean },
  canReadWorkspace: boolean
) {
  return (
    policy.canReadRecordings === true ||
    (canReadWorkspace && policy.shareRecordings === true)
  );
}
