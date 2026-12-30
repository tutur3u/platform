import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Dialog,
  IconButton,
  ListRow,
  Sheet,
  useSubmitLock,
  useTheme,
  type IconName,
} from '../../ui';
import { MEET_CALL_REACTIONS } from './callHelpers';
import type {
  MeetCallAdmission,
  MeetCallConnectionState,
  MeetCallReaction,
} from './callTypes';

export interface MeetCallControlsBarProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  connectionState: MeetCallConnectionState;
  offline?: boolean;
  locale?: Locale;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  micPending?: boolean;
  cameraPending?: boolean;
  screenSharePending?: boolean;
  handRaised: boolean;
  notificationSoundEnabled: boolean;
  unreadChatCount?: number;
  canShareScreen?: boolean;
  miraAudioSessionId?: string | null;
  miraAudioEnabled?: boolean;
  miraAudioFailed?: boolean;
  mediaBusy?: boolean;
  onOpenCollaboration?: () => void;
  onSetMicrophone?: (enabled: boolean) => void | Promise<void>;
  onSetCamera?: (enabled: boolean) => void | Promise<void>;
  onSwitchCamera?: () => void | Promise<void>;
  onToggleMiraAudio?: (enabled: boolean) => void | Promise<void>;
  onSetHandRaised?: (raised: boolean) => void | Promise<void>;
  onSendReaction?: (reaction: MeetCallReaction) => void | Promise<void>;
  onOpenChat?: () => void;
  onSetScreenShare?: (enabled: boolean) => void | Promise<void>;
  onToggleNotificationSound?: () => void;
  onLeaveOrEnd?: () => void;
  onMediaActionError?: (kind: 'media' | 'screen') => void;
}

function reactionMeta(
  reaction: MeetCallReaction,
  m: ReturnType<typeof getMessages>
): { icon: IconName; label: string } {
  switch (reaction) {
    case 'like':
      return { icon: 'thumbs-up-outline', label: m.meetReactionLike };
    case 'heart':
      return { icon: 'heart-outline', label: m.meetReactionHeart };
    case 'clap':
      return { icon: 'hand-left-outline', label: m.meetReactionClap };
    case 'laugh':
      return { icon: 'happy-outline', label: m.meetReactionLaugh };
    case 'wow':
      return { icon: 'sparkles-outline', label: m.meetReactionWow };
    case 'celebrate':
      return { icon: 'ribbon-outline', label: m.meetReactionCelebrate };
  }
}

