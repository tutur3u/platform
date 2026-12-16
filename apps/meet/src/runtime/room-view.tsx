import { CallEnded } from '@tuturuuu/meet-core/features/call/components/call-ended';
import { CallShell } from '@tuturuuu/meet-core/features/call/components/device-session-gate';
import { MeetGuestJoin } from '@tuturuuu/meet-core/features/call/components/guest-join';
import { GuestVerificationProvider } from '@tuturuuu/meet-core/features/call/components/guest-verification-context';
import { GuestVerificationOverrideBanner } from '@tuturuuu/meet-core/features/call/components/guest-verification-override-banner';
import { ParticipantNameForm } from '@tuturuuu/meet-core/features/call/components/participant-name-form';
import { RoomUnavailable } from '@tuturuuu/meet-core/features/call/components/room-unavailable';
import { ScenarioRoomProvider } from '@tuturuuu/meet-core/features/call/scenario-room/scenario-room-context';
import { meetingDisplayName } from '@tuturuuu/meet-core/features/call/lib/meeting-display-name';
import { MeetSettingsProvider } from '@tuturuuu/meet-core/features/meet-settings/open-settings';
import { MeetingAiSettingsAvailability } from '@tuturuuu/meet-core/features/meeting-ai-settings/room-ai-settings';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useTranslations } from 'next-intl';
import { MeetingNotesSection } from '@/features/meeting-notes/meeting-notes-section';
import type { MeetPageModel } from './page-model.server';
import {
  AccountRequiredInvite,
  MeetingPublicInvite,
} from './public-invite-view';
import { meetingDetailsPath } from '@tuturuuu/meet-core/features/call/lib/meeting-details-path';
import { canReadMeetingRecordings } from '@tuturuuu/meet-core/features/call/lib/recording-access';

export function RoomView({
  model,
}: {
  model: Extract<
    MeetPageModel,
    { kind: 'room' | 'public-invite' | 'guest-join' | 'account-required' }
  >;
}) {
  const t = useTranslations('meet.call');
  if (model.kind === 'guest-join')
    return (
      <MeetGuestJoin
        eventMode={model.eventMode}
        guestVerificationOverride={model.guestVerificationOverride}
        meetingId={model.meetingId}
        meetingTitle={model.meetingTitle}
        returnTo={model.returnTo}
        siteKey={model.siteKey}
        miraBoxTickedByDefault={model.miraBoxTickedByDefault}
        miraAcceptanceRevision={model.miraAcceptanceRevision}
        meetUxV2={model.meetUxV2}
        // The server render reads the response nonce like the root head
        // scripts do; the browser never needs it again.
        scriptNonce={model.scriptNonce ?? globalThis.__meetCspNonce?.()}
      />
    );
  if (model.kind === 'public-invite')
    return (
      <MeetingPublicInvite
        info={model.publicInvite}
        returnTo={model.returnTo}
      />
    );
  if (model.kind === 'account-required')
    return 'roomUnavailable' in model && model.roomUnavailable ? (
      <RoomUnavailable returnTo={model.returnTo} />
    ) : (
      <AccountRequiredInvite returnTo={model.returnTo} />
    );
  const { access, policy } = model;
  const scenario = {
    scenarioRoom: model.scenarioRoom,
    scenarioSessionMode: model.scenarioSessionMode,
    isHost: access.isHost,
    canReadNotes: policy.canReadNotes,
  };
  const { meeting, user, isHost, canReadWorkspace, workspaceSlug } = access;
  const requiresAccount = 'guest' in access && access.guest === true;
  const meetingName = meetingDisplayName(meeting.name, t('untitled_meeting'));
  const settings = {
    account: requiresAccount ? null : { id: user.id },
    workspace: { id: meeting.ws_id, member: canReadWorkspace },
    meeting: { id: meeting.id, host: isHost, eventRoom: model.isEventRoom },
  };
  const leaveHref = canReadWorkspace
    ? meetingDetailsPath(workspaceSlug, meeting.id)
    : '/';
  if (policy.ended)
    return (
      <WorkspaceVisibilityProvider actorId={user.id}>
        <ScenarioRoomProvider {...scenario}>
          <MeetSettingsProvider
            {...settings}
            siteKey={model.formsTurnstileSiteKey}
          >
            <MeetingAiSettingsAvailability enabled>
              <CallEnded
                accountId={user.id}
                canManage={isHost}
                canReadNotes={policy.canReadNotes}
                canStartMeeting={canReadWorkspace}
                canReadWorkspace={canReadWorkspace}
                canReadRecordings={canReadMeetingRecordings(
                  policy,
                  canReadWorkspace
                )}
                hostName={access.suggestedDisplayName}
                meetingId={meeting.id}
                wsId={meeting.ws_id}
                meetingName={meetingName}
                backHref={canReadWorkspace ? `/${workspaceSlug}/meetings` : '/'}
                notes={
                  <MeetingNotesSection
                    accountId={user.id}
                    wsId={meeting.ws_id}
                    meetingId={meeting.id}
                    title={meetingName}
                    isHost={isHost}
                    policy={policy}
                    sharingControl={false}
                  />
                }
              />
            </MeetingAiSettingsAvailability>
          </MeetSettingsProvider>
        </ScenarioRoomProvider>
      </WorkspaceVisibilityProvider>
    );
  // With the redesigned flow the name is asked on the pre-join stage itself.
  const nameSetup =
    access.needsDisplayName && model.meetUxV2
      ? {
          initialName: access.suggestedDisplayName ?? '',
          siteKey: model.formsTurnstileSiteKey,
        }
      : undefined;
  if (access.needsDisplayName && !nameSetup)
    return (
      <ParticipantNameForm
        initialName={access.suggestedDisplayName ?? ''}
        meetingName={meetingName}
        leaveHref={leaveHref}
        siteKey={model.formsTurnstileSiteKey}
      />
    );
  const guestVerification =
    requiresAccount &&
    model.formsTurnstileSiteKey &&
    !('eventProof' in access && access.eventProof)
      ? {
          meetingId: meeting.id,
          siteKey: model.formsTurnstileSiteKey,
          verified:
            'turnstileVerified' in access && access.turnstileVerified === true,
        }
      : null;
  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <GuestVerificationProvider value={guestVerification}>
        {model.guestVerificationOverride ? (
          <div className="border-b bg-background px-4 py-2">
            <GuestVerificationOverrideBanner
              override={model.guestVerificationOverride}
              className="mx-auto max-w-4xl"
            />
          </div>
        ) : null}
        <ScenarioRoomProvider {...scenario}>
          <CallShell
            accountId={user.id}
            defaultDisplayName={access.displayName}
            defaultAvatarUrl={access.avatarUrl}
            leaveHref={leaveHref}
            canReadWorkspace={canReadWorkspace}
            requiresAccount={requiresAccount}
            canRename={isHost}
            eventRoom={model.isEventRoom}
            formsEnabled={model.formsEnabled}
            meetingAiSettings
            meetUxV2={model.meetUxV2}
            guestWhiteboard={model.guestWhiteboard}
            sameRoomAudioEnabled={model.sameRoomAudioEnabled}
            nameSetup={nameSetup}
            formsTurnstileSiteKey={model.formsTurnstileSiteKey}
            classroomToolsEnabled={model.classroomToolsEnabled}
            meetingId={meeting.id}
            meetingName={meetingName}
            wsId={meeting.ws_id}
          />
        </ScenarioRoomProvider>
      </GuestVerificationProvider>
    </WorkspaceVisibilityProvider>
  );
}
