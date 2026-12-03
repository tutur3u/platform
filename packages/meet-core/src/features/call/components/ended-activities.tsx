'use client';
import { useQuery } from '@tanstack/react-query';
import {
  ExternalLink,
  FileText,
  Layers,
  type LucideIcon,
  Shapes,
  Video,
} from '@tuturuuu/icons';
import { readMeetRecording, readMeetRecordings } from '@tuturuuu/internal-api';
import { readMeetDocumentLink } from '@tuturuuu/internal-api/meet-call';
import { listMeetWhiteboards } from '@tuturuuu/internal-api/meet-whiteboard';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId, useState } from 'react';
import { TTR_URL } from '../../../constants/common';
import { type EndedActivity, endedActivities } from '../lib/ended-activities';
import { endedQueryKeys } from '../lib/ended-query-keys';
import { retryRoomRead, roomReadRetryDelay } from '../lib/room-read-retry';
import { MeetingLocalTime } from './meeting-local-time';

const ICONS = {
  document: FileText,
  whiteboard: Shapes,
  recording: Video,
} as const satisfies Record<EndedActivity['kind'], LucideIcon>;

/**
 * Everything this meeting left behind that the viewer may still open. Each
 * source is read through its own access-checked route, so a refused read
 * only hides that source and never reveals that it exists.
 */
export function EndedActivities({
  accountId,
  wsId,
  meetingId,
  canOpenWorkspace,
  canReadRecordings,
}: {
  accountId: string;
  wsId: string;
  meetingId: string;
  /** Workspace members may follow links into the workspace's own pages. */
  canOpenWorkspace: boolean;
  canReadRecordings: boolean;
}) {
  const t = useTranslations('meet.call');
  const titleId = useId();
  // The document link opens a workspace page, so only members read it.
  const document = useQuery({
    queryKey: endedQueryKeys.documentLink(meetingId, accountId),
    queryFn: () => readMeetDocumentLink(meetingId),
    enabled: canOpenWorkspace,
    staleTime: 60_000,
    retry: false,
  });
  const boards = useQuery({
    queryKey: endedQueryKeys.whiteboards(meetingId, accountId),
    queryFn: () => listMeetWhiteboards(meetingId),
    staleTime: 60_000,
    retry: false,
  });
  const recordings = useQuery({
    queryKey: endedQueryKeys.recordings(meetingId, accountId),
    queryFn: () => readMeetRecordings(meetingId),
    enabled: canReadRecordings,
    retry: retryRoomRead,
    retryDelay: roomReadRetryDelay,
  });
  const loading =
    (canOpenWorkspace && document.isPending) ||
    boards.isPending ||
    (canReadRecordings && recordings.isPending);
  // Cached answers render only while access holds: a refused refetch keeps
  // its earlier data in the cache, so a failed query shows nothing.
  const items = endedActivities({
    documentId:
      canOpenWorkspace && !document.isError
        ? (document.data?.documentId ?? null)
        : null,
    boards: boards.isError ? [] : (boards.data?.links ?? []),
    // Only a list the room returned to this mount: access can change while
    // the page is open, and the room decides it.
    recordings:
      canReadRecordings && recordings.isFetchedAfterMount && !recordings.isError
        ? (recordings.data?.recordings ?? [])
        : [],
  });
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={loading || undefined}
      className="grid rounded-2xl border bg-card text-card-foreground shadow-sm"
    >
      <h2
        id={titleId}
        className="px-4 pt-4 pb-2 font-semibold text-base tracking-tight"
      >
        {t('ended_activities_title')}
      </h2>
      {items.length ? (
        <ul className="grid divide-y border-t">
          {items.map((item) => (
            <li key={item.key}>
              <ActivityRow
                wsId={wsId}
                meetingId={meetingId}
                canOpenWorkspace={canOpenWorkspace}
                item={item}
              />
            </li>
          ))}
        </ul>
      ) : loading ? (
        <p role="status" className="px-4 pb-4 text-muted-foreground text-sm">
          {t('ended_activities_loading')}
        </p>
      ) : (
        <Empty
          compact
          announce
          icon={Layers}
          title={t('ended_activities_empty')}
        />
      )}
    </section>
  );
}

const rowClass =
  'flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-60';

function ActivityRow({
  wsId,
  meetingId,
  canOpenWorkspace,
  item,
}: {
  wsId: string;
  meetingId: string;
  canOpenWorkspace: boolean;
  item: EndedActivity;
}) {
  const t = useTranslations('meet.call');
  const [opening, setOpening] = useState(false);
  const Icon = ICONS[item.kind];
  const body = (title: ReactNode, meta: string, external = false) => (
    <>
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
      >
        <Icon className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium text-sm">{title}</span>
        <span className="truncate text-muted-foreground text-xs">{meta}</span>
      </span>
      {external && (
        <ExternalLink
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
    </>
  );
  const base = `${TTR_URL}/${encodeURIComponent(wsId)}`;
  switch (item.kind) {
    case 'document':
      if (!canOpenWorkspace) return null;
      return (
        <a
          className={rowClass}
          href={`${base}/documents/${encodeURIComponent(item.documentId)}`}
        >
          {body(t('open_meeting_document'), t('ended_activity_document'), true)}
        </a>
      );
    case 'whiteboard':
      // The board page requires workspace membership, so other attendees
      // see the board listed without a link they could not open.
      if (!canOpenWorkspace)
        return (
          <div className={rowClass}>
            {body(item.title, t('ended_activity_whiteboard'))}
          </div>
        );
      return (
        <a
          className={rowClass}
          href={`${base}/whiteboards/${encodeURIComponent(item.boardId)}`}
        >
          {body(item.title, t('ended_activity_whiteboard'), true)}
        </a>
      );
    case 'recording': {
      const meta =
        item.status === 'ready'
          ? item.minutes !== null
            ? t('ended_activity_recording_minutes', { minutes: item.minutes })
            : t('ended_activity_recording')
          : t('ended_recording_processing');
      const title = <MeetingLocalTime value={item.startedAt} pattern="PPP p" />;
      if (item.status !== 'ready')
        return <div className={rowClass}>{body(title, meta)}</div>;
      return (
        <button
          type="button"
          className={rowClass}
          disabled={opening}
          aria-label={`${t('download_recording')}: ${meta}`}
          onClick={async () => {
            // Open the tab inside the click so the browser allows it, then
            // point it at the short-lived signed address.
            const tab = window.open('about:blank', '_blank');
            if (tab) tab.opener = null;
            setOpening(true);
            try {
              const { url } = await readMeetRecording(
                meetingId,
                item.sessionId
              );
              if (tab) tab.location.href = url;
              else window.location.assign(url);
            } catch {
              tab?.close();
              toast.error(t('recording_unavailable'));
            } finally {
              setOpening(false);
            }
          }}
        >
          {body(title, meta, true)}
        </button>
      );
    }
  }
}
