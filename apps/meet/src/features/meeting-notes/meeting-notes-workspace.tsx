'use client';

import { showMeetingAiFailure } from '@tuturuuu/meet-core/features/meeting-ai/failure-toast.ts';
import { useTranslations } from 'next-intl';
import { useMeetingAi } from '@/features/meeting-ai/use-meeting-ai';
import { ManualMeetingTask } from './manual-meeting-task';
import { MeetingNotesView } from './meeting-notes-view';
import type { NotesAccess } from './notes-access';
import { NotesHostActions } from './notes-host-actions';
import { NotesVisibility } from './notes-visibility';

/**
 * Meeting page notes and transcript. Data comes from the access-checked
 * meet-ai state route; the page only mounts this for viewers the room policy
 * already allows to read notes.
 */
export function MeetingNotesWorkspace({
  accountId,
  wsId,
  meetingId,
  title,
  access,
  shareNotesAfterMeeting,
  sharingControl,
}: {
  accountId?: string;
  wsId: string;
  meetingId: string;
  title: string;
  access: NotesAccess;
  shareNotesAfterMeeting: boolean;
  sharingControl: boolean;
}) {
  const t = useTranslations('meet.ai');
  const ai = useMeetingAi(wsId, meetingId, [], false);
  const canManage = Boolean(ai.data?.canManage && ai.data.configured);
  return (
    <MeetingNotesView
      accountId={accountId}
      wsId={wsId}
      meetingId={meetingId}
      title={title}
      data={ai.data}
      isLoading={ai.isLoading}
      error={ai.error}
      hostActions={
        <div className="flex flex-wrap items-center gap-2">
          {access === 'host' && (
            <ManualMeetingTask wsId={wsId} meetingId={meetingId} />
          )}
          {canManage && ai.data && (
            <NotesHostActions
              sessions={ai.data.sessions}
              busy={ai.busy}
              onFinish={(sessionId) =>
                void ai
                  .finish(sessionId)
                  .catch((error: unknown) => showMeetingAiFailure(t, error))
              }
            />
          )}
        </div>
      }
      visibility={
        <NotesVisibility
          wsId={wsId}
          meetingId={meetingId}
          access={access}
          shareNotesAfterMeeting={shareNotesAfterMeeting}
          sharingControl={sharingControl}
        />
      }
    />
  );
}
