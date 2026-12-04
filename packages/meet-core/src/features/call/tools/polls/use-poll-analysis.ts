'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import {
  type PollActionResult,
  pollsKey,
  sendPollAction,
} from '../../lib/polls-client';
import type { PollAction } from '../../server/polls';
import { useAnalysisFeedback } from './analysis-feedback';
import {
  type analysisRequests,
  autoAnalysisAllowed,
  cachedPoll,
  isDeclinedAnalysis,
} from './analysis-requests';
import { withTransientRetry } from './analysis-retry';

type AnalyzeAction = Extract<PollAction, { action: 'mira_analyze' }>;
type Requests = ReturnType<typeof analysisRequests>;

/**
 * Sends one analysis request. A manager's own request gets one quiet retry
 * after a brief provider outage; an automatic one never retries, and its
 * failure holds automatic runs back until a manager asks. The failure is
 * recorded here, not in a component callback, so it holds even when Polls
 * closes before the request ends.
 */
export function sendPollAnalysis(
  meetingId: string,
  action: AnalyzeAction,
  requests: Requests
): Promise<PollActionResult> {
  const send = () => sendPollAction(meetingId, action);
  return (action.explicit ? withTransientRetry(send) : send()).catch(
    (error: unknown) => {
      requests.settled(action.pollId, error);
      throw error;
    }
  );
}

/**
 * The analysis entry point for poll cards. An automatic request runs only
 * when the question allows one (see `autoAnalysisAllowed`), checked against
 * the meeting's cached requests rather than the card, so a remount or a tab
 * switch never asks again. A manager's press always runs and is explicit.
 */
export function usePollAnalyze(
  meetingId: string,
  accountId: string,
  requests: Requests,
  mutate: (
    action: PollAction,
    options: {
      onSuccess: (result: PollActionResult) => void;
      onError: (error: Error) => void;
    }
  ) => void
) {
  const client = useQueryClient();
  const feedback = useAnalysisFeedback(meetingId);
  const analyze = useCallback(
    (action: AnalyzeAction, manual: boolean) => {
      const poll = cachedPoll(
        client,
        pollsKey(meetingId, accountId),
        action.pollId
      );
      if (
        !manual &&
        (!poll || !autoAnalysisAllowed(poll, requests.get(action.pollId)))
      )
        return;
      requests.requested(action.pollId, poll?.results?.responseCount ?? 0);
      const { explicit: _explicit, ...auto } = action;
      mutate(manual ? { ...auto, explicit: true } : auto, {
        onSuccess: (result) => feedback.done(result, manual),
        onError: (error) => {
          // The room declined an automatic run (archived, or cooling down
          // after a failure): nothing for the host to act on.
          if (!manual && isDeclinedAnalysis(error)) return;
          feedback.failed(error, manual, () => analyze(action, true));
        },
      });
    },
    [client, meetingId, accountId, requests, mutate, feedback]
  );
  return analyze;
}
