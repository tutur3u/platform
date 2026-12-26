'use client';

import {
  Hand,
  LayoutGrid,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Users,
  Video,
  VideoOff,
  Volume2,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useRef,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { usePanelFocusReturn } from '../hooks/use-panel-focus-return';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { readRoomControls, subscribeRoomControls } from '../lib/room-actions';
import { useActivitiesRequest } from '../stage-layout/activities-request';
import { CallBarDivider, CallBarItem } from './call-bar-item';
import { CallMoreMenu } from './call-more-menu';
import {
  CallPhoneHeaderContent,
  InPhoneHeaderScope,
  MovableMount,
  useMovableNode,
  usePhoneCallHeader,
  useTightPhoneBar,
} from './call-phone-header';
import { ControlButton, CountBadge, controlPillClass } from './control-button';
import { usePhoneBarRoom } from './use-phone-bar-room';

export {
  ControlButton,
  ControlMenuLabel,
  ControlMenuScope,
  ControlSwitchRow,
  controlButtonClass,
  controlPillClass,
  controlRowClass,
} from './control-button';

export type CallPanel = 'chat' | 'participants' | null;

/** The people count; it opens the participants panel. */
function PeopleControl({
  active,
  count,
  waiting,
  onClick,
  buttonRef,
}: {
  active: boolean;
  count: number;
  waiting: number;
  onClick: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations('meet.call');
  const label = t('participants', { count });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={buttonRef}
          aria-label={label}
          aria-pressed={active}
          className={cn(
            controlPillClass,
            'px-3.5 tabular-nums',
            active && 'border-transparent bg-foreground/15'
          )}
          onClick={onClick}
          type="button"
          variant="ghost"
        >
          <Users className="size-5" />
          {count}
          {waiting ? <CountBadge count={waiting} /> : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const noRoomControls = () => undefined;

export function ControlBar({
  activePanel,
  tools,
  toolsMenu,
  activities,
  reactions,
  navigation,
  leading,
  mediaLocks,
  share,
  appearance,
  reactionsMenu,
  onOpenTranscript,
  liveActivity,
  liveMenu,
  busyDevices,
  cameraOn,
  handRaised,
  micOn,
  onLeave,
  onToggleCamera,
  onToggleHand,
  onTogglePanel,
  onToggleMic,
  onToggleRecording,
  onToggleScreen,
  participantCount,
  recordingBusy,
  recordingOn,
  screenOn,
  unreadChat,
  waitingCount,
  viewer = false,
  presenceOnly = false,
  onPresenceChange,
  onOpenSettings,
  status,
  roomControls,
  deviceControls,
  audioAttention,
  roomMenu,
  peopleRail,
}: {
  /** Controls beside the camera, such as Audio below `xl`. */
  deviceControls?: ReactNode;
  /** What Audio's button says while it wants attention, such as a paused mic. */
  audioAttention?: string;
  /** The leading status cluster; without it the bar shows `leading`. */
  status?: ReactNode;
  /** Room controls for the bar: the Mira control, and more from `xl` up. */
  roomControls?: ReactNode;
  /** The room controls More holds below `xl`. */
  roomMenu?: ReactNode;
  /** The slot the collapsed people rail's restore pill moves into. */
  peopleRail?: ReactNode;
  activePanel: CallPanel;
  /** Legacy tools hub trigger, used when no `activities` control is given. */
  tools?: ReactNode;
  /** Tool rows for the phone overflow menu when no `activities` control is given. */
  toolsMenu?: ReactNode;
  /** The labeled Activities entry; it replaces the tools hub. */
  activities?: ReactNode;
  /** Root-bar reactions; phones in media rooms reach them through More. */
  reactions?: ReactNode;
  /** The Follow & Summon entry for the More menu. */
  navigation?: ReactNode;
  /** More rows that bring people in, such as the stage join QR. */
  share?: ReactNode;
  /** More rows for the stage layout and camera effects. */
  appearance?: ReactNode;
  /** The reaction picker for phones, where the bar has no room for it. */
  reactionsMenu?: ReactNode;
  /** Opens the transcript and notes panel from More. */
  onOpenTranscript?: () => void;
  /** Opens the meeting settings from the More menu. */
  onOpenSettings?: () => void;
  /** Items at the bar's leading edge from `lg` up when no `status` is given. */
  leading?: ReactNode;
  mediaLocks?: { audio: boolean; video: boolean; screen: boolean };
  liveActivity?: ReactNode;
  /** Every live shortcut for the More menu; see `CallMoreMenu`. */
  liveMenu?: ReactNode;
  busyDevices?: { microphone?: boolean; camera?: boolean; screen?: boolean };
  cameraOn: boolean;
  handRaised: boolean;
  micOn: boolean;
  onLeave: () => void;
  onToggleCamera: () => void;
  onToggleHand: () => void;
  onTogglePanel: (panel: CallPanel) => void;
  onToggleMic: () => void;
  /** Absent for participants who cannot control recording. */
  onToggleRecording?: () => void;
  onToggleScreen: () => void;
  participantCount: number;
  recordingBusy?: boolean;
  recordingOn?: boolean;
  screenOn: boolean;
  unreadChat: number;
  waitingCount: number;
  viewer?: boolean;
  presenceOnly?: boolean;
  onPresenceChange?: (enabled: boolean) => void;
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const controls = useSyncExternalStore(
    subscribeRoomControls,
    readRoomControls,
    noRoomControls
  );
  const locked = mediaLocks ?? controls?.locked;
  const exempt = controls?.exempt;
  const exemptNote = (kind: 'audio' | 'video' | 'screen') =>
    exempt?.[kind] && !locked?.[kind] ? labels('media_lock_exempt') : undefined;
  const hub = activities ?? tools;
  // The status cluster and the room controls hold consent prompts, settings
  // and live sessions. They render once, into nodes that move between the
  // bar and the phone header, so a rotation or resize keeps their state.
  const statusNode = useMovableNode();
  const roomNode = useMovableNode();
  const hubNode = useMovableNode();
  const peopleOpen = activePanel === 'participants';
  const peopleButton = useRef<HTMLButtonElement>(null);
  usePanelFocusReturn(peopleOpen, true, peopleButton, peopleButton);
  const people = (
    <PeopleControl
      buttonRef={peopleButton}
      active={peopleOpen}
      count={participantCount}
      waiting={waitingCount}
      onClick={() => onTogglePanel(peopleOpen ? null : 'participants')}
    />
  );
  const shareScreen = (
    <ControlButton
      active={screenOn}
      busy={busyDevices?.screen && !screenOn}
      icon={MonitorUp}
      locked={locked?.screen}
      note={exemptNote('screen')}
      label={
        locked?.screen
          ? viewer
            ? t('viewer_screen_unavailable')
            : controls?.settings?.camerasLocked &&
                !controls.settings.screensLocked
              ? labels('screen_locked_by_camera_hint')
              : labels('screen_locked_hint')
          : screenOn
            ? t('stop_sharing')
            : t('share_screen')
      }
      onClick={onToggleScreen}
    />
  );
  const chat = (
    <ControlButton
      active={activePanel === 'chat'}
      badge={unreadChat}
      icon={MessageSquare}
      label={t('chat')}
      onClick={() => onTogglePanel(activePanel === 'chat' ? null : 'chat')}
    />
  );
  const activitiesRequest = useActivitiesRequest();
  const phoneHeader = usePhoneCallHeader();
  const tightPhoneRow = useTightPhoneBar();
  // When large text, zoom or the side safe areas leave the phone row no room
  // for all five, Camera moves into More, then Audio.
  const phoneRow = useRef<HTMLDivElement>(null);
  const phoneLeave = useRef<HTMLDivElement>(null);
  const phoneRoom = usePhoneBarRoom(
    phoneRow,
    phoneLeave,
    presenceOnly ? 3 : 5,
    !!phoneHeader
  );
  const cameraInMore = !presenceOnly && phoneRoom < 5;
  const thirdInMore = !presenceOnly && phoneRoom < 4;
  const phoneAudio = useRef<HTMLDivElement>(null);
  // People and Activities have no room on the narrowest phones; More lists
  // them there. The Activities dialog belongs to the bar's menu, so the tile
  // asks it to open.
  const peopleMenu = (
    <ControlButton
      active={peopleOpen}
      badge={waitingCount}
      icon={Users}
      label={t('participants', { count: participantCount })}
      opens="panel"
      onClick={() => onTogglePanel(peopleOpen ? null : 'participants')}
    />
  );
  const activitiesMenuTile =
    activities && activitiesRequest?.available ? (
      <ControlButton
        icon={LayoutGrid}
        label={t('bar.activities')}
        opens="dialog"
        onClick={activitiesRequest.request}
      />
    ) : undefined;
  const hand = (
    <ControlButton
      active={handRaised}
      attention={handRaised}
      icon={Hand}
      label={handRaised ? t('lower_hand') : t('raise_hand')}
      onClick={onToggleHand}
    />
  );

  const mic = (
    <ControlButton
      off={!micOn}
      busy={busyDevices?.microphone && !micOn}
      icon={micOn ? Mic : MicOff}
      locked={locked?.audio}
      note={exemptNote('audio')}
      label={
        locked?.audio
          ? viewer
            ? t('viewer_mic_unavailable')
            : labels('mic_locked_hint')
          : micOn
            ? t('mute')
            : t('unmute')
      }
      onClick={onToggleMic}
    />
  );
  const camera = (
    <ControlButton
      off={!cameraOn}
      busy={busyDevices?.camera && !cameraOn}
      icon={cameraOn ? Video : VideoOff}
      locked={locked?.video}
      note={exemptNote('video')}
      label={
        locked?.video
          ? viewer
            ? t('viewer_camera_unavailable')
            : labels('camera_locked_hint')
          : cameraOn
            ? t('camera_off')
            : t('camera_on')
      }
      onClick={onToggleCamera}
    />
  );
  const leave = (
    <ControlButton
      danger
      icon={PhoneOff}
      label={t('leave')}
      onClick={onLeave}
    />
  );
  // Something hidden in More needs attention: unread chat below `sm`, people
  // waiting to be let in below the width that shows People.
  const moreAttention =
    unreadChat > 0
      ? 'sm:hidden'
      : waitingCount > 0
        ? 'min-[430px]:hidden'
        : undefined;
  const moreProps = {
    room: roomMenu,
    liveActivity,
    liveMenu,
    toolsMenu: activities ? undefined : toolsMenu,
    recording: onToggleRecording
      ? { on: recordingOn, busy: recordingBusy, toggle: onToggleRecording }
      : undefined,
    onOpenTranscript,
    guidance: navigation,
    share,
    appearance: presenceOnly ? undefined : appearance,
    onOpenSettings,
    presence: onPresenceChange
      ? { on: presenceOnly, onChange: onPresenceChange }
      : undefined,
  };

  // Below `md` the call takes its phone shape: the status, Mira, People and
  // Chat move to the slim header, and the bottom bar keeps five controls (Mic,
  // Camera, Audio, More, Leave) together in the middle, one equal gap
  // apart. Everything else is in More.
  const owners = (
    <>
      {status &&
        statusNode &&
        createPortal(
          <InPhoneHeaderScope value={phoneHeader}>{status}</InPhoneHeaderScope>,
          statusNode
        )}
      {roomControls && roomNode && createPortal(roomControls, roomNode)}
      {hub && hubNode && createPortal(hub, hubNode)}
    </>
  );

  if (phoneHeader)
    return (
      <>
        {owners}
        <CallPhoneHeaderContent
          status={<MovableMount node={statusNode} />}
          controls={
            <>
              <MovableMount node={roomNode} />
              {people}
              {chat}
            </>
          }
        />
        <div
          className="border-t bg-background/95 backdrop-blur"
          data-slot="call-control-frame"
        >
          {/* The gap is 8 px, and shrinks evenly to 4 px before a control
              has to move into More. Below 20 root ems the padding shrinks
              too, so Mic, More and Leave fit a 320 px screen with large text. */}
          <div
            role="group"
            aria-label={t('control_bar')}
            className={cn(
              'flex flex-nowrap items-center justify-center py-2',
              'gap-x-[clamp(4px,calc((100%-var(--bar-controls)*2.75rem)/(var(--bar-controls)-1)),8px)]',
              tightPhoneRow ? 'px-1' : 'px-3'
            )}
            style={{ '--bar-controls': phoneRoom } as CSSProperties}
            data-slot="call-control-bar"
            data-layout="phone"
            ref={phoneRow}
          >
            {!presenceOnly && mic}
            {!presenceOnly && (
              <div
                className={cameraInMore ? 'hidden' : 'contents'}
                data-phone-moved={cameraInMore || undefined}
              >
                {camera}
              </div>
            )}
            {/* Out of room, Audio stays mounted and laid out, unseen, under
                More: its popover, which audio protection can open by itself,
                then opens from More, and More's Audio tile opens it. */}
            <div className={thirdInMore ? 'relative' : 'contents'}>
              <div
                className={
                  thirdInMore
                    ? 'invisible absolute inset-0 overflow-hidden'
                    : 'contents'
                }
                data-phone-moved={thirdInMore || undefined}
                ref={phoneAudio}
              >
                {deviceControls ?? hand}
              </div>
              <CallMoreMenu
                phoneLayout
                attention={thirdInMore && audioAttention ? '' : undefined}
                phone={{
                  camera: cameraInMore ? camera : undefined,
                  audio:
                    thirdInMore && deviceControls ? (
                      <ControlButton
                        attention={!!audioAttention}
                        icon={Volume2}
                        label={
                          audioAttention
                            ? `${t('audio_control')}: ${audioAttention}`
                            : t('bar.audio')
                        }
                        opens="dialog"
                        onClick={() =>
                          phoneAudio.current?.querySelector('button')?.click()
                        }
                      />
                    ) : undefined,
                  shareScreen: presenceOnly ? undefined : shareScreen,
                  chat,
                  hand: deviceControls || thirdInMore ? hand : undefined,
                  people: peopleMenu,
                  activities: activitiesMenuTile,
                  reactions: reactionsMenu ?? reactions,
                }}
                {...moreProps}
              />
            </div>
            <div data-slot="call-phone-leave" ref={phoneLeave}>
              {leave}
            </div>
            {/* Activities opens from More; its menu stays mounted for that. */}
            {hub && (
              <div className="hidden">
                <MovableMount node={hubNode} />
              </div>
            )}
          </div>
        </div>
      </>
    );

  return (
    <>
      {owners}
      <div
        className="border-t bg-background/95 backdrop-blur"
        data-slot="call-control-frame"
      >
        <div
          role="group"
          aria-label={t('control_bar')}
          className="flex flex-nowrap items-center gap-1.5 px-2 py-2 sm:gap-2 sm:px-4"
          data-slot="call-control-bar"
        >
          {status ? (
            <MovableMount node={statusNode} />
          ) : (
            <div className="hidden min-w-0 flex-1 items-center gap-3 text-muted-foreground text-sm lg:flex">
              {leading}
            </div>
          )}
          <div
            className="flex shrink-0 items-start gap-1 sm:gap-1.5"
            data-slot="call-bar-controls"
          >
            {!presenceOnly && (
              <>
                <CallBarItem label={t('bar.mic')}>{mic}</CallBarItem>
                <CallBarItem label={t('bar.camera')}>{camera}</CallBarItem>
                {deviceControls}
                <CallBarItem className="max-sm:hidden" label={t('bar.share')}>
                  {shareScreen}
                </CallBarItem>
              </>
            )}
            <CallBarDivider />
            {reactions && (
              <CallBarItem
                className={presenceOnly ? undefined : 'max-lg:hidden'}
                label={t('bar.react')}
              >
                {reactions}
              </CallBarItem>
            )}
            <CallBarItem className="max-lg:hidden" label={t('bar.raise')}>
              {hand}
            </CallBarItem>
            {peopleRail}
            <CallBarItem className="max-[429px]:hidden" label={t('bar.people')}>
              {people}
            </CallBarItem>
            <CallBarItem className="max-sm:hidden" label={t('bar.chat')}>
              {chat}
            </CallBarItem>
            <CallBarDivider />
            {liveActivity && (
              <CallBarItem className="max-lg:hidden" label={t('bar.live')}>
                {liveActivity}
              </CallBarItem>
            )}
            {hub && (
              // Below `lg` Activities opens from More; the menu stays mounted so
              // its dialog can open from there.
              <CallBarItem
                className="max-lg:hidden"
                label={t('bar.activities')}
              >
                <MovableMount node={hubNode} />
              </CallBarItem>
            )}
            {roomControls && <MovableMount node={roomNode} />}
            <CallBarItem label={t('bar.more')}>
              <CallMoreMenu
                attention={moreAttention}
                phone={{
                  shareScreen: presenceOnly ? undefined : shareScreen,
                  chat,
                  hand,
                  people: peopleMenu,
                  activities: activitiesMenuTile,
                  reactions: presenceOnly ? undefined : reactionsMenu,
                }}
                {...moreProps}
              />
            </CallBarItem>
          </div>
          {/* Leave stands apart from More, so nobody leaves by accident. */}
          <div
            className="ms-2 flex shrink-0 items-start justify-end sm:ms-0 sm:flex-1"
            data-slot="call-bar-leave"
          >
            <CallBarItem label={t('bar.leave')}>{leave}</CallBarItem>
          </div>
        </div>
      </div>
    </>
  );
}
