import { canRenameMeetingDetail } from '@/features/call/lib/meeting-detail-rename.server';
import { MeetingDetailRenameButton } from './meeting-detail-rename-button';

export async function MeetingDetailRename({
  accountId,
  meetingId,
  name,
  wsId,
}: {
  accountId: string;
  meetingId: string;
  name: string;
  wsId: string;
}) {
  if (!(await canRenameMeetingDetail(meetingId, wsId))) return null;

  return (
    <MeetingDetailRenameButton
      accountId={accountId}
      meetingId={meetingId}
      name={name}
      wsId={wsId}
    />
  );
}
