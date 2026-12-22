import { CallEnded } from '@tuturuuu/meet-core/features/call/components/call-ended';
import { MeetGuestJoin } from '@tuturuuu/meet-core/features/call/components/guest-join';
import { GuestVerificationOverrideBanner } from '@tuturuuu/meet-core/features/call/components/guest-verification-override-banner';
import { resolveMeetGuestVerificationPolicy } from '@tuturuuu/meet-core/features/call/server/guest-verification-override';
import {
  readMiraBoxTickedByDefaultForMeeting,
  readOpenMiraAcceptanceRevision,
} from '@tuturuuu/meet-core/features/live-assistant/server/room-mira-evidence';
import { CallShell } from '@tuturuuu/meet-core/features/call/components/device-session-gate';
import { isMeetFormsEnabled } from '@tuturuuu/meet-core/features/call/server/forms/enabled';
import { isMeetSameRoomAudioAllowedForActor } from '@tuturuuu/meet-core/features/call/server/same-room-audio';
import { isMeetUxV2Enabled } from '@tuturuuu/meet-core/features/call/server/ux-v2';
import {
  AccountRequiredInvite,
  MeetingPublicInvite,
} from '@tuturuuu/meet-core/features/call/components/meeting-public-invite';
import { ParticipantNameForm } from '@tuturuuu/meet-core/features/call/components/participant-name-form';
import { RoomUnavailable } from '@tuturuuu/meet-core/features/call/components/room-unavailable';
import { ScenarioRoomProvider } from '@tuturuuu/meet-core/features/call/scenario-room/scenario-room-context';
import {
  getMeetCallAccess,
  MeetCallAccessError,
} from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  getMeetGuestCallAccess,
  meetGuestTurnstileSiteKey,
  resolveMeetGuestJoin,
} from '@tuturuuu/meet-core/features/call/lib/guest-access';
import { readMeetGuestCookie } from '@tuturuuu/meet-core/features/call/lib/guest-cookie';
import { buildMeetSeo } from '@tuturuuu/meet-core/features/call/lib/seo/metadata';
import { meetSeoToNextMetadata } from '@tuturuuu/meet-core/features/call/lib/seo/next-metadata';
import { meetingDisplayName } from '@tuturuuu/meet-core/features/call/lib/meeting-display-name';
import { getMeetingPublicInfo } from '@tuturuuu/meet-core/features/call/lib/meeting-public-info';
import { decodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { MeetSettingsProvider } from '@tuturuuu/meet-core/features/meet-settings/open-settings';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { meetingDetailsPath } from '@tuturuuu/meet-core/features/call/lib/meeting-details-path';
import { canReadMeetingRecordings } from '@tuturuuu/meet-core/features/call/lib/recording-access';

export async function generateMetadata({
  params,
}: RoomPageProps): Promise<Metadata> {
  await connection();
  const { code, locale } = await params;
  const info = await getMeetingPublicInfo(code);
  return meetSeoToNextMetadata(
    buildMeetSeo({ kind: 'room', code, info }, locale)
  );
}

interface RoomPageProps {
  searchParams?: Promise<{ notes?: string }>;
  params: Promise<{ code: string; locale: string }>;
  /** Set by apps whose API serves meeting AI settings. */
  meetingAiSettings?: boolean;
}

/**
 * The single entry point for a call, addressed by room code.
 *
 * Deliberately outside the `[wsId]` segment so the call renders full-bleed with
 * no sidebar, and so a shared link never has to carry a workspace id: the code
 * encodes the meeting, and the workspace is resolved from it.
 */
export default async function RoomPage({
  params,
  meetingAiSettings = false,
}: RoomPageProps) {
  await connection();

  const { code, locale } = await params;
  const meetingId = decodeRoomCode(code);
  if (!meetingId) notFound();

  const t = await getTranslations('meet.call');
  const invite = `${locale === 'en' ? '' : `/${locale}`}/r/${code}`;
  const access = await getMeetCallAccess(meetingId, t('guest')).catch(
    async (error: unknown) => {
      if (error instanceof MeetCallAccessError) {
        // An access or scenario outage names nothing about the room.
        if (error.status === 503) return null;
        if (error.status === 401) {
          const guest = await getMeetGuestCallAccess(
            meetingId,
            readMeetGuestCookie(await cookies(), meetingId),
            await headers()
          );
          if (guest) return guest;
          const info = await getMeetingPublicInfo(code);
          const siteKey = meetGuestTurnstileSiteKey();
          const join = siteKey ? await resolveMeetGuestJoin(meetingId) : null;
          if (siteKey && join?.kind === 'available')
            return {
              guestJoin: {
                siteKey,
                eventMode: Boolean(join.eventExpiresAt),
                guestVerificationOverride: join.guestVerificationOverride
                  ? {
                      scope: join.guestVerificationOverride.scope,
                      expiresAt: join.guestVerificationOverride.expiresAt,
                    }
                  : null,
                title: info?.title,
                miraBoxTickedByDefault:
                  await readMiraBoxTickedByDefaultForMeeting(meetingId),
                miraAcceptanceRevision:
                  await readOpenMiraAcceptanceRevision(meetingId),
              },
              returnTo: invite,
            };
          if (info) return { publicInvite: info, returnTo: invite };
          return { accountRequired: invite };
        }
        if ([403, 404, 410].includes(error.status)) notFound();
      }
      throw error;
    }
  );
  if (access === null) return <RoomUnavailable returnTo={invite} />;
  if ('guestJoin' in access && access.guestJoin)
    return (
      <MeetGuestJoin
        meetingId={meetingId}
        eventMode={access.guestJoin.eventMode}
        guestVerificationOverride={access.guestJoin.guestVerificationOverride}
        meetingTitle={access.guestJoin.title}
        returnTo={access.returnTo}
        siteKey={access.guestJoin.siteKey}
        miraBoxTickedByDefault={access.guestJoin.miraBoxTickedByDefault}
        miraAcceptanceRevision={access.guestJoin.miraAcceptanceRevision}
        meetUxV2={isMeetUxV2Enabled()}
      />
    );
  if ('publicInvite' in access && access.publicInvite)
    return (
      <MeetingPublicInvite
        info={access.publicInvite}
        returnTo={access.returnTo}
      />
    );
  if ('accountRequired' in access)
    return <AccountRequiredInvite returnTo={access.accountRequired} />;
  const {
    user,
    meeting,
    isHost,
    canReadWorkspace,
    displayName,
    avatarUrl,
    workspaceSlug,
  } = access;
  const wsId = meeting.ws_id;
  const meetingName = meetingDisplayName(meeting.name, t('untitled_meeting'));
  const leaveHref =
    MEETING_APP !== 'parley' && canReadWorkspace
      ? meetingDetailsPath(workspaceSlug, meeting.id)
      : '/';
  const policy = await readMeetingRoomPolicy({
    meetingId,
    wsId,
    userId: user.id,
    eventRoom: access.eventRoom,
    isHost,
    scenarioSessionMode:
      'scenarioSessionMode' in access ? access.scenarioSessionMode : undefined,
  });
  const scenarioRoom = 'scenarioRoom' in access && access.scenarioRoom === true;
  const scenario = {
    scenarioRoom,
    scenarioSessionMode:
      'scenarioSessionMode' in access ? access.scenarioSessionMode : null,
    isHost,
    // Attendees of a dedicated scenario room never read the room's notes.
    canReadNotes: policy.canReadNotes && (isHost || !scenarioRoom),
  };
  if (policy.ended)
    return (
      <WorkspaceVisibilityProvider actorId={user.id}>
        <ScenarioRoomProvider {...scenario}>
          <MeetSettingsProvider
            account={{ id: user.id }}
            workspace={{ id: wsId, member: canReadWorkspace }}
            meeting={{ id: meetingId, host: isHost }}
          >
            <CallEnded
              accountId={user.id}
              canManage={isHost}
              canReadNotes={scenario.canReadNotes}
              canStartMeeting={MEETING_APP !== 'parley' && canReadWorkspace}
              canReadWorkspace={canReadWorkspace}
              canReadRecordings={canReadMeetingRecordings(
                policy,
                canReadWorkspace
              )}
              hostName={access.suggestedDisplayName}
              meetingId={meetingId}
              wsId={wsId}
              meetingName={meetingName}
              backHref={
                MEETING_APP !== 'parley' && canReadWorkspace
                  ? `/${workspaceSlug}/meetings`
                  : '/'
              }
            />
          </MeetSettingsProvider>
        </ScenarioRoomProvider>
      </WorkspaceVisibilityProvider>
    );
  const meetUxV2 = isMeetUxV2Enabled();
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  // With the redesigned flow the name is asked on the pre-join stage itself.
  const nameSetup =
    access.needsDisplayName && meetUxV2
      ? {
          initialName: access.suggestedDisplayName ?? '',
          siteKey: turnstileSiteKey,
        }
      : undefined;
  if (access.needsDisplayName && !nameSetup)
    return (
      <ParticipantNameForm
        initialName={access.suggestedDisplayName ?? ''}
        meetingName={meetingName}
        leaveHref={leaveHref}
        siteKey={turnstileSiteKey}
      />
    );

  const verificationPolicy =
    'guestVerificationOverride' in access && access.guestVerificationOverride
      ? {
          verificationRequired: false,
          activeOverride: access.guestVerificationOverride,
        }
      : await resolveMeetGuestVerificationPolicy({ wsId, meetingId });
  const guestVerificationOverride =
    !verificationPolicy.verificationRequired &&
    verificationPolicy.activeOverride
      ? {
          scope: verificationPolicy.activeOverride.scope,
          expiresAt: verificationPolicy.activeOverride.expiresAt,
        }
      : null;

  const sameRoomAudioEnabled = await isMeetSameRoomAudioAllowedForActor({
    userId: user.id,
    email:
      'email' in user && typeof user.email === 'string'
        ? user.email
        : undefined,
    guest: 'guest' in access && access.guest === true,
  });

  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      {guestVerificationOverride ? (
        <div className="border-b bg-background px-4 py-2">
          <GuestVerificationOverrideBanner
            override={guestVerificationOverride}
            className="mx-auto max-w-4xl"
          />
        </div>
      ) : null}
      <ScenarioRoomProvider {...scenario}>
        <CallShell
          formsEnabled={isMeetFormsEnabled()}
          meetingAiSettings={meetingAiSettings}
          sameRoomAudioEnabled={sameRoomAudioEnabled}
          formsTurnstileSiteKey={turnstileSiteKey}
          meetUxV2={meetUxV2}
          canRename={isHost}
          nameSetup={nameSetup}
          accountId={user.id}
          defaultDisplayName={displayName}
          defaultAvatarUrl={avatarUrl}
          leaveHref={leaveHref}
          canReadWorkspace={canReadWorkspace}
          meetingId={meeting.id}
          meetingName={meetingName}
          wsId={wsId}
        />
      </ScenarioRoomProvider>
    </WorkspaceVisibilityProvider>
  );
}
