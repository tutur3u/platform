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
};

/**
 * Freshness for every recap query. Access can change between visits, so each
 * mount asks again and nothing renders from an earlier answer.
 */
export const endedQueryFreshness = {
  staleTime: 0,
  refetchOnMount: 'always',
  gcTime: 0,
} as const;

/**
 * The data a recap query may render: only an answer fetched since this view
 * mounted, and nothing once the latest read was refused.
 */
export function confirmedEndedData<T>(query: {
  data: T | undefined;
  isError: boolean;
  isFetchedAfterMount: boolean;
}): T | undefined {
  return query.isFetchedAfterMount && !query.isError ? query.data : undefined;
}
