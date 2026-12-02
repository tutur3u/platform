'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Pencil } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MeetingTitle } from '@/features/call/components/meeting-title';
import { meetingsQueryPrefix } from '../components/use-meeting-pages';

export function MeetingDetailRenameButton({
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
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations('meet.call');

  return (
    <MeetingTitle
      canManage
      key={meetingId}
      meetingId={meetingId}
      onSaved={() => {
        void queryClient.invalidateQueries({
          queryKey: meetingsQueryPrefix(wsId, accountId),
        });
        router.refresh();
      }}
      title={name}
      trigger={
        <Button size="sm" variant="ghost">
          <Pencil aria-hidden="true" className="size-4" />
          {t('rename_meeting')}
        </Button>
      }
    />
  );
}
