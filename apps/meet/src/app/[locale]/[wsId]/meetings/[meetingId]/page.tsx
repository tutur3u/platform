import {
  ArrowLeft,
  Calendar,
  Clock,
  ExternalLink,
  Users,
  Video,
} from '@tuturuuu/icons';
import { ActivityResultsPanel } from '@tuturuuu/meet-core/features/call/components/activity-results-panel';
import { meetingDisplayName } from '@tuturuuu/meet-core/features/call/lib/meeting-display-name';
import { MeetingProjects } from '@tuturuuu/meet-core/features/meeting-record/meeting-projects';
import { MeetingRecordSection } from '@tuturuuu/meet-core/features/meeting-record/meeting-record-section';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import {
  getLaunchableApp,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { CALENDAR_URL } from '@/constants/common';
import { CallEnded } from '@/features/call/components/call-ended';
import { MeetingDurationInfo } from '@/features/call/components/meeting-duration-info';
import { MeetingLocalTime } from '@/features/call/components/meeting-local-time';
import { MeetingPublicSettings } from '@/features/call/components/meeting-public-settings';
import { buildCalendarEventUrl } from '@/features/call/lib/calendar-link';
import { canReadMeetingRecordings } from '@tuturuuu/meet-core/features/call/lib/recording-access';
import { encodeRoomCode } from '@/features/call/lib/room-code';
import { readMeetingRoomPolicy } from '@/features/meeting-ai/server/room-access';
import { MeetingNotesSection } from '@/features/meeting-notes/meeting-notes-section';
import {
  getMeetWorkspaceContext,
  getMeetWorkspaceMemberAccess,
} from '../../workspace-context';
import { MeetingActions } from './meeting-actions';
import { loadMeetingCalendarEvent } from './meeting-calendar-event';
import { MeetingDetailRename } from './meeting-detail-rename';
import { RecordingSessionsOverview } from './recording-sessions-overview';

export const metadata: Metadata = {
  title: 'Meeting Details',
  description:
    'Manage Meeting Details in the Meetings area of your Tuturuuu workspace.',
};

/** Teach reports keep their own grades; hosts open them from the results. */
function teachReportsHref(workspaceSlug: string) {
  const teach = getLaunchableApp('teach');
  return teach
    ? resolveLaunchableAppUrl({
        app: teach,
        path: `/${encodeURIComponent(workspaceSlug)}/reports`,
      })
    : null;
}

interface MeetingDetailPageProps {
  params: Promise<{
    wsId: string;
    meetingId: string;
  }>;
}

export default async function MeetingDetailPage({
  params,
}: MeetingDetailPageProps) {
  await connection();

  const { wsId: id, meetingId } = await params;
  const { user, workspaceSlug, wsId } = await getMeetWorkspaceContext(id);
  const t = await getTranslations('meet.call');
  const details = await getTranslations('meet.details');
  const supabase = await createAdminClient({ noCookie: true });

  // Fetch meeting details
  const { data: meeting, error } = await supabase
    .from('workspace_meetings')
    .select(
      `
      *,
      creator:users!workspace_meetings_creator_id_fkey(
        display_name
      )
    `
    )
    .eq('id', meetingId)
    .eq('ws_id', wsId)
    .single();

  if (error || !meeting) {
    notFound();
  }

  const title = meetingDisplayName(meeting.name, t('untitled_meeting'));
  const rename = (
    <Suspense>
      <MeetingDetailRename
        accountId={user.id}
        meetingId={meetingId}
        name={meeting.name}
        wsId={wsId}
      />
    </Suspense>
  );
  // Permissions do not depend on room policy. Capture rejection immediately so
  // the ended-room shortcut and policy error precedence remain unchanged.
  const permissionsPromise = getPermissions({ user, wsId }).then(
    (permissions) => ({ permissions }),
    (error: unknown) => ({ error })
  );
  const memberPromise = getMeetWorkspaceMemberAccess(wsId, user.id);
  // The creator hosts only while still a MEMBER, matching the room APIs.
  const isHost = meeting.creator_id === user.id && (await memberPromise);
  const policy = await readMeetingRoomPolicy({
    meetingId,
    wsId,
    userId: user.id,
    isHost,
  });
  // A GUEST row opens this page but not the workspace's own pages.
  const canReadWorkspace = policy.ended ? await memberPromise : false;
  if (policy.ended)
    return (
      <CallEnded
        accountId={user.id}
        canManage={isHost}
        canReadNotes={policy.canReadNotes}
        canReadRecordings={canReadMeetingRecordings(policy, canReadWorkspace)}
        canReadWorkspace={canReadWorkspace}
        canStartMeeting={canReadWorkspace}
        shareNotesAfterMeeting={policy.settings?.shareNotesAfterMeeting}
        meetingId={meetingId}
        wsId={wsId}
        meetingName={title}
        backHref={canReadWorkspace ? `/${workspaceSlug}/meetings` : '/'}
        startedAt={meeting.time}
        renameAction={rename}
        notes={
          <MeetingNotesSection
            accountId={user.id}
            wsId={wsId}
            meetingId={meetingId}
            title={title}
            isHost={isHost}
            policy={policy}
            sharingControl={false}
          />
        }
        record={
          <>
            <MeetingRecordSection
              meetingId={meetingId}
              withProjects
              workspaceSlug={workspaceSlug}
              wsId={wsId}
            />
            <ActivityResultsPanel
              meetingId={meetingId}
              teachHref={teachReportsHref(workspaceSlug)}
            />
          </>
        }
      />
    );
  const permissionOutcome = await permissionsPromise;
  if ('error' in permissionOutcome) throw permissionOutcome.error;
  const { permissions } = permissionOutcome;
  const calendarEvent = await loadMeetingCalendarEvent({
    supabase,
    permissions,
    wsId,
    meetingId,
  });

  return (
    <div className="container mx-auto max-w-4xl p-6">
      {/* Header */}
      <div className="mb-8">
        <Button asChild variant="ghost" className="mb-4">
          <Link href={`/${workspaceSlug}/meetings`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {details('back')}
          </Link>
        </Button>

        <div className="flex items-start justify-between">
          <div>
            <h1 className="break-words font-bold text-3xl tracking-tight">
              {meeting.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4" />
                <MeetingLocalTime value={meeting.time} pattern="PPP" />
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4" />
                <MeetingLocalTime value={meeting.time} pattern="p" />
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4" />
                {meeting.creator.display_name}
              </div>
            </div>
            <div className="mt-3">
              <MeetingProjects meetingId={meetingId} wsId={wsId} />
            </div>
          </div>
        </div>
      </div>

      <div className="mb-6">
        <MeetingNotesSection
          accountId={user.id}
          wsId={wsId}
          meetingId={meetingId}
          title={title}
          isHost={isHost}
          policy={policy}
        />
      </div>
      <div className="mb-6">
        <MeetingRecordSection
          meetingId={meetingId}
          workspaceSlug={workspaceSlug}
          wsId={wsId}
        />
      </div>
      <ActivityResultsPanel
        className="mb-6"
        meetingId={meetingId}
        teachHref={teachReportsHref(workspaceSlug)}
      />
      {/* Meeting Details */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Meeting Info */}
        <Card>
          <CardHeader>
            <CardTitle>{details('info')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <h4 className="font-medium">{details('name')}</h4>
              <p className="text-muted-foreground">{meeting.name}</p>
            </div>
            <div>
              <h4 className="font-medium">{details('scheduled')}</h4>
              <p className="text-muted-foreground">
                <MeetingLocalTime value={meeting.time} pattern="PPP p" />
              </p>
            </div>
            <div>
              <h4 className="font-medium">{details('creator')}</h4>
              <p className="text-muted-foreground">
                {meeting.creator.display_name}
              </p>
            </div>
            <div>
              <h4 className="font-medium">{details('created')}</h4>
              <p className="text-muted-foreground">
                <MeetingLocalTime value={meeting.created_at} pattern="PPP p" />
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Recording Sessions */}
        <Card>
          <CardHeader>
            <CardTitle>{details('recordings')}</CardTitle>
            <CardDescription>{details('recordings_hint')}</CardDescription>
          </CardHeader>
          <CardContent>
            <RecordingSessionsOverview wsId={wsId} meetingId={meetingId} />
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <MeetingDurationInfo hostId={meeting.creator_id} />
      </div>
      {isHost && (
        <div className="mt-6">
          <MeetingPublicSettings meetingId={meetingId} />
        </div>
      )}
      {/* Actions */}
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Button asChild size="lg">
          <Link href={`/r/${encodeRoomCode(meetingId)}`}>
            <Video className="mr-2 h-4 w-4" />
            {t('join_call')}
          </Link>
        </Button>
        {calendarEvent && (
          <Button asChild size="lg" variant="outline">
            <a
              href={buildCalendarEventUrl(
                CALENDAR_URL,
                workspaceSlug,
                calendarEvent
              )}
              rel="noreferrer"
              target="_blank"
            >
              <Calendar className="mr-2 h-4 w-4" />
              {t('open_in_calendar')}
              <ExternalLink className="ml-2 h-3.5 w-3.5" />
            </a>
          </Button>
        )}
        <MeetingActions wsId={wsId} meetingId={meetingId} />
        {rename}
      </div>
    </div>
  );
}
