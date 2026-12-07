'use client';
import { useMutation } from '@tanstack/react-query';
import { updateMeetNotesSharing } from '@tuturuuu/internal-api/meet-ai';
import { toast } from '@tuturuuu/ui/sonner';
import { ScrollText } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import type { MeetRoomController } from '../lib/room-controller';
import { useScenarioGuardrails } from '../scenario-room/scenario-room-context';
import { MeetSettingsCard, MeetSettingsToggle } from './meet-settings-card';

/** Host-only: whether admitted participants can read the transcript and notes. */
export function NotesAccessSettings(
  props: ComponentProps<typeof NotesAccessToggle>
) {
  // Scenario rooms keep the transcript and notes with the facilitator.
  const scenario = useScenarioGuardrails();
  if (scenario) return null;
  return <NotesAccessToggle {...props} />;
}

function NotesAccessToggle({
  room,
  wsId,
  meetingId,
}: {
  room: Pick<MeetRoomController, 'state' | 'shareNotes'>;
  wsId?: string;
  meetingId: string;
}) {
  const t = useTranslations('meet.call');
  const ai = useTranslations('meet.ai');
  const enable = useMutation({
    mutationFn: (workspaceId: string) =>
      updateMeetNotesSharing(workspaceId, meetingId, { shareNotes: true }),
    onError: () => toast.error(ai('off_workspace')),
  });
  return (
    <MeetSettingsCard>
      <MeetSettingsToggle
        id="meet-share-notes"
        icon={<ScrollText className="size-4" />}
        label={t('share_notes')}
        hint={t('share_notes_hint')}
        checked={room.state.settings.shareNotes === true}
        disabled={
          enable.isPending || (!wsId && room.state.settings.shareNotes !== true)
        }
        onCheckedChange={(checked) => {
          if (!checked) room.shareNotes(false);
          else if (wsId && !enable.isPending) enable.mutate(wsId);
        }}
      />
    </MeetSettingsCard>
  );
}
