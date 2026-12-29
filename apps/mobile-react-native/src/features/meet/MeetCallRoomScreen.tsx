import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  ErrorState,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { getNonAdmittedMessageKey } from './callHelpers';
import type {
  MeetCallAdmission,
  MeetCallApprovedParticipant,
  MeetCallChatMessage,
  MeetCallConnectionState,
  MeetCallDeviceJoinMode,
  MeetCallNoticeItem,
  MeetCallParticipant,
  MeetCallPermissions,
  MeetCallReaction,
  MeetCallScreenTile,
  MeetCallVideoSlot,
  MeetCallWaitingParticipant,
  MeetMediaFailureStage,
  MeetMiraReviewDecisionPayload,
  MeetMiraReviewItem,
  MeetPersonalChatTurn,
  MeetPhonePermissionIssue,
} from './callTypes';
import { MeetCallChatSheet } from './MeetCallChatSheet';
import { MeetCallControlsBar } from './MeetCallControlsBar';
import { MeetCallDeviceChoiceView } from './MeetCallDeviceChoiceView';
import { MeetCallGrid } from './MeetCallGrid';
import { MeetCallParticipantsSheet } from './MeetCallParticipantsSheet';
import { MeetCallRoomBanners } from './MeetCallRoomBanners';
import { MeetCallRoomModals } from './MeetCallRoomModals';
import { MeetCallTimerPopover } from './MeetCallTimerPopover';
import { useMeetCallLifecycle } from './useMeetCallLifecycle';

export interface MeetCallRoomScreenProps {
  /** Account + workspace + meeting key; changing it resets all call UI state. */
  scopeKey: string;
  admission: MeetCallAdmission;
  status: ScreenStatus;
  connectionState: MeetCallConnectionState;
  meetOrigin: string;
  roomCode?: string | null;
  meetingTitle?: string | null;
  selfUserId: string;
  selfDisplayName?: string | null;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  participants: readonly MeetCallParticipant[];
  screenTiles?: readonly MeetCallScreenTile[];
  waitingParticipants?: readonly MeetCallWaitingParticipant[];
  approvedParticipants?: readonly MeetCallApprovedParticipant[];
  messages?: readonly MeetCallChatMessage[];
  unreadChatCount?: number;
  miraReviews?: readonly MeetMiraReviewItem[];
  miraThinking?: boolean;
  miraError?: 'consent' | 'reviews_failed' | 'generation_failed' | null;
  miraRetryMessageId?: string | null;
  personalTurns?: readonly MeetPersonalChatTurn[];
  personalPending?: boolean;
  personalError?: 'consent' | 'request_failed' | null;
  roomMiraActive?: boolean;
  roomMiraAcceptorName?: string | null;
  roomExpiresAtIso?: string | null;
  maxRoomDurationSeconds?: number | null;
  workspaceTier?: string | null;
  workspaceName?: string | null;
  startedAtIso?: string | null;
  nowMs?: number;
  isApplePlatform?: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  handRaised?: boolean;
  miraAudioSessionId?: string | null;
  miraAudioEnabled?: boolean;
  miraAudioFailed?: boolean;
  mediaFailureStage?: MeetMediaFailureStage | null;
  phonePermissionIssue?: MeetPhonePermissionIssue | null;
  latestNotice?: MeetCallNoticeItem | null;
  permissions?: MeetCallPermissions;
  renderVideoView?: (slot: MeetCallVideoSlot) => React.ReactNode;
  onChooseDevice?: (mode: MeetCallDeviceJoinMode) => void | Promise<void>;
  onSetMicrophone?: (enabled: boolean) => void | Promise<void>;
  onSetCamera?: (enabled: boolean) => void | Promise<void>;
  onSwitchCamera?: () => void | Promise<void>;
  onSetScreenShare?: (enabled: boolean) => void | Promise<void>;
  onToggleMiraAudio?: (enabled: boolean) => void | Promise<void>;
  onSetHandRaised?: (raised: boolean) => void | Promise<void>;
  onSendReaction?: (reaction: MeetCallReaction) => void | Promise<void>;
  onOpenCollaboration?: () => void;
  onOpenSettings?: () => void;
  onOpenCosts?: () => void;
  onShareInvite?: (url: string) => void;
  onAdmitWaiting?: (userId: string) => void | Promise<void>;
  onDeclineWaiting?: (userId: string) => void | Promise<void>;
  onMuteParticipant?: (userId: string) => void | Promise<void>;
  onRemoveParticipant?: (userId: string) => void | Promise<void>;
  onForgetApproval?: (userId: string) => void | Promise<void>;
  onSendMessage?: (body: string) => void | Promise<void>;
  onRetryMira?: (messageId: string | null) => void | Promise<void>;
  onDecideMiraReview?: (
    payload: MeetMiraReviewDecisionPayload
  ) => void | Promise<void>;
  onAskPersonalMira?: (question: string) => void | Promise<void>;
  onOpenLink?: (url: string) => void;
  onClearUnreadChat?: () => void;
  onRetryMedia?: () => void | Promise<void>;
  onOpenAppSettings?: () => void | Promise<void>;
  onLeaveCall?: () => void | Promise<void>;
  onEndForEveryone?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  onBack?: () => void;
}

