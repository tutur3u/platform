'use client';
import { QrCode } from '@tuturuuu/icons';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { MEET_REACTION_EMOJI_SUPPORTED } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { microphonePress } from '../hooks/call-media-actions';
import type { useRoomRecording } from '../hooks/use-room-recording';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import { offersJoinQrPin } from '../hooks/use-stage-join-qr';
import type { MeetRoomController } from '../lib/room-controller';
import { useOpenMeetSettings } from '../../meet-settings/open-settings';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import type { ActivityPresencePerson } from '../stage-layout/activity-presence';
import { soloBoardAction } from '../stage-layout/whiteboard-policy';
import { type MeetToolDefinition, meetTools } from '../tools/registry';
import { ActivitiesMenu } from './activities-menu';
import type { ActivityPlacementControl } from './activities-pages';
import type { ActivityEntry } from './call-activities';
import { useCallActivityPages } from './call-activity-pages';
import { CallTimers } from './call-clock';
import {
  CallExtras,
  CallExtrasDialogs,
  useCallExtrasDialog,
} from './call-extras';
import { CallReactionsMenu, ReactionPicker } from './call-reactions';
import type { useRoomTools } from './call-room-tools';
import type { CallLayout } from './call-stage';
import { type CallPanel, ControlBar, ControlButton } from './control-bar';
import { sharedAudioIndicator } from './shared-audio-indicator';
import type { FollowSummonNavigation } from './follow-summon-panel';
import { JoinQrDialog } from './join-qr-dialog';
import { PeopleRailHeaderSlot } from './people-rail-controls';
import { useRoomNavigationControls } from './room-navigation-controls';

type Device = 'microphone' | 'camera' | 'screen';
type Toggle = { active: boolean; toggle: () => void };

/**
 * The call's one bar with everything it opens: the status cluster, reactions, Activities (with
 * the room timer and Room activities pages), the More menu with Transcript,
 * Follow & Summon, layout and Settings, and the dialogs those rows launch.
 */
