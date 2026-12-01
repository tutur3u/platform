'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { MeetAiRefusalState } from './meet-ai-refusal-state';
import type { MeetAiRefusal } from './refusal-types';

/**
 * Shows a refused transcript, notes or AI activity request with the same
 * state as the chat surfaces, including its one action.
 */
export function showMeetAiRefusalToast(
  refusal: MeetAiRefusal,
  {
    retry,
    ...options
  }: { meetingId?: string; wsId?: string; retry?: () => void } = {}
) {
  const id = `meet-ai-refusal:${refusal.code}`;
  toast.custom(
    () => (
      <MeetAiRefusalState
        refusal={refusal}
        {...options}
        onRetry={
          retry
            ? () => {
                toast.dismiss(id);
                retry();
              }
            : undefined
        }
      />
    ),
    { id }
  );
}