export function MeetCallControlsBar({
  scopeKey,
  admission,
  connectionState,
  offline = false,
  locale = 'en',
  micEnabled,
  cameraEnabled,
  screenShareEnabled,
  micPending = false,
  cameraPending = false,
  screenSharePending = false,
  handRaised,
  notificationSoundEnabled,
  unreadChatCount = 0,
  canShareScreen = false,
  miraAudioSessionId = null,
  miraAudioEnabled = true,
  miraAudioFailed = false,
  mediaBusy = false,
  onOpenCollaboration,
  onSetMicrophone,
  onSetCamera,
  onSwitchCamera,
  onToggleMiraAudio,
  onSetHandRaised,
  onSendReaction,
  onOpenChat,
  onSetScreenShare,
  onToggleNotificationSound,
  onLeaveOrEnd,
  onMediaActionError,
}: MeetCallControlsBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [screenConfirmOpen, setScreenConfirmOpen] = useState(false);
  const epochRef = useRef(0);
  const mediaEpochRef = useRef(0);
  const screenEpochRef = useRef(0);

  const micLock = useSubmitLock({
    locked: mediaBusy,
    onError: () => {
      if (mediaEpochRef.current === epochRef.current) {
        onMediaActionError?.('media');
      }
    },
  });

  const cameraLock = useSubmitLock({
    locked: mediaBusy,
    onError: () => {
      if (mediaEpochRef.current === epochRef.current) {
        onMediaActionError?.('media');
      }
    },
  });

  const screenStartLock = useSubmitLock({
    locked: mediaBusy,
    onError: () => {
      if (screenEpochRef.current === epochRef.current) {
        onMediaActionError?.('screen');
      }
    },
  });

  const screenStopLock = useSubmitLock({
    onError: () => {
      if (screenEpochRef.current === epochRef.current) {
        onMediaActionError?.('screen');
      }
    },
  });

  useEffect(() => {
    epochRef.current += 1;
    setReactionsOpen(false);
    setScreenConfirmOpen(false);
  }, [scopeKey]);

  useEffect(() => {
    if (admission !== 'admitted') {
      epochRef.current += 1;
      setReactionsOpen(false);
      setScreenConfirmOpen(false);
    }
  }, [admission]);

  useEffect(() => {
    if (!canShareScreen || connectionState !== 'open' || offline) {
      setScreenConfirmOpen(false);
    }
  }, [canShareScreen, connectionState, offline]);

  if (admission !== 'admitted') {
    return null;
  }

  const micOnOrPending = micEnabled || micPending;
  const cameraOnOrPending = cameraEnabled || cameraPending;
  const screenOnOrPending = screenShareEnabled || screenSharePending;

  const runMicToggle = (fn: () => void | Promise<void>) => {
    const epoch = epochRef.current;
    mediaEpochRef.current = epoch;
    if (micOnOrPending) {
      void Promise.resolve(fn()).catch(() => {
        if (epochRef.current === epoch) onMediaActionError?.('media');
      });
      return;
    }
    micLock.run(fn);
  };

  const runCameraToggle = (fn: () => void | Promise<void>) => {
    const epoch = epochRef.current;
    mediaEpochRef.current = epoch;
    if (cameraOnOrPending) {
      void Promise.resolve(fn()).catch(() => {
        if (epochRef.current === epoch) onMediaActionError?.('media');
      });
      return;
    }
    cameraLock.run(fn);
  };

  const handleScreenPress = () => {
    if (!onSetScreenShare) return;
    if (screenOnOrPending) {
      if (screenStopLock.isLocked) return;
      const epoch = epochRef.current;
      screenEpochRef.current = epoch;
      screenStopLock.run(() => onSetScreenShare(false));
      return;
    }
    if (
      !canShareScreen ||
      screenStartLock.isLocked ||
      offline ||
      connectionState !== 'open'
    ) {
      return;
    }
    setScreenConfirmOpen(true);
  };

  const handleConfirmScreenShare = () => {
    if (
      !canShareScreen ||
      !onSetScreenShare ||
      screenStartLock.isLocked ||
      offline ||
      connectionState !== 'open'
    ) {
      return;
    }
    const epoch = epochRef.current;
    screenEpochRef.current = epoch;
    screenStartLock.run(async () => {
      await onSetScreenShare(true);
      if (epochRef.current === epoch) {
        setScreenConfirmOpen(false);
      }
    });
  };

  const hasActiveMedia =
    micOnOrPending || cameraOnOrPending || screenOnOrPending;
  const chatLabel =
    unreadChatCount > 0 ? `${m.meetChat} (${unreadChatCount})` : m.meetChat;

  return (
    <View
      testID="meet-call-controls"
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      {hasActiveMedia ? (
        <View
          testID="meet-active-media-status"
          style={[styles.statusStrip, { gap: theme.space['1.5'] }]}
        >
          {micOnOrPending ? (
            <Badge
              testID="meet-status-mic-on"
              label={m.meetMicOnStatus}
              tone="green"
              calm
            />
          ) : null}
          {cameraOnOrPending ? (
            <Badge
              testID="meet-status-camera-on"
              label={m.meetCameraOnStatus}
              tone="teal"
              calm
            />
          ) : null}
          {screenOnOrPending ? (
            <Badge
              testID="meet-status-screen-on"
              label={m.meetScreenShareOnStatus}
              tone="blue"
              calm
            />
          ) : null}
        </View>
      ) : null}

      <View style={[styles.controlsRow, { gap: theme.space['2'] }]}>
        {onOpenCollaboration ? (
          <IconButton
            testID="meet-control-collaboration"
            icon="document-text-outline"
            variant="surface"
            accessibilityLabel={m.meetCollaboration}
            disabled={offline}
            onPress={onOpenCollaboration}
          />
        ) : null}

        <IconButton
          testID="meet-control-mic"
          icon={micOnOrPending ? 'mic-outline' : 'mic-off-outline'}
          variant={micOnOrPending ? 'primary' : 'surface'}
          selected={micOnOrPending}
          disabled={!onSetMicrophone || (!micOnOrPending && micLock.isLocked)}
          accessibilityLabel={micOnOrPending ? m.meetMute : m.meetUnmute}
          onPress={
            onSetMicrophone
              ? () => runMicToggle(() => onSetMicrophone(!micOnOrPending))
              : undefined
          }
        />

        <IconButton
          testID="meet-control-camera"
          icon={cameraOnOrPending ? 'videocam-outline' : 'videocam-off-outline'}
          variant={cameraOnOrPending ? 'primary' : 'surface'}
          selected={cameraOnOrPending}
          disabled={!onSetCamera || (!cameraOnOrPending && cameraLock.isLocked)}
          accessibilityLabel={
            cameraOnOrPending ? m.meetCameraOff : m.meetCameraOn
          }
          onPress={
            onSetCamera
              ? () => runCameraToggle(() => onSetCamera(!cameraOnOrPending))
              : undefined
          }
        />

        {cameraEnabled && onSwitchCamera ? (
          <IconButton
            testID="meet-control-switch-camera"
            icon="camera-reverse-outline"
            variant="surface"
            disabled={cameraLock.isLocked}
            accessibilityLabel={m.meetSwitchCamera}
            onPress={() => cameraLock.run(onSwitchCamera)}
          />
        ) : null}

        {miraAudioSessionId ? (
          <IconButton
            testID="meet-control-mira-audio"
            icon={
              miraAudioEnabled ? 'volume-high-outline' : 'volume-mute-outline'
            }
            variant="surface"
            disabled={!onToggleMiraAudio}
            accessibilityLabel={
              miraAudioFailed
                ? m.meetMiraAudioRetry
                : miraAudioEnabled
                  ? m.meetMiraAudioMute
                  : m.meetMiraAudioUnmute
            }
            onPress={
              onToggleMiraAudio
                ? () => onToggleMiraAudio(!miraAudioEnabled)
                : undefined
            }
          />
        ) : null}

        <IconButton
          testID="meet-control-hand"
          icon={handRaised ? 'hand-left' : 'hand-left-outline'}
          variant={handRaised ? 'primary' : 'surface'}
          selected={handRaised}
          disabled={!onSetHandRaised || offline}
          accessibilityLabel={handRaised ? m.meetLowerHand : m.meetRaiseHand}
          onPress={
            onSetHandRaised ? () => onSetHandRaised(!handRaised) : undefined
          }
        />

        {onSendReaction ? (
          <IconButton
            testID="meet-control-reactions"
            icon="happy-outline"
            variant="surface"
            disabled={offline}
            accessibilityLabel={m.meetReactions}
            onPress={() => setReactionsOpen(true)}
          />
        ) : null}

        {onOpenChat ? (
          <View style={styles.chatButtonWrap}>
            <IconButton
              testID="meet-control-chat"
              icon="chatbubble-outline"
              variant="surface"
              accessibilityLabel={chatLabel}
              onPress={onOpenChat}
            />
            {unreadChatCount > 0 ? (
              <Badge
                testID="meet-chat-unread-badge"
                label={String(unreadChatCount)}
                tone="blue"
                style={styles.unreadBadge}
              />
            ) : null}
          </View>
        ) : null}

        {(canShareScreen || screenOnOrPending) && onSetScreenShare ? (
          <IconButton
            testID="meet-control-screen-share"
            icon={screenOnOrPending ? 'stop-circle-outline' : 'share-outline'}
            variant={screenOnOrPending ? 'primary' : 'surface'}
            selected={screenOnOrPending}
            disabled={
              screenOnOrPending
                ? screenStopLock.isLocked
                : screenStartLock.isLocked ||
                  !canShareScreen ||
                  offline ||
                  connectionState !== 'open'
            }
            accessibilityLabel={
              screenOnOrPending ? m.meetStopSharing : m.meetShareScreen
            }
            onPress={handleScreenPress}
          />
        ) : null}

        {onToggleNotificationSound ? (
          <IconButton
            testID="meet-control-sound"
            icon={
              notificationSoundEnabled
                ? 'notifications-outline'
                : 'notifications-off-outline'
            }
            variant="surface"
            selected={notificationSoundEnabled}
            accessibilityLabel={m.meetNotificationSound}
            onPress={onToggleNotificationSound}
          />
        ) : null}

        {onLeaveOrEnd ? (
          <IconButton
            testID="meet-control-leave"
            icon="call-outline"
            variant="destructive"
            accessibilityLabel={m.meetLeave}
            onPress={onLeaveOrEnd}
          />
        ) : null}
      </View>

      <Sheet
        visible={reactionsOpen}
        onClose={() => setReactionsOpen(false)}
        title={m.meetReactions}
        closeLabel={m.commonClose}
        testID="meet-reactions-sheet"
      >
        <View>
          {MEET_CALL_REACTIONS.map((reaction, index) => {
            const meta = reactionMeta(reaction, m);
            return (
              <ListRow
                key={reaction}
                testID={`meet-reaction-${reaction}`}
                title={meta.label}
                leadingIcon={meta.icon}
                divider={index < MEET_CALL_REACTIONS.length - 1}
                onPress={() => {
                  setReactionsOpen(false);
                  onSendReaction?.(reaction);
                }}
              />
            );
          })}
        </View>
      </Sheet>

      <Dialog
        visible={screenConfirmOpen}
        testID="meet-screen-share-confirm"
        title={m.meetShareScreen}
        description={m.meetScreenShareHint}
        confirmLabel={m.meetShareScreen}
        cancelLabel={m.commonCancel}
        confirmLoading={screenStartLock.isLocked}
        onConfirm={handleConfirmScreenShare}
        onCancel={() => {
          if (!screenStartLock.isLocked) setScreenConfirmOpen(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  statusStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatButtonWrap: {
    position: 'relative',
  },
  unreadBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
  },
});
