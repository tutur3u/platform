'use client';

import type { ReactNode } from 'react';
import { MeetAiRefusalState } from './meet-ai-refusal-state';
import { structuredMeetAiRefusal } from './refusal-from-error';

/**
 * In a surface's error slot: a Mira action refused by a setting shows its
 * reason and the one action this viewer can take, in place. Owners, admins
 * and staff accept the Mira terms in the Mira dialog and `retry` runs the
 * action again; others can request a fix in the call. Any other failure
 * keeps the surface's own message.
 */
export function MiraBlockedNotice({
  error,
  meetingId,
  wsId,
  retry,
  children,
}: {
  error: unknown;
  meetingId?: string;
  wsId?: string;
  retry?: () => void;
  /** The surface's own message for every other failure. */
  children?: ReactNode;
}) {
  const refusal = structuredMeetAiRefusal(error);
  if (!refusal) return children ?? null;
  return (
    <MeetAiRefusalState
      refusal={refusal}
      meetingId={meetingId}
      wsId={wsId}
      onRetry={retry ? () => retry() : undefined}
    />
  );
}
