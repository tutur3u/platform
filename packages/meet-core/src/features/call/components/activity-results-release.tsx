'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Send, Undo2 } from '@tuturuuu/icons';
import {
  type MeetActivityResultActionInput,
  postMeetActivityResultAction,
} from '@tuturuuu/internal-api/meet-call-results';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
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
