'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { PollActionResult } from '../../lib/polls-client';
import { showMeetAiRefusalToast } from '../../../meet-ai-refusal/refusal-toast';
import { structuredMeetAiRefusal } from '../../../meet-ai-refusal/refusal-from-error';
import { PollsClosingError } from './use-polls-stop';

type FailedRequest = { status?: unknown; message?: unknown; code?: unknown };

/** The room's refusal code while another request holds the lease. */
function analysisInProgress(error: unknown) {
  return ((error ?? {}) as FailedRequest).code === 'POLL_ANALYSIS_BUSY';
}

/**
 * Toasts for Mira's answer analysis, so every Analyze now click ends with
 * visible feedback. An automatic refresh stays quiet unless it fails for a
 * reason the host can act on.
 */
export function useAnalysisFeedback(meetingId: string) {
  const t = useTranslations('meet.call.polls');
  return useMemo(
    () => ({
      done(result: PollActionResult, manual: boolean) {
        if (!manual) return;
        if (result.analyzed) toast.success(t('analysis_updated'));
        else toast.info(t('analysis_current'));
      },
      failed(error: unknown, manual: boolean, retry: () => void) {
        // Polls is closing for everyone: a press still says it did not run.
        if (error instanceof PollsClosingError) {
          if (manual)
            toast.error(t('analysis_failed'), {
              id: `meet-poll-analysis:${meetingId}`,
            });
          return;
        }
        // Another request holds the analysis, including one that died before
        // releasing it; its lease expires on its own within 90 seconds.
        if (analysisInProgress(error)) {
          if (manual) toast.info(t('analysis_in_progress'));
          return;
        }
        const refusal = structuredMeetAiRefusal(error);
        if (refusal) {
          showMeetAiRefusalToast(refusal, { meetingId, retry });
          return;
        }
        const { message } = (error ?? {}) as FailedRequest;
        toast.error(t('analysis_failed'), {
          id: `meet-poll-analysis:${meetingId}`,
          description:
            typeof message === 'string' && message ? message : undefined,
          action: { label: t('retry'), onClick: retry },
        });
      },
    }),
    [t, meetingId]
  );
}