export function CallControlDock({
  meetingId,
  room,
  canManage,
  panel,
  personal,
  onDrawer,
  sharedAudio,
  busyDevices,
  runMediaAction,
  recording,
  handRaised,
  participantCount,
  unreadChat,
  onLeave,
  roomTools,
  tools,
  activities,
  programming,
  document,
  board,
  boardEntry = false,
  penBoardFirst,
  layout,
  setLayout,
  nav,
  revealActivity,
  revealActivityForRoom,
  placementPreference,
  openTranscript,
  dockPresence,
  status,
  roomControls,
  deviceControls,
  roomMenu,
}: {
  /** Controls beside the camera, such as Audio below `xl`. */
  deviceControls?: ReactNode;
  /** The bar's leading status cluster (`CallHeader`). */
  status?: ReactNode;
  /** Room controls for the bar, such as the Mira control. */
  roomControls?: ReactNode;
  /** The room controls More holds below `xl`. */
  roomMenu?: ReactNode;
  meetingId: string;
  room: MeetRoomController;
  canManage: boolean;
  panel: CallPanel;
  personal: Toggle;
  onDrawer: (drawer: CallPanel | 'feedback') => void;
  sharedAudio: ReturnType<typeof useSharedRoomAudio>;
  busyDevices: Partial<Record<Device, boolean>>;
  runMediaAction: (
    action: () => Promise<void>,
    device: Device,
    turnsOff?: boolean
  ) => void;
  recording: ReturnType<typeof useRoomRecording>;
  handRaised: boolean;
  participantCount: number;
  unreadChat: number;
  onLeave: () => void;
  roomTools: ReturnType<typeof useRoomTools>;
  tools: {
    shown: readonly MeetToolDefinition[];
    openIds: readonly string[];
    toggle: (id: string) => void;
  };
  activities: {
    liveControl: ReactNode;
    controls: ReactNode;
    entries: readonly ActivityEntry[];
  };
  programming: Toggle;
  document: Toggle;
  /** Absent where the person cannot use the board, such as a v2 guest. */
  board?: Toggle;
  /** Lists the board without room tools (`whiteboardPolicy` `boardEntry`). */
  boardEntry?: boolean;
  /** The Whiteboard entry opens the pen board first (`whiteboardPolicy`). */
  penBoardFirst?: boolean;
  layout: CallLayout;
  setLayout: (layout: CallLayout) => void;
  nav: FollowSummonNavigation;
  revealActivity?: (activityId: string) => void;
  revealActivityForRoom?: (activityId: string, label: string) => void;
  placementPreference?: ActivityPlacementControl;
  /** Opens the transcript and notes panel, for people allowed to read them. */
  openTranscript?: () => void;
  /** Compact presence indicator for participants currently in activities. */
  dockPresence?: readonly ActivityPresencePerson[];
}) {
  const t = useTranslations('meet.call');
  const groupT = useTranslations('meet.call.same_room_audio');
  // What Audio's button says, for More when a phone row has no room for it.
  const audioState = sharedAudioIndicator(sharedAudio, t, groupT);
  const { state } = room;
  const presenceOnly = state.settings.transport === 'presence';
  // The redesigned room (MEET_UX_V2) moves people left and adds Join QR to More.
  const callUx = useMeetCallUx();
  const [joinQrOpen, setJoinQrOpen] = useState(false);
  const [extrasDialog, setExtrasDialog] = useCallExtrasDialog();
  const navControls = useRoomNavigationControls(nav);
  // Custom emoji go only to rooms that say they accept them, from runtimes
  // that can check one.
  const reactEmoji =
    MEET_REACTION_EMOJI_SUPPORTED &&
    room.state.settingsFeatures?.includes('reactionEmoji')
      ? room.reactEmoji
      : undefined;
  const openSettings = useOpenMeetSettings();
  const pages = useCallActivityPages({
    meetingId,
    room,
    roomTools,
    liveShortcuts: activities.controls,
    personal,
  });
  const activitiesMenu = (
    <ActivitiesMenu
      tools={roomTools.showPreview ? meetTools : tools.shown}
      openToolIds={tools.openIds}
      onTool={tools.toggle}
      extra={activities.entries}
      pages={pages}
      navigationAllowed={nav.allowed}
      penBoardFirst={penBoardFirst}
      dockPresence={dockPresence}
      placementPreference={placementPreference}
      navigation={
        revealActivity
          ? {
              ...nav,
              openPanel: navControls.open,
              reveal: revealActivity,
              revealForRoom: revealActivityForRoom,
            }
          : undefined
      }
      collaboration={
        roomTools.canUse ? { programming, document, board } : undefined
      }
      board={soloBoardAction({ boardEntry }, roomTools.canUse, board)}
      boardHeld={!board}
      toolsHeld={
        MEETING_APP === 'meet' && !roomTools.canUse && !roomTools.showPreview
      }
      preview={
        roomTools.showPreview
          ? { onFeedback: () => onDrawer('feedback') }
          : undefined
      }
    />
  );
  return (
    <>
      <ControlBar
        presenceOnly={presenceOnly}
        onPresenceChange={
          canManage
            ? (enabled) =>
                room.updateSettings({
                  transport: enabled ? 'presence' : 'media',
                })
            : undefined
        }
        activePanel={panel}
        activities={activitiesMenu}
        reactions={
          <CallReactionsMenu react={room.react} reactEmoji={reactEmoji} />
        }
        navigation={navControls.menu}
        onOpenSettings={openSettings ? () => openSettings() : undefined}
        leading={
          <CallTimers align="start" meetingId={meetingId} state={state} />
        }
        status={status}
        roomControls={roomControls}
        deviceControls={deviceControls}
        audioAttention={audioState.attention ? audioState.label : undefined}
        roomMenu={roomMenu}
        peopleRail={<PeopleRailHeaderSlot />}
        liveActivity={activities.liveControl}
        // Without tool access, More is the only place that lists every live
        // poll and Quiz Arena shortcut; the bar shows just one of them. The
        // live control exists only while a poll or round is live.
        liveMenu={
          !roomTools.canUse && activities.liveControl
            ? activities.controls
            : undefined
        }
        cameraOn={room.media.videoEnabled}
        micOn={!sharedAudio.microphonePaused && room.media.audioEnabled}
        screenOn={room.media.screenEnabled}
        handRaised={handRaised}
        busyDevices={busyDevices}
        participantCount={participantCount}
        recordingBusy={recording.isBusy}
        recordingOn={state.recording.state === 'recording'}
        unreadChat={unreadChat}
        waitingCount={state.waiting.length}
        viewer={state.role === 'viewer'}
        onLeave={onLeave}
        onToggleMic={() =>
          sharedAudio.microphonePaused
            ? runMediaAction(sharedAudio.useOwnMicrophone, 'microphone')
            : runMediaAction(...microphonePress(room))
        }
        onToggleCamera={() =>
          runMediaAction(room.toggleCamera, 'camera', room.media.videoEnabled)
        }
        onToggleScreen={() =>
          runMediaAction(
            room.toggleScreenShare,
            'screen',
            room.media.screenEnabled
          )
        }
        onToggleHand={() => room.raiseHand(!handRaised)}
        onTogglePanel={onDrawer}
        onToggleRecording={
          canManage || state.settings.allowParticipantRecording
            ? () =>
                void recording
                  .toggle()
                  .catch(() => toast.error(t('record_start_failed')))
            : undefined
        }
        onOpenTranscript={openTranscript}
        share={
          callUx ? (
            <ControlButton
              icon={QrCode}
              label={t('join_qr.title')}
              opens="dialog"
              onClick={() => setJoinQrOpen(true)}
            />
          ) : undefined
        }
        reactionsMenu={
          <ReactionPicker react={room.react} reactEmoji={reactEmoji} />
        }
        appearance={
          <CallExtras
            layout={layout}
            look={room.cameraLook}
            onOpen={setExtrasDialog}
          />
        }
      />
      <CallExtrasDialogs
        dialog={extrasDialog}
        onDialog={setExtrasDialog}
        layout={layout}
        setLayout={setLayout}
        look={room.cameraLook}
        setLook={room.setCameraLook}
        stream={room.localStream}
      />
      {callUx && (
        <JoinQrDialog
          open={joinQrOpen}
          onOpenChange={setJoinQrOpen}
          meetingId={meetingId}
          settings={state.settings}
          onSettings={offersJoinQrPin(state) ? room.updateSettings : undefined}
        />
      )}
      {navControls.dialogs}
    </>
  );
}
