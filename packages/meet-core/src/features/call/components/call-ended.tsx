'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { MeetSettingsMount } from '../../meet-settings/settings-mount';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { useEndedNavigationBreadcrumb } from '../hooks/use-ended-navigation-breadcrumb';
import { useEndedRoom } from '../hooks/use-ended-room';
import type { CallLifecycle } from '../lib/call-state';
import { EndedActivities } from './ended-activities';
import { EndedMeetingFactsRow } from './ended-meeting-facts-row';
import { EndedMeetingRating } from './ended-meeting-rating';
import { EndedMoreMenu } from './ended-more-menu';
import {
  EndedNotesPanel,
  isEndedReader,
  useEndedNotes,
} from './ended-notes-panel';
import { EndedRecapHeader } from './ended-recap-header';
import { NewMeetingButton } from './new-meeting-button';

/**
 * The meeting recap shown once a room closes, or after this device leaves.
 * One header carries the title, facts and actions; notes take the main
 * column, and the meeting's activities and the private rating sit beside
 * them on wide screens and below them on phones.
 */
export function CallEnded({
  accountId,
  lifecycle = 'ended',
  canManage,
  canReadNotes,
  canStartMeeting = false,
  canReadWorkspace = false,
  canReadRecordings = false,
  canRate = true,
  hostName,
  wsId,
  meetingId,
  meetingName,
  startedAt,
  backHref,
  saving = false,
  notes,
  record,
  renameAction,
}: {
  accountId: string;
  /** `ended` when the room closed; any other value means this device left. */
  lifecycle?: CallLifecycle;
  canManage: boolean;
  canReadNotes: boolean;
  /** Workspace members outside Parley may start another meeting from here. */
  canStartMeeting?: boolean;
  /** Workspace members may open the meeting's workspace pages. */
  canReadWorkspace?: boolean;
  /** The room's recording rule: the host, or approved while shared. */
  canReadRecordings?: boolean;
  /** Off for a guest who left: rating needs the session that just ended. */
  canRate?: boolean;
  /** The host's display name, for the default title of the next meeting. */
  hostName?: string;
  wsId: string;
  meetingId: string;
  meetingName: string;
  /** When the meeting was scheduled or opened, shown in the header. */
  startedAt?: string | null;
  backHref: string;
  saving?: boolean;
  /** Replaces the default notes reader, e.g. with the meeting page reader. */
  notes?: ReactNode;
  /** The meeting record, shown whether or not notes exist. */
  record?: ReactNode;
  /** Meeting management action supplied by the workspace detail page. */
  renameAction?: ReactNode;
}) {
  const ended = lifecycle === 'ended';
  useEndedRoom(accountId, meetingId, ended);
  useEndedNavigationBreadcrumb(true);
  const queryClient = useQueryClient();
  const t = useTranslations('meet.call');
  const canSeeNotes = canManage || canReadNotes;
  const { ai, availability } = useEndedNotes(wsId, meetingId, canSeeNotes);
  const reader = isEndedReader(availability) ? availability : null;
  const rejoinable = !ended;
  const backLink = (primary: boolean) => (
    <Button asChild variant={primary ? 'default' : 'outline'} shape="pill">
      <Link
        href={backHref}
        onClick={() => {
          void queryClient.invalidateQueries({
            queryKey: ['meetings'],
            refetchType: 'all',
          });
          void queryClient.invalidateQueries({
            queryKey: ['meet-room-state', meetingId],
          });
        }}
      >
        <ArrowLeft className="size-4" />
        {t('back_to_meet')}
      </Link>
    </Button>
  );
  const primary = rejoinable ? (
    <Button
      shape="pill"
      onClick={() => window.location.reload()}
      disabled={saving}
    >
      {t('rejoin_call')}
    </Button>
  ) : (
    backLink(true)
  );
  const secondary = rejoinable ? (
    backLink(false)
  ) : canStartMeeting ? (
    <NewMeetingButton
      wsId={wsId}
      hostName={hostName}
      disabled={saving}
      variant="outline"
      className="rounded-full"
    />
  ) : null;
  const hint = !ended
    ? t('call_left_hint')
    : !canSeeNotes
      ? t('ended_hint')
      : undefined;
  // Only a closed room has a recap body; a device that left can rejoin.
  const main = ended
    ? reader
      ? (notes ?? (
          <EndedNotesPanel accountId={accountId} ai={ai} reader={reader} />
        ))
      : null
    : null;
  const aside = (
    <>
      {ended && (
        <EndedActivities
          accountId={accountId}
          wsId={wsId}
          meetingId={meetingId}
          canOpenWorkspace={canReadWorkspace}
          canReadRecordings={canReadRecordings}
        />
      )}
      {canRate && (
        <EndedMeetingRating accountId={accountId} meetingId={meetingId} />
      )}
    </>
  );
  return (
    <main className="min-h-dvh bg-background px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 lg:pt-12">
      {/* The workspace shell brings its own; only a room page mounts this. */}
      <MeetSettingsMount
        place="ended"
        meeting={{
          id: meetingId,
          host: canManage,
          recordings: canReadRecordings,
        }}
      />
      <div className="mx-auto grid w-full max-w-6xl gap-6">
        <EndedRecapHeader
          meetingName={meetingName}
          status={t(ended ? 'call_ended_title' : 'call_left_title')}
          hint={hint}
          startedAt={startedAt}
          saving={saving}
          facts={
            <EndedMeetingFactsRow
              accountId={accountId}
              wsId={wsId}
              meetingId={meetingId}
              canSeeNotes={canSeeNotes}
              canReadRecordings={canReadRecordings}
            />
          }
          actions={
            <>
              {primary}
              {secondary}
            </>
          }
          more={
            <>
              {renameAction}
              <EndedMoreMenu
                accountId={accountId}
                wsId={wsId}
                meetingId={meetingId}
                disabled={saving}
                canRestore={ended && canManage}
                canAddTask={
                  canManage && MEETING_APP === 'meet' && availability === 'none'
                }
              />
            </>
          }
        />
        <div
          className={cn(
            'grid items-start gap-6',
            main || record
              ? 'lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]'
              : 'md:grid-cols-2'
          )}
        >
          {(main || record) && (
            <div className="grid min-w-0 gap-6">
              {main && (
                <div id="meet-recap-notes" className="min-w-0 scroll-mt-6">
                  {main}
                </div>
              )}
              {record}
            </div>
          )}
          <aside
            className={
              main || record ? 'grid min-w-0 content-start gap-6' : 'contents'
            }
          >
            {aside}
          </aside>
        </div>
      </div>
    </main>
  );
}
