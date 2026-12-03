/**
 * Query keys for what an ended meeting left behind. Each key names the
 * viewer, so a cached answer for one account never renders for another
 * account in the same tab.
 */
export const endedQueryKeys = {
  documentLink: (meetingId: string, accountId: string) =>
    ['meet-document-link', meetingId, accountId] as const,
  whiteboards: (meetingId: string, accountId: string) =>
    ['meet-ended-whiteboards', meetingId, accountId] as const,
  recordings: (meetingId: string, accountId: string) =>
    ['meet-recordings', meetingId, accountId] as const,
};
