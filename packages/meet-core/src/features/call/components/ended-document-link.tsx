'use client';
import { useQuery } from '@tanstack/react-query';
import { FileText } from '@tuturuuu/icons';
import { readMeetDocumentLink } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { TTR_URL } from '../../../constants/common';

/**
 * Opens the workspace Document behind the meeting's shared document. Shown
 * only to people the server reports have Documents access in the workspace.
 */
export function EndedDocumentLink({
  wsId,
  meetingId,
  className,
}: {
  wsId: string;
  meetingId: string;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  const { data } = useQuery({
    queryKey: ['meet-document-link', meetingId],
    queryFn: () => readMeetDocumentLink(meetingId),
    staleTime: 60_000,
    retry: false,
  });
  if (!data?.documentId) return null;
  return (
    <Button
      asChild
      size="lg"
      variant="outline"
      shape="pill"
      className={className}
    >
      <a
        href={`${TTR_URL}/${encodeURIComponent(wsId)}/documents/${encodeURIComponent(data.documentId)}`}
      >
        <FileText className="size-4" />
        {t('open_meeting_document')}
      </a>
    </Button>
  );
}
