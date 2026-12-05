'use client';
import { RoomMiraAskQueue } from './use-room-mira-ask';
import type { ContextType } from 'react';

import { MessageSquare, Users } from '@tuturuuu/icons';
import type {
  MeetApprovedParticipant,
  MeetRealtimePresence,
  MeetRealtimeStageState,
  MeetRealtimeWaitingParticipant,
} from '@tuturuuu/realtime/meet';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import type { MeetRoomController } from '../lib/room-controller';
import { readRoomControls, subscribeRoomControls } from '../lib/room-actions';
import type { CallChatMessage } from '../lib/call-state';
import type { CallPanel } from './control-bar';
import { CallPanelBoundary } from './call-panel-boundary';
import { ConversationPanel } from './conversation-panel';
import type { ParticipantNavigation } from './participant-actions';
import { ParticipantsPanel } from './participants-panel';
import { ResizableCallPanel } from './resizable-call-panel';
import { CallPanelHeader } from '../tools/tool-ui';

export function SidePanel({
  roomFeedback,
  mentionRequest,
  pendingMiraAsks,
  onMentionHandled,
  meetingId,
  miraActive = false,
  qaLive = false,
  approved,
  onForget,
  canManage,
  chat,
  onClose,
  room,
  onAdmitAll,
  onCamerasLockedChange,
  onDecideAdmission,
  onMute,
  onRemove,
  onSendChat,
  panel,
  participants,
  stage,
  navigation,
  selfUserId,
  accountId,
  wsId,
  waiting,
  earlierChatHidden,
}: {
  roomFeedback?: boolean;
  pendingMiraAsks?: ContextType<typeof RoomMiraAskQueue>;
  mentionRequest?: number;
  onMentionHandled?: () => void;
  meetingId: string;
  miraActive?: boolean;
  /** The Q&A is open on this person's stage. */
  qaLive?: boolean;
  approved: MeetApprovedParticipant[];
  onForget: (userId: string) => void;
  canManage: boolean;
  chat: CallChatMessage[];
  onClose: () => void;
  room?: MeetRoomController;
  onAdmitAll?: () => void;
  onCamerasLockedChange?: (locked: boolean) => void;
  onDecideAdmission: (userId: string, admit: boolean) => void;
  onMute: (userId: string) => void;
  onRemove: (userId: string) => void;
  onSendChat: (body: string, attachments?: string[]) => Promise<{ id: string }>;
  panel: Exclude<CallPanel, null>;
  participants: MeetRealtimePresence[];
  /** Raised hands and active speakers, as the room reports them. */
  stage: Pick<MeetRealtimeStageState, 'raisedHandUserIds' | 'activeSpeakerIds'>;
  navigation?: ParticipantNavigation;
  selfUserId: string | null;
  accountId: string;
  wsId?: string;
  waiting: MeetRealtimeWaitingParticipant[];
  /** The room hides chat sent before someone joins. */
  earlierChatHidden?: boolean;
}) {
  const t = useTranslations('meet.call');
  const controls = useSyncExternalStore(
    subscribeRoomControls,
    () => readRoomControls(onDecideAdmission),
    () => undefined
  );
  const actions = room ?? controls?.actions;
  const settings = room?.state.settings ?? controls?.settings;
  const peopleCount = participants.length + (miraActive ? 1 : 0);
  const label =
    panel === 'chat' ? t('chat') : t('participants', { count: peopleCount });
  const headerTitle = panel === 'chat' ? t('chat') : t('people_panel.title');
  const managing =
    room?.state.canManageParticipants ?? controls?.canManage ?? canManage;

  return (
    <ResizableCallPanel label={label} onClose={onClose}>
      <CallPanelHeader
        icon={panel === 'chat' ? MessageSquare : Users}
        title={headerTitle}
        count={panel === 'chat' ? undefined : peopleCount}
        subtitle={
          panel !== 'chat' && managing && waiting.length
            ? t('people_panel.waiting_count', { count: waiting.length })
            : undefined
        }
        closeLabel={t('close_panel')}
        onClose={onClose}
      />

      <CallPanelBoundary key={panel}>
        {panel === 'chat' ? (
          <RoomMiraAskQueue.Provider value={pendingMiraAsks ?? null}>
            <ConversationPanel
              roomFeedback={roomFeedback}
              mentionRequest={mentionRequest}
              onMentionHandled={onMentionHandled}
              solo={participants.length === 1}
              participants={participants}
              qaLive={qaLive}
              meetingId={meetingId}
              chat={chat}
              onSendChat={onSendChat}
              selfUserId={selfUserId}
              accountId={accountId}
              wsId={wsId}
              earlierChatHidden={earlierChatHidden}
            />
          </RoomMiraAskQueue.Provider>
        ) : (
          <ParticipantsPanel
            miraActive={miraActive}
            approved={approved}
            onForget={onForget}
            canManage={managing}
            isHost={
              room
                ? room.state.role === 'host'
                : (controls?.isHost ?? canManage)
            }
            settings={settings}
            settingsClockSkew={room?.state.settingsClockSkew}
            onAdmitAll={onAdmitAll ?? actions?.admitAllWaiting}
            onDenyAll={actions?.denyAllWaiting}
            onCamerasLockedChange={onCamerasLockedChange}
            onSettingsChange={actions?.updateSettings}
            onMediaOverride={actions?.setMediaOverride}
            onRoomAdmin={
              (
                room
                  ? room.state.role === 'host' ||
                    room.state.classRole === 'cohost'
                  : controls?.isHost || controls?.isRoomAdmin
              )
                ? actions?.setRoomAdmin
                : undefined
            }
            onPromote={
              (room?.state.classViewersAvailable ??
              controls?.classViewersAvailable)
                ? actions?.promoteParticipant
                : undefined
            }
            bulkRemaining={
              (room?.state.bulkAdmission ?? controls?.bulkAdmission)?.remaining
            }
            onDecideAdmission={onDecideAdmission}
            onMute={onMute}
            onRemove={onRemove}
            participants={participants}
            raisedHandUserIds={stage.raisedHandUserIds}
            activeSpeakerIds={stage.activeSpeakerIds}
            navigation={navigation}
            selfUserId={selfUserId}
            waiting={waiting}
          />
        )}
      </CallPanelBoundary>
    </ResizableCallPanel>
  );
}
