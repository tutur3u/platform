'use client';
import { useQuery } from '@tanstack/react-query';
import { privateMiraUsers } from '@tuturuuu/meet-core/features/live-assistant/room-audio';
import { meetingAudioSources } from '@tuturuuu/meet-core/features/meeting-ai/audio-sources';
import { useMeetingAi } from '@tuturuuu/meet-core/features/meeting-ai/use-meeting-ai';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canTranscribeMeet } from '../../meeting-ai/eligibility';
import { leaveCall, meetingListHref, type SelfDrain } from './leave-call';
import { createRoomMiraAskQueue } from './use-room-mira-ask';
import { useMeetingAiSettings } from '../../meeting-ai/use-meeting-ai-settings';
import { useCallNotifications } from '../hooks/use-call-notifications';
import { useCallMediaActions } from '../hooks/call-media-actions';
import { useMeetRoom } from '../hooks/use-meet-room';
import { useRoomRecording } from '../hooks/use-room-recording';
import { useRoomUsage } from '../hooks/use-room-usage';
import { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import {
  countUnreadChatMessages,
  isHandRaised,
  selectCallLifecycle,
  selectOthers,
  selectSelf,
} from '../lib/call-state';
import { usePlaybackTrial } from '../same-room-audio/use-playback-trial';
import { useCallActivities } from './call-activities';
import { CallEnded } from './call-ended';
import { useRoomTools } from './call-room-tools';
import { CallControlDock } from './call-control-dock';
import { CallHeader } from './call-header';
import { ActivitiesRequestProvider } from '../stage-layout/activities-request';
import { useCallActivityPresentation } from '../stage-layout/use-call-activity-presentation';
import { PresenceStage } from '../stage-layout/presence-stage';
import { EventGuestRejoinNotice } from './event-guest-rejoin-notice';
import { ConnectedLobby } from './call-lobby';
import { CallResourceNotice } from './call-resource-notice';
import { CallSettingsLinkProvider } from './call-settings-link';
import { type CallLayout, CallStage } from './call-stage';
import type { CallPanel } from './control-bar';
import {
  AccountGatedNotesDrawer,
  AccountGatedPersonalDrawer,
  CallCollaborationPane,
} from './call-account-gates';
import { JoinOutcome } from './join-outcome';
import { LeaveDialog } from './leave-dialog';
import { CallWaitingBanner } from './call-waiting-banner';
import { PlaybackVolumeProvider } from './playback-volume';
import { CallPanelOwnerContext } from './resizable-call-panel';
import { CallHeaderControls } from './call-header-controls';
import type { CallShellContentProps } from './call-shell-props';
import { SidePanel } from './side-panel';
import { CallStageOverlays, StageScreenAudio } from './call-stage-overlays';
import { useStageJoinQr } from '../hooks/use-stage-join-qr';
import { runsRoomActivities } from '../tools/live-activities/activity-manager';
import { meetTools } from '../tools/registry';
import { meetToolRoom, useMeetTools } from '../tools/use-meet-tools';
import {
  DOCUMENT_ACTIVITY,
  BOARD_ACTIVITY,
  PROGRAMMING_ACTIVITY,
  toolActivityId,
} from '../stage-layout/activity-ids';
import { usePresence } from '../stage-layout/use-activity-presence';
import { useStageAvailability } from '../stage-layout/use-stage-availability';
import { RoomStage } from '../stage-layout/room-stage';
import { usePromptedStage } from '../stage-layout/use-prompted-stage';
import { useStageLayout } from '../stage-layout/use-stage-layout';
import { useStageNavigation } from '../stage-layout/use-stage-navigation';
import { useJoinActivity } from '../stage-layout/use-join-activity';
import {
  isOutsideWorkspace,
  whiteboardPolicy,
} from '../stage-layout/whiteboard-policy';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import { CallShareFrame } from './call-short-link-context';
import { FollowBanner } from './room-navigation-controls';
import { MiraEnableDialog } from '../../live-assistant/mira-enable-dialog';
import { MeetingAiSettingsAvailability } from '../../meeting-ai-settings/room-ai-settings';
function CallShellContent({
  accountId,
  defaultDisplayName,
  defaultAvatarUrl,
  canReadWorkspace = true,
  classroomToolsEnabled,
  requiresAccount = false,
  guestWhiteboard = false,
  sameRoomAudioEnabled = false,
  formsEnabled = false,
  formsTurnstileSiteKey,
  leaveHref,
  meetingId,
  meetingName,
  realtimeUrl,
  token,
  deviceId,
  wsId,
}: CallShellContentProps) {
  const t = useTranslations('meet.call');
  const aiT = useTranslations('meet.ai');
  const router = useRouter();
  const [joined, setJoined] = useState(false);
  const [left, setLeft] = useState(false);
  const leftRef = useRef(false);
  const drainSelf = useRef<SelfDrain | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaveDialog, setLeaveDialog] = useState(false);
  const [ending, setEnding] = useState(false);
  const collaborationT = useTranslations('meet.collaboration');
  const [drawer, setDrawer] = useState<
    CallPanel | 'notes' | 'personal' | 'feedback'
  >(null);
  const chatOpen = drawer === 'chat' || drawer === 'feedback';
  const askQueue = useMemo(createRoomMiraAskQueue, [meetingId, accountId]);
  const panel = chatOpen ? 'chat' : drawer === 'participants' ? drawer : null;
  const privateT = useTranslations('meet.call.private_tools');
  const [outputDeviceId, setOutputDeviceId] = useState('');
  const [mentionRequest, setMentionRequest] = useState(0);
  const onMentionHandled = useCallback(() => setMentionRequest(0), []);
  const askMira = () => {
    setMentionRequest((value) => value + 1);
    setDrawer('chat');
  };
  const [layout, setLayout] = useState<CallLayout>('auto');
  const [focus, setFocus] = useState<string | null>(null);
  const focusFeed = useCallback((key: string | null) => {
    setFocus(key);
    setLayout(key ? 'spotlight' : 'auto');
  }, []);
  const room = useMeetRoom({ meetingId, realtimeUrl, token, wsId, deviceId });
  const { watchSettingsFailures } = room;
  useEffect(
    () =>
      watchSettingsFailures(() =>
        toast.error(t('settings_failed'), { id: 'meet-settings-failed' })
      ),
    [watchSettingsFailures, t]
  );
  const { state } = room;
  const retryConnection = () => {
    room.leave();
    window.location.reload();
  };
  const inCall = joined && !left;
  const presenceOnly = state.settings.transport === 'presence';
  const sharedAudio = useSharedRoomAudio(room, inCall, {
    sameRoomGroupsEnabled: sameRoomAudioEnabled && !presenceOnly,
    callId: meetingId,
  });
  const playbackTrial = usePlaybackTrial(room, meetingId, inCall);
  const notifications = useCallNotifications(
    state,
    inCall,
    room.connectionStatus === 'open',
    setDrawer,
    panel,
    sharedAudio.shared
  );
  const canManage = state.role === 'host';
  const toolMode = state.settings.advancedTools;
  const roomTools = useRoomTools(
    toolMode,
    state.canManageParticipants ?? canManage
  );
  // Set once a host or co-host has brought this person to a shared surface.
  const [broughtIn, setBroughtIn] = useState(false);
  const canCollaborate = roomTools.canUse || broughtIn;
  const canReadNotes = canManage || state.settings.shareNotes;
  const audioStreams = useMemo(
    () => [
      ...(room.localStream ? [room.localStream] : []),
      ...(room.screenStream ? [room.screenStream] : []),
      ...Object.values(room.remoteStreams),
    ],
    [room.localStream, room.screenStream, room.remoteStreams]
  );
  const transcriptionSources = useMemo(
    () =>
      meetingAudioSources({
        localStream: room.localStream,
        screenStream: room.screenStream,
        remoteMedia: room.remoteMedia,
        participants: state.participants,
        selfUserId: state.selfUserId,
      }),
    [
      room.localStream,
      room.screenStream,
      room.remoteMedia,
      state.participants,
      state.selfUserId,
    ]
  );
  const ai = useMeetingAi(
    wsId,
    meetingId,
    transcriptionSources,
    canTranscribeMeet(left, Object.keys(state.participants).length),
    canReadNotes,
    accountId,
    {
      title: state.title ?? meetingName,
      ...useMeetingAiSettings(
        meetingId,
        joined && !left && room.connectionStatus === 'open'
      ),
    }
  );
  const recording = useRoomRecording(room, meetingId, audioStreams);
  const telemetry = useQuery({
    queryKey: ['meet-media-health', meetingId],
    queryFn: room.getMediaDiagnostics,
    enabled: joined && !left,
    refetchInterval: Object.keys(state.participants).length > 1 ? 5000 : 15000,
    retry: false,
    gcTime: 0,
  });
  const flushUsage = useRoomUsage(
    telemetry.data,
    joined &&
      !left &&
      state.admission === 'admitted' &&
      room.connectionStatus === 'open',
    room.reportUsage,
    room.reportMediaQuality
  );
  const [lastReadChatId, setLastReadChatId] = useState<string | null>(null);
  const newestChatId = state.chat.at(-1)?.id ?? null;
  const self = selectSelf(state);
  const selfHandRaised = state.selfUserId
    ? isHandRaised(state, state.selfUserId)
    : false;
  const others = useMemo(() => selectOthers(state), [state]);
  const participants = self ? [self, ...others] : others;
  const mediaActions = useCallMediaActions(meetingId, leftRef);
  const leaveNow = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    flushUsage();
    sharedAudio.flushTelemetry();
    setSaving(true);
    setLeaveDialog(false);
    void leaveCall(
      {
        drainRoom: ai.drainForLeave,
        drainSelf: drainSelf.current,
        disconnect: room.leave,
        onDisconnected: () => setLeft(true),
        finish: (incomplete) => ai.finish(undefined, incomplete),
        stopRecording: recording.stop,
      },
      aiT
    ).finally(() => setSaving(false));
  }, [room, ai, recording, aiT, flushUsage, sharedAudio]);
  if (panel === 'chat' && lastReadChatId !== newestChatId)
    setLastReadChatId(newestChatId);
  useEffect(() => {
    if (state.ended || state.admission === 'denied') leaveNow();
  }, [state.ended, state.admission, leaveNow]);
  const lifecycle = selectCallLifecycle(state, joined);
  const liveTools = MEETING_APP === 'meet' && lifecycle === 'live' && inCall;
  const toolAccess = {
    available: roomTools.canUse || runsRoomActivities(state),
    activitiesOnly: !roomTools.canUse,
  };
  // Meet UX v2: one Timer pane with the room timer, and one Whiteboard whose
  // board depends on guests and the guest switch (see `whiteboardPolicy`).
  const merged = useMeetCallUx();
  const whiteboard = whiteboardPolicy({
    merged,
    guestWhiteboard,
    requiresAccount: requiresAccount || !canReadWorkspace,
    guestsPresent: Object.values(state.participants).some(isOutsideWorkspace),
  });
  const availability = useStageAvailability({
    live: liveTools,
    collaboration: canCollaborate,
    board: canCollaborate || whiteboard.boardEntry,
    classroom: !!classroomToolsEnabled,
    tools: toolAccess,
  });
  const stage = useStageLayout({
    accountId,
    meetingId,
    isAvailable: availability.isAvailable,
  });
  const prompted = usePromptedStage({
    stage,
    accountId,
    meetingId,
    canBroadcast: canManage && others.length > 0,
  });
  const { presentation, activityRail, showActivities, revealActivity } =
    useCallActivityPresentation(room, stage, prompted.prompt.requestOpen);
  const joinQr = useStageJoinQr(state);
  const tools = useMeetTools({
    stage: prompted.activityStage,
    meetingId,
    accountId,
    requiresAccount,
    canManage,
    enabled: liveTools,
    ...toolAccess,
    canRunActivities: runsRoomActivities(state),
    canDraftWithMira: !requiresAccount && canReadWorkspace,
    ...meetToolRoom(state),
  });
  const activities = useCallActivities({
    requiresAccount,
    meetingId,
    accountId,
    enabled: liveTools,
    showTools: false,
    formsEnabled,
    formsTurnstileSiteKey,
    formsAccess: { canManage, canReadWorkspace },
    classroomToolsEnabled,
    stage: prompted.activityStage,
  });
  const access = {
    browse: roomTools.canUse,
    account: !requiresAccount,
    tools: liveTools,
    toolIds: meetTools.map((tool) => tool.id),
  };
  const nav = useStageNavigation({
    room,
    stage,
    drawer,
    onDrawer: (next) => setDrawer(next as typeof drawer),
    onBroughtIn: () => setBroughtIn(true),
    onSummoned: availability.summon,
    onNavigate: presentation?.navigate,
    access,
    guestBoard: whiteboard.guestBoard,
    openActivity: (input) => stage.openActivity({ ...input, force: true }),
  });
  prompted.bindSummon((view, placement) =>
    nav.summon('everyone', view, placement)
  );
  // Joining opens what the host is in, else the host's default activity.
  useJoinActivity({
    live: liveTools,
    state,
    access,
    board: whiteboard,
    isAvailable: availability.isAvailable,
    onBroughtIn: () => setBroughtIn(true),
    onSummoned: availability.summon,
    open: stage.open,
  });
  const { presenceByActivity, participantActivities, dockPresence } =
    usePresence({ room, live: lifecycle === 'live', participants, stage, nav });
  if (lifecycle === 'error')
    return (
      <JoinOutcome
        reason={state.admissionReason ?? 'denied'}
        guestRequest={requiresAccount}
        meetingName={meetingName}
        leaveHref={meetingListHref(leaveHref)}
      />
    );
  if (left || lifecycle === 'ended')
    return (
      <CallEnded
        accountId={accountId}
        lifecycle={lifecycle}
        canManage={canManage}
        canReadNotes={
          state.ended ? !!state.settings.shareNotesAfterMeeting : canReadNotes
        }
        canStartMeeting={canReadWorkspace && MEETING_APP !== 'parley'}
        shareNotesAfterMeeting={state.settings.shareNotesAfterMeeting}
        wsId={wsId}
        meetingId={meetingId}
        meetingName={state.title ?? meetingName}
        backHref={meetingListHref(leaveHref)}
        saving={saving}
      />
    );
  if (lifecycle === 'preparing' || lifecycle === 'joining')
    return (
      <ConnectedLobby
        canReadWorkspace={canReadWorkspace}
        guestRequest={requiresAccount}
        defaultAvatarUrl={defaultAvatarUrl}
        defaultDisplayName={defaultDisplayName}
        joined={joined}
        meetingName={meetingName}
        miraMeetingId={meetingId}
        onJoined={() => setJoined(true)}
        onLeave={() => {
          room.leave();
          router.push(meetingListHref(leaveHref));
        }}
        onOutputDeviceChange={setOutputDeviceId}
        onRetry={retryConnection}
        outputDeviceId={outputDeviceId}
        participants={others}
        prepareJoin={sharedAudio.prepareJoin}
        room={room}
        runMediaAction={mediaActions.runMediaAction}
        transcriptionNotice={
          !canReadNotes && !canReadWorkspace
            ? t('guest_transcription_notice')
            : ai.data?.sessions.some(
                  (session: { ended_at: string | null }) => !session.ended_at
                )
              ? aiT('join_notice')
              : undefined
        }
      />
    );
  const shareFrame = { wsId, meetingId, accountId, canReadWorkspace };
  const hasMira = Boolean(state.liveAssistant || state.miraVoice);
  return (
    <CallShareFrame
      {...shareFrame}
      miraVoice={state.miraVoice ?? null}
      miraVoiceEnd={state.miraVoiceEnd}
    >
      {state.eventRejoinRequired && <EventGuestRejoinNotice />}
      <CallHeader
        meetingId={meetingId}
        accountId={accountId}
        title={room.state.title ?? meetingName}
        canManage={state.classRole !== 'participant'}
        renameRestricted={!canReadWorkspace && state.classRole === 'cohost'}
        onRenamed={room.renameMeeting}
        presenceOnly={presenceOnly}
        solo={participants.length === 1 && !hasMira}
        recording={state.recording.state === 'recording'}
        connection={room.connectionStatus}
        onRetry={retryConnection}
        privateMiraUsers={privateMiraUsers(room.state.participants)}
        miraAcceptanceEventId={
          state.chat.findLast(
            ({ notice }) =>
              notice?.kind === 'mira.on' || notice?.kind === 'mira.off'
          )?.id
        }
        actions={
          <CallHeaderControls
            drainSelf={drainSelf}
            accountId={accountId}
            ai={ai}
            busyDevices={mediaActions.busyDevices}
            canManage={canManage}
            canReadWorkspace={canReadWorkspace}
            guest={requiresAccount}
            meetingId={meetingId}
            meetingName={meetingName}
            notifications={notifications}
            onLeave={leaveNow}
            onOutput={setOutputDeviceId}
            outputDeviceId={outputDeviceId}
            participants={participants}
            playbackTrial={playbackTrial.eligible ? playbackTrial : undefined}
            presenceOnly={presenceOnly}
            room={room}
            roomTools={roomTools}
            runMediaAction={mediaActions.runMediaAction}
            sharedAudio={sharedAudio}
            state={state}
            telemetry={telemetry.data}
            wsId={wsId}
          />
        }
      />
      {canManage && (
        <CallWaitingBanner
          waiting={state.waiting.length}
          participants={participants.length}
          onOpen={() => setDrawer('participants')}
        />
      )}
      <CallResourceNotice error={state.error} />
      <FollowBanner nav={nav} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <main className="relative min-h-0 min-w-0 flex-1 p-2 sm:p-3">
          <StageScreenAudio stream={room.screenStream} />
          <RoomStage
            controller={stage}
            peopleCount={participants.length}
            presentation={presentation}
            presenceByActivity={presenceByActivity}
            onCloseForEveryone={
              nav.canManage ? nav.closeActivityForEveryone : undefined
            }
            instanceContext={{
              meetingId,
              accountId,
              canManage,
              enabled: liveTools && !requiresAccount && canReadWorkspace,
            }}
            roomTimer={merged ? { meetingId, state } : null}
            tools={meetTools}
            renderTool={tools.renderPanel}
            renderClassroom={activities.renderPanel}
            renderCollaboration={(id) => (
              <CallCollaborationPane
                activityId={id}
                requiresAccount={requiresAccount}
                meetingId={meetingId}
                meetingName={state.title ?? meetingName}
                wsId={wsId}
                accountId={accountId}
                canManage={canManage}
                room={room}
                programmingSelection={state.settings.programming ?? null}
                guestBoard={whiteboard.guestBoard}
                onRequestDocumentAccess={() =>
                  room.sendChat(collaborationT('document_access_message'))
                }
              />
            )}
            stage={
              !presenceOnly ? (
                <CallStage
                  selfInGrid
                  onChat={askMira}
                  audioSuppressed={sharedAudio.shared}
                  trialMutedMics={playbackTrial.muted}
                  sameRoomMutedMics={sharedAudio.suppressedMicPublisherIds}
                  outputDeviceId={outputDeviceId}
                  room={room}
                  layout={layout}
                  activityRail={activityRail}
                  compact={showActivities}
                  participantActivities={participantActivities}
                  focus={focus}
                  onFocus={focusFeed}
                />
              ) : showActivities ? null : (
                <PresenceStage
                  stage={stage}
                  canBrowse={roomTools.canUse}
                  participants={participants}
                  selfUserId={state.selfUserId}
                  raisedHandUserIds={state.stage.raisedHandUserIds}
                  tools={tools.menuProps}
                  navigationAllowed={nav.allowed}
                  openFromDock={!!presentation}
                  presenceByActivity={presenceByActivity}
                  defaultActivity={state.settings.defaultActivity}
                  isAvailable={availability.isAvailable}
                  onOpenActivity={revealActivity}
                />
              )
            }
          />
          <CallStageOverlays {...{ meetingId, room, setDrawer }} qr={joinQr} />
        </main>
        {activities.dialog}
        <AccountGatedPersonalDrawer
          open={roomTools.canUse && drawer === 'personal'}
          requiresAccount={requiresAccount}
          accountId={accountId}
          label={privateT('title')}
          onClose={() => setDrawer(null)}
        />
        {inCall && !requiresAccount ? (
          <MiraEnableDialog
            key={meetingId}
            wsId={wsId}
            meetingId={meetingId}
            data={ai.data}
            canManage={canManage}
          />
        ) : null}
        <AccountGatedNotesDrawer
          open={drawer === 'notes'}
          onClose={() => setDrawer(null)}
          requiresAccount={requiresAccount}
          label={aiT('title')}
          canReadNotes={canReadNotes}
          canManage={canManage}
          shareNotesAfterMeeting={state.settings.shareNotesAfterMeeting}
          wsId={wsId}
          meetingId={meetingId}
          ai={ai}
        />
        {panel && (
          <SidePanel
            pendingMiraAsks={askQueue}
            wsId={wsId}
            accountId={accountId}
            roomFeedback={drawer === 'feedback'}
            mentionRequest={mentionRequest}
            onMentionHandled={onMentionHandled}
            meetingId={meetingId}
            miraActive={hasMira}
            qaLive={stage.isOpen(toolActivityId('live-qa'))}
            canManage={canManage}
            chat={state.chat}
            onClose={() => setDrawer(null)}
            onDecideAdmission={room.decideAdmission}
            onMute={(userId) => room.muteParticipant(userId, ['audio'])}
            onRemove={room.removeParticipant}
            onSendChat={room.sendChat}
            panel={panel}
            participants={participants}
            stage={state.stage}
            navigation={nav}
            selfUserId={state.selfUserId}
            waiting={state.waiting}
            approved={state.approved}
            onForget={room.forgetParticipant}
          />
        )}
      </div>
      <CallControlDock
        meetingId={meetingId}
        room={room}
        dockPresence={dockPresence}
        canManage={canManage}
        panel={panel}
        personal={{
          active: drawer === 'personal',
          toggle: () => setDrawer(drawer === 'personal' ? null : 'personal'),
        }}
        onDrawer={setDrawer}
        sharedAudio={sharedAudio}
        busyDevices={mediaActions.busyDevices}
        runMediaAction={(action, device) =>
          void mediaActions.runMediaAction(action, device)
        }
        recording={recording}
        handRaised={selfHandRaised}
        participantCount={participants.length + (hasMira ? 1 : 0)}
        unreadChat={
          panel === 'chat'
            ? 0
            : countUnreadChatMessages(state.chat, lastReadChatId)
        }
        onLeave={() => (canManage ? setLeaveDialog(true) : leaveNow())}
        roomTools={roomTools}
        tools={tools}
        activities={activities}
        programming={prompted.toggleProp(PROGRAMMING_ACTIVITY)}
        document={prompted.toggleProp(DOCUMENT_ACTIVITY)}
        board={
          whiteboard.offerBoard
            ? prompted.toggleProp(BOARD_ACTIVITY)
            : undefined
        }
        boardEntry={whiteboard.boardEntry}
        penBoardFirst={whiteboard.penBoardFirst}
        layout={layout}
        setLayout={(next) => {
          setLayout(next);
          setFocus(null);
        }}
        nav={nav}
        revealActivity={revealActivity}
        revealActivityForRoom={(id, label) =>
          prompted.revealForRoom(id, label, presentation?.restore)
        }
        placementPreference={prompted.placementPreference}
        openTranscript={canReadNotes ? () => setDrawer('notes') : undefined}
      />
      {prompted.dialog}
      <LeaveDialog
        open={leaveDialog}
        onOpenChange={setLeaveDialog}
        busy={ending}
        onLeave={leaveNow}
        onEnd={() => {
          setEnding(true);
          void room.endMeeting().catch(() => {
            setEnding(false);
            toast.error(t('end_failed'));
          });
        }}
      />
    </CallShareFrame>
  );
}
export { CallShell } from './device-session-gate';
export function ConnectedCallShell(
  props: ComponentProps<typeof CallShellContent>
) {
  return (
    <PlaybackVolumeProvider>
      <CallPanelOwnerContext.Provider value={props.accountId}>
        <CallSettingsLinkProvider siteKey={props.formsTurnstileSiteKey}>
          <ActivitiesRequestProvider>
            <MeetingAiSettingsAvailability enabled={!!props.meetingAiSettings}>
              <CallShellContent {...props} />
            </MeetingAiSettingsAvailability>
          </ActivitiesRequestProvider>
        </CallSettingsLinkProvider>
      </CallPanelOwnerContext.Provider>
    </PlaybackVolumeProvider>
  );
}
