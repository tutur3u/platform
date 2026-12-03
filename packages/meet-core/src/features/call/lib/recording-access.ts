/**
 * Whether a viewer may list the meeting's recordings, by the room's rule: the
 * host, or an approved account while the host shares recordings. The room
 * reports its own decision; a workspace member is approved by membership,
 * which a room-state read does not carry, so the adapter adds it here when
 * the room says membership still counts for this account. A room that does
 * not report it grants nothing by membership.
 */
export function canReadMeetingRecordings(
  policy: { canReadRecordings?: boolean; memberCanReadRecordings?: boolean },
  canReadWorkspace: boolean
) {
  return (
    policy.canReadRecordings === true ||
    (canReadWorkspace && policy.memberCanReadRecordings === true)
  );
}

/**
 * The live call's view of the same rule when its room ends under the viewer:
 * the host, or, while recordings are shared, a workspace member or an
 * attendee the room still counted as admitted. Approval the host withdrew
 * mid-call is not visible here, so the recap shows only a recordings list
 * the room returned after the meeting ended.
 */
export function canReadEndedCallRecordings(
  canManage: boolean,
  canReadWorkspace: boolean,
  state: {
    settings: { shareRecordings?: boolean };
    admission: 'connecting' | 'waiting' | 'admitted' | 'denied';
  }
) {
  return (
    canManage ||
    (!!state.settings.shareRecordings &&
      (canReadWorkspace || state.admission === 'admitted'))
  );
}
