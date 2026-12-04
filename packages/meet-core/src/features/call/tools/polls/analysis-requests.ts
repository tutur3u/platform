'use client';

import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import type {
  PollsView,
  ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { useMemo } from 'react';

/**
 * The last automatic analysis a manager's device asked for on a question:
 * the answer count it covered, and whether it failed.
 */
export type AnalysisRequest = { count: number; failed?: true };
type AnalysisRequests = Record<string, AnalysisRequest>;

const ANALYSIS_REQUESTS = 'meet-poll-analysis-requests';
export const analysisRequestsKey = (meetingId: string) =>
  [ANALYSIS_REQUESTS, meetingId] as const;

/** Refusals that mean the room declined an automatic run, not a fault. */
const DECLINED = new Set(['POLL_ANALYSIS_ARCHIVED', 'POLL_ANALYSIS_COOLDOWN']);
/** Refusals that are no fault: another run holds it, or its answers moved. */
const SETTLED = new Set(['POLL_ANALYSIS_BUSY', 'POLL_ANALYSIS_STALE']);

const refusalCode = (error: unknown) =>
  ((error ?? {}) as { code?: unknown }).code;

/** Whether an automatic refusal is one the host never needs to hear of. */
export const isDeclinedAnalysis = (error: unknown) => {
  const code = refusalCode(error);
  return typeof code === 'string' && DECLINED.has(code);
};

/**
 * Whether a manager's device may ask for this question's analysis on its
 * own. Never for an archived question, never again after a failure until a
 * manager asks, and once per answer count.
 */
export function autoAnalysisAllowed(
  poll: Pick<ProjectedPoll, 'archivedAt' | 'results'>,
  prior: AnalysisRequest | undefined
) {
  if (poll.archivedAt || prior?.failed) return false;
  return prior?.count !== (poll.results?.responseCount ?? 0);
}

/**
 * Each question's automatic analysis requests, kept in the query cache for
 * the meeting so they outlive the poll cards: switching list tabs or
 * reopening Polls never asks again for the same answers.
 */
export function analysisRequests(client: QueryClient, meetingId: string) {
  const key = analysisRequestsKey(meetingId);
  client.setQueryDefaults([ANALYSIS_REQUESTS], {
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const read = () => client.getQueryData<AnalysisRequests>(key) ?? {};
  const write = (pollId: string, next: AnalysisRequest | undefined) =>
    client.setQueryData<AnalysisRequests>(key, (current = {}) => {
      const { [pollId]: _prior, ...rest } = current;
      return next ? { ...rest, [pollId]: next } : rest;
    });
  return {
    get: (pollId: string) => read()[pollId],
    requested: (pollId: string, count: number) => write(pollId, { count }),
    /** A failure holds automatic runs back until a manager asks. */
    settled: (pollId: string, error?: unknown) => {
      if (!error) return;
      const code = refusalCode(error);
      if (typeof code === 'string' && SETTLED.has(code)) return;
      write(pollId, { count: read()[pollId]?.count ?? -1, failed: true });
    },
  };
}

/** The question as the room last listed it, from the polls query. */
export function cachedPoll(
  client: QueryClient,
  key: readonly unknown[],
  pollId: string
) {
  return client
    .getQueryData<PollsView>(key)
    ?.polls.find((poll) => poll.id === pollId);
}

export function useAnalysisRequests(meetingId: string) {
  const client = useQueryClient();
  return useMemo(
    () => analysisRequests(client, meetingId),
    [client, meetingId]
  );
}
