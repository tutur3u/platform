'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Send, Undo2 } from '@tuturuuu/icons';
import {
  draftMeetActivityResultFeedback,
  type MeetActivityResultActionInput,
  postMeetActivityResultAction,
} from '@tuturuuu/internal-api/meet-call-results';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { structuredMeetAiRefusal } from '../../meet-ai-refusal/refusal-from-error';
import { showMeetAiRefusalToast } from '../../meet-ai-refusal/refusal-toast';
import {
  type MeetManagerAttempt,
  meetActivityResultsSchema,
} from '../lib/activity-results';

export const activityResultsQueryKey = (meetingId: string) =>
  ['meet-activity-results', meetingId] as const;

/** Sends a manager action and stores the refreshed payload it returns. */
export function useActivityResultAction(meetingId: string) {
  const queryClient = useQueryClient();
  const t = useTranslations('meet.activity_results');
  return useMutation({
    mutationFn: async (input: MeetActivityResultActionInput) =>
      meetActivityResultsSchema.parse(
        await postMeetActivityResultAction(meetingId, input)
      ),
    onSuccess: (data) =>
      queryClient.setQueryData(activityResultsQueryKey(meetingId), data),
    onError: () => {
      toast.error(t('action_failed'));
      void queryClient.invalidateQueries({
        queryKey: activityResultsQueryKey(meetingId),
      });
    },
  });
}

/** Asks for a manager-only AI draft on one answer, only when clicked. */
export function useActivityResultAiDraft(meetingId: string) {
  const queryClient = useQueryClient();
  const t = useTranslations('meet.activity_results');
  const locale = useLocale() === 'vi' ? 'vi' : 'en';
  return useMutation({
    mutationFn: async (resultId: string) =>
      meetActivityResultsSchema.parse(
        await draftMeetActivityResultFeedback(
          meetingId,
          { resultId, locale },
          crypto.randomUUID()
        )
      ),
    onSuccess: (data) =>
      queryClient.setQueryData(activityResultsQueryKey(meetingId), data),
    onError: (error) => {
      // A refused draft shows the same state as other Meet AI requests.
      const refusal = structuredMeetAiRefusal(error);
      if (refusal) showMeetAiRefusalToast(refusal, { meetingId });
      else toast.error(t('ai_failed'));
    },
  });
}

/** Per-activity release: learners see their marks only after this. */
export function ActivityResultsReleaseButton({
  attempt,
  meetingId,
}: {
  attempt: MeetManagerAttempt;
  meetingId: string;
}) {
  const t = useTranslations('meet.activity_results');
  const action = useActivityResultAction(meetingId);
  const released = attempt.released_at !== null;
  return (
    <Button
      disabled={action.isPending}
      onClick={() =>
        action.mutate({
          action: 'release',
          attemptRef: attempt.id,
          released: !released,
        })
      }
      size="sm"
      variant={released ? 'ghost' : 'outline'}
    >
      {released ? <Undo2 className="size-4" /> : <Send className="size-4" />}
      {released ? t('withdraw') : t('release')}
    </Button>
  );
}
