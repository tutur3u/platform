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
  options: { meetingId?: string; wsId?: string } = {}
) {
  toast.custom(() => <MeetAiRefusalState refusal={refusal} {...options} />, {
    id: `meet-ai-refusal:${refusal.code}`,
  });
}