export function MeetCallRoomScreen(props: MeetCallRoomScreenProps) {
  const {
    scopeKey,
    admission,
    status,
    connectionState,
    meetOrigin,
    roomCode = null,
    meetingTitle = null,
    selfUserId,
    selfDisplayName = null,
    offline = false,
    errorBanner = null,
    locale = 'en',
    participants,
    screenTiles = [],
    waitingParticipants = [],
    approvedParticipants = [],
    messages = [],
    unreadChatCount = 0,
    miraReviews = [],
    miraThinking = false,
    miraError = null,
    miraRetryMessageId = null,
    personalTurns = [],
    personalPending = false,
    personalError = null,
    roomMiraActive = false,
    roomMiraAcceptorName = null,
    roomExpiresAtIso = null,
    maxRoomDurationSeconds = null,
    workspaceTier = null,
    workspaceName = null,
    startedAtIso = null,
    nowMs,
    isApplePlatform,
    micEnabled,
    cameraEnabled,
    screenShareEnabled,
    handRaised = false,
    miraAudioSessionId = null,
    miraAudioEnabled = true,
    miraAudioFailed = false,
    mediaFailureStage = null,
    phonePermissionIssue = null,
    latestNotice = null,
    permissions = {},
    renderVideoView,
    onChooseDevice,
    onSetMicrophone,
    onSetCamera,
    onSwitchCamera,
    onSetScreenShare,
    onToggleMiraAudio,
    onSetHandRaised,
    onSendReaction,
    onOpenCollaboration,
    onOpenSettings,
    onOpenCosts,
    onShareInvite,
    onAdmitWaiting,
    onDeclineWaiting,
    onMuteParticipant,
    onRemoveParticipant,
    onForgetApproval,
    onSendMessage,
    onRetryMira,
    onDecideMiraReview,
    onAskPersonalMira,
    onOpenLink,
    onClearUnreadChat,
    onRetryMedia,
    onOpenAppSettings,
    onLeaveCall,
    onEndForEveryone,
    onRetry,
    onBack,
  } = props;

  const theme = useTheme();
  const m = getMessages(locale);

  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [exitSheetOpen, setExitSheetOpen] = useState(false);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const [miraDetailsOpen, setMiraDetailsOpen] = useState(false);
  const [notificationSound, setNotificationSound] = useState(true);
  const [deviceChoiceError, setDeviceChoiceError] = useState<string | null>(
    null
  );
  const [exitError, setExitError] = useState<string | null>(null);
  const [mediaActionError, setMediaActionError] = useState<string | null>(null);
  const [clearedUnreadBaseline, setClearedUnreadBaseline] = useState(0);

  const isNoPermission = status === 'no-permission';
  const isAdmittedActive = admission === 'admitted' && !isNoPermission;
  const deviceEpochRef = useRef(0);
  const exitEpochRef = useRef(0);
  const endSubmittedRef = useRef(false);

  const canAdmitWaiting = Boolean(permissions.canAdmitWaiting);
  const canDeclineWaiting = Boolean(permissions.canDeclineWaiting);
  const canMuteParticipant = Boolean(permissions.canMuteParticipant);
  const canRemoveParticipant = Boolean(permissions.canRemoveParticipant);
  const canForgetApproval = Boolean(permissions.canForgetApproval);
  const canEndForAll = Boolean(permissions.canEndForAll);
  const canManageSettings = Boolean(permissions.canManageSettings);
  const canViewCosts = Boolean(permissions.canViewCosts);
  const canShareScreen = Boolean(permissions.canShareScreen);

  const { epochRef, pendingTracks, setMedia } = useMeetCallLifecycle({
    scopeKey,
    isAdmittedActive,
    connectionState,
    canShareScreen,
    micEnabled,
    cameraEnabled,
    screenShareEnabled,
    onSetMicrophone,
    onSetCamera,
    onSetScreenShare,
    onResetState: ({ scopeChanged }) => {
      endSubmittedRef.current = false;
      setParticipantsOpen(false);
      setChatOpen(false);
      setExitSheetOpen(false);
      setHostMenuOpen(false);
      setMiraDetailsOpen(false);
      setDeviceChoiceError(null);
      setExitError(null);
      setMediaActionError(null);
      setClearedUnreadBaseline(unreadChatCount);
      if (scopeChanged) setNotificationSound(true);
    },
  });

  const deviceLock = useSubmitLock({
    onError: () => {
      if (deviceEpochRef.current === epochRef.current) {
        setDeviceChoiceError(m.commonSomethingWentWrong);
      }
    },
  });

  const exitLock = useSubmitLock({
    onError: () => {
      if (exitEpochRef.current === epochRef.current) {
        endSubmittedRef.current = false;
        setExitError(m.commonSomethingWentWrong);
      }
    },
  });

  useEffect(() => {
    if (isAdmittedActive && unreadChatCount < clearedUnreadBaseline) {
      setClearedUnreadBaseline(unreadChatCount);
    }
  }, [isAdmittedActive, unreadChatCount, clearedUnreadBaseline]);

  const hasHostMenuItems =
    (canManageSettings && Boolean(onOpenSettings)) ||
    (canViewCosts && Boolean(onOpenCosts)) ||
    (canEndForAll && Boolean(onEndForEveryone));

  useEffect(() => {
    if (!hasHostMenuItems) setHostMenuOpen(false);
    if (!canEndForAll) setExitSheetOpen(false);
  }, [hasHostMenuItems, canEndForAll]);

  if (isNoPermission || admission !== 'admitted') {
    const gatedKey =
      isNoPermission || admission === 'admitted'
        ? 'meetAccessDenied'
        : getNonAdmittedMessageKey(admission);
    return (
      <Screen
        title={m.meetTitle}
        onBack={onBack}
        backLabel={m.navBack}
        testID="meet-call-screen"
      >
        <View style={styles.center}>
          <EmptyState
            testID={
              isNoPermission
                ? 'meet-call-no-permission'
                : `meet-call-admission-${admission}`
            }
            icon={
              !isNoPermission && admission === 'waiting'
                ? 'time-outline'
                : 'lock-closed-outline'
            }
            tone="gray"
            title={m[gatedKey]}
          />
        </View>
      </Screen>
    );
  }

  const displayedUnreadCount = chatOpen
    ? 0
    : Math.max(0, unreadChatCount - clearedUnreadBaseline);

  const handleOpenChat = () => {
    setChatOpen(true);
    setClearedUnreadBaseline(unreadChatCount);
    onClearUnreadChat?.();
  };

  const handleDirectLeave = () => {
    if (onLeaveCall) void onLeaveCall();
    else onBack?.();
  };

  const handleLeaveOrBack = () => {
    if (canEndForAll && onEndForEveryone) {
      setExitError(null);
      setExitSheetOpen(true);
      return;
    }
    handleDirectLeave();
  };

  const handleConfirmEndForAll = () => {
    if (
      !canEndForAll ||
      !onEndForEveryone ||
      exitLock.isLocked ||
      endSubmittedRef.current ||
      offline
    ) {
      return;
    }
    const epoch = epochRef.current;
    exitEpochRef.current = epoch;
    endSubmittedRef.current = true;
    setExitError(null);
    exitLock.run(async () => {
      await onEndForEveryone();
      if (epochRef.current === epoch) setExitSheetOpen(false);
    });
  };

  const handleChooseDevice = (mode: MeetCallDeviceJoinMode) => {
    if (!onChooseDevice || deviceLock.isLocked || offline) return;
    const epoch = epochRef.current;
    deviceEpochRef.current = epoch;
    setDeviceChoiceError(null);
    deviceLock.run(() => onChooseDevice(mode));
  };

  const localEntry = participants.find(
    (p) => p.id === selfUserId || p.isLocal === true
  );
  const localName = localEntry?.name || selfDisplayName?.trim() || m.meetYou;
  const remoteParticipants = participants.filter(
    (p) => p.id !== selfUserId && !p.isLocal
  );
  const showWaitingBanner =
    (canAdmitWaiting || canDeclineWaiting) && waitingParticipants.length > 0;
  const showCallBody =
    connectionState === 'open' || connectionState === 'reconnecting';
  const hasAnyActiveMedia =
    micEnabled ||
    cameraEnabled ||
    screenShareEnabled ||
    pendingTracks.mic ||
    pendingTracks.camera ||
    pendingTracks.screen;
  // Transient page reload (`loading` or `error` while connection stays open) keeps participants and controls visible.
  const effectiveGateStatus: ScreenStatus =
    showCallBody && (status === 'loading' || status === 'error')
      ? 'ready'
      : status;
  const effectiveErrorBanner =
    errorBanner ??
    (showCallBody && status === 'error' ? m.commonSomethingWentWrong : null);

  return (
    <Screen
      title={meetingTitle?.trim() || m.meetTitle}
      onBack={handleLeaveOrBack}
      backLabel={m.navBack}
      testID="meet-call-screen"
      headerRight={
        <View style={[styles.row, { gap: theme.space['1'] }]}>
          <MeetCallTimerPopover
            scopeKey={scopeKey}
            admission={admission}
            expiresAtIso={roomExpiresAtIso}
            maxRoomDurationSeconds={maxRoomDurationSeconds}
            workspaceTier={workspaceTier}
            workspaceName={workspaceName}
            startedAtIso={startedAtIso}
            nowMs={nowMs}
            isApplePlatform={isApplePlatform}
            locale={locale}
          />
          <IconButton
            testID="meet-call-participants-btn"
            icon="people-outline"
            variant="surface"
            accessibilityLabel={m.meetParticipantsAndInvite}
            onPress={() => setParticipantsOpen(true)}
          />
          {hasHostMenuItems ? (
            <IconButton
              testID="meet-call-host-menu-btn"
              icon="ellipsis-vertical"
              variant="surface"
              accessibilityLabel={m.meetHostActions}
              onPress={() => setHostMenuOpen(true)}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={effectiveGateStatus}
        offline={offline}
        hasSavedContent={showCallBody}
        errorBanner={effectiveErrorBanner}
        emptyIcon="videocam-outline"
        onRetry={onRetry ? () => void onRetry() : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.meetNoParticipants,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.meetAccessDenied,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={styles.flex}>
          {connectionState === 'joining' ? (
            <View testID="meet-call-joining" style={styles.center}>
              <ActivityIndicator size="large" color={theme.colors.primary} />
              <Text
                variant="body"
                tone="muted"
                style={{ marginTop: theme.space['3'] }}
              >
                {m.meetConnecting}
              </Text>
            </View>
          ) : connectionState === 'device-choice' ? (
            <MeetCallDeviceChoiceView
              admission={admission}
              locale={locale}
              offline={offline}
              locked={deviceLock.isLocked}
              error={deviceChoiceError}
              onChooseDevice={onChooseDevice ? handleChooseDevice : undefined}
            />
          ) : connectionState === 'error' ? (
            <View style={styles.center}>
              <ErrorState
                testID="meet-call-error"
                title={m.commonSomethingWentWrong}
                retryLabel={onRetry ? m.commonRetry : undefined}
                onRetry={onRetry ? () => void onRetry() : undefined}
              />
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['3'],
                gap: theme.space['3'],
              }}
            >
              <MeetCallRoomBanners
                admission={admission}
                connectionState={connectionState}
                locale={locale}
                waitingCount={waitingParticipants.length}
                showWaitingBanner={showWaitingBanner}
                canAdmitWaiting={canAdmitWaiting}
                roomMiraActive={roomMiraActive}
                roomMiraAcceptorName={roomMiraAcceptorName}
                latestNotice={latestNotice}
                chatOpen={chatOpen}
                mediaFailureStage={mediaFailureStage}
                phonePermissionIssue={phonePermissionIssue}
                mediaActionError={mediaActionError}
                onOpenParticipants={() => setParticipantsOpen(true)}
                onOpenChat={handleOpenChat}
                onOpenMiraDetails={() => setMiraDetailsOpen(true)}
                onOpenAppSettings={onOpenAppSettings}
                onRetryMedia={
                  onRetryMedia
                    ? () => {
                        setMediaActionError(null);
                        return onRetryMedia();
                      }
                    : undefined
                }
              />

              <MeetCallGrid
                admission={admission}
                locale={locale}
                selfUserId={selfUserId}
                localName={localName}
                localMicEnabled={micEnabled}
                localCameraEnabled={cameraEnabled}
                localHandRaised={handRaised}
                localRecentReaction={localEntry?.recentReaction ?? null}
                remoteParticipants={remoteParticipants}
                screenTiles={screenTiles}
                renderVideoView={renderVideoView}
              />
            </ScrollView>
          )}

          {showCallBody || hasAnyActiveMedia ? (
            <MeetCallControlsBar
              scopeKey={scopeKey}
              admission={admission}
              connectionState={connectionState}
              offline={offline}
              locale={locale}
              micEnabled={micEnabled}
              cameraEnabled={cameraEnabled}
              screenShareEnabled={screenShareEnabled}
              micPending={pendingTracks.mic}
              cameraPending={pendingTracks.camera}
              screenSharePending={pendingTracks.screen}
              handRaised={handRaised}
              notificationSoundEnabled={notificationSound}
              unreadChatCount={displayedUnreadCount}
              canShareScreen={canShareScreen}
              miraAudioSessionId={miraAudioSessionId}
              miraAudioEnabled={miraAudioEnabled}
              miraAudioFailed={miraAudioFailed}
              onOpenCollaboration={onOpenCollaboration}
              onSetMicrophone={
                onSetMicrophone
                  ? (enabled) => {
                      setMediaActionError(null);
                      return setMedia('mic', enabled);
                    }
                  : undefined
              }
              onSetCamera={
                onSetCamera
                  ? (enabled) => {
                      setMediaActionError(null);
                      return setMedia('camera', enabled);
                    }
                  : undefined
              }
              onSwitchCamera={onSwitchCamera}
              onToggleMiraAudio={onToggleMiraAudio}
              onSetHandRaised={onSetHandRaised}
              onSendReaction={onSendReaction}
              onOpenChat={handleOpenChat}
              onSetScreenShare={
                onSetScreenShare
                  ? (enabled) => {
                      setMediaActionError(null);
                      return setMedia('screen', enabled);
                    }
                  : undefined
              }
              onToggleNotificationSound={() =>
                setNotificationSound((prev) => !prev)
              }
              onLeaveOrEnd={handleLeaveOrBack}
              onMediaActionError={(kind) =>
                setMediaActionError(
                  kind === 'screen'
                    ? m.meetScreenShareFailed
                    : m.meetMediaUnavailable
                )
              }
            />
          ) : null}
        </View>
      </ScreenStateGate>

      <MeetCallParticipantsSheet
        scopeKey={scopeKey}
        admission={admission}
        visible={participantsOpen}
        onClose={() => setParticipantsOpen(false)}
        meetOrigin={meetOrigin}
        roomCode={roomCode}
        selfUserId={selfUserId}
        participants={participants}
        waitingParticipants={waitingParticipants}
        approvedParticipants={approvedParticipants}
        canAdmitWaiting={canAdmitWaiting}
        canDeclineWaiting={canDeclineWaiting}
        canMuteParticipant={canMuteParticipant}
        canRemoveParticipant={canRemoveParticipant}
        canForgetApproval={canForgetApproval}
        offline={offline}
        locale={locale}
        onShareInvite={onShareInvite}
        onAdmitWaiting={onAdmitWaiting}
        onDeclineWaiting={onDeclineWaiting}
        onMuteParticipant={onMuteParticipant}
        onRemoveParticipant={onRemoveParticipant}
        onForgetApproval={onForgetApproval}
      />

      <MeetCallChatSheet
        scopeKey={scopeKey}
        admission={admission}
        visible={chatOpen}
        onClose={() => setChatOpen(false)}
        messages={messages}
        miraReviews={miraReviews}
        miraThinking={miraThinking}
        miraError={miraError}
        miraRetryMessageId={miraRetryMessageId}
        personalTurns={personalTurns}
        personalPending={personalPending}
        personalError={personalError}
        offline={offline}
        locale={locale}
        onSendMessage={onSendMessage}
        onRetryMira={onRetryMira}
        onDecideMiraReview={onDecideMiraReview}
        onAskPersonalMira={onAskPersonalMira}
        onOpenLink={onOpenLink}
      />

      <MeetCallRoomModals
        admission={admission}
        locale={locale}
        offline={offline}
        hostMenuOpen={hostMenuOpen}
        exitSheetOpen={exitSheetOpen}
        miraDetailsOpen={miraDetailsOpen}
        roomMiraActive={roomMiraActive}
        canManageSettings={canManageSettings}
        canViewCosts={canViewCosts}
        canEndForAll={canEndForAll && Boolean(onEndForEveryone)}
        exitLocked={exitLock.isLocked}
        exitError={exitError}
        onCloseHostMenu={() => setHostMenuOpen(false)}
        onCloseExitSheet={() => setExitSheetOpen(false)}
        onCloseMiraDetails={() => setMiraDetailsOpen(false)}
        onOpenSettings={onOpenSettings}
        onOpenCosts={onOpenCosts}
        onRequestExitChoice={() => {
          setExitError(null);
          setExitSheetOpen(true);
        }}
        onLeaveCall={handleDirectLeave}
        onConfirmEndForAll={handleConfirmEndForAll}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
