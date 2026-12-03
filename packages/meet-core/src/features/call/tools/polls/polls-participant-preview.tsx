'use client';

import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import { participantPolls } from '../../lib/participant-views';
import type { PollActionResult } from '../../lib/polls-client';
import {
  ignorePreviewAction,
  ParticipantPreviewBody,
  type useParticipantPreviewToggle,
} from '../participant-preview';
import { PollCard } from './poll-card';

const noSave = async (): Promise<PollActionResult> => ({});

/** The launched polls as a participant who has not voted sees them. */
export function PollsParticipantPreview({
  polls,
  meetingId,
  locale,
  live,
  state,
}: {
  state: ReturnType<typeof useParticipantPreviewToggle>;
  polls: readonly ProjectedPoll[];
  meetingId: string;
  locale: 'en' | 'vi';
  live: boolean;
}) {
  const visible = participantPolls(polls);
  if (!visible.length) return null;
  return (
    <ParticipantPreviewBody state={state} live={live}>
      {visible.map((poll) => (
        <PollCard
          key={poll.id}
          poll={poll}
          busy={false}
          canManage={false}
          meetingId={meetingId}
          onAction={ignorePreviewAction}
          onAnalyze={ignorePreviewAction}
          onSave={noSave}
          locale={locale}
        />
      ))}
    </ParticipantPreviewBody>
  );
}
