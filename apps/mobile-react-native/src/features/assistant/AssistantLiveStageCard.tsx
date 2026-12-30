import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  IconButton,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantLiveActiveMediaBadges } from './AssistantLiveActiveMediaBadges';
import { resolveStageCardSummary } from './callChatTranscript';
import type {
  AssistantLivePermissions,
  AssistantLivePlatform,
  AssistantLiveSurfaceState,
} from './callChatTypes';
import { resolveCurrentLivePlatform } from './callTypes';
import { useLiveScopedActionLock } from './useLiveScopedActionLock';

export interface AssistantLiveStageCardProps {
  /** Required account + workspace key; retires in-flight attempts when changed. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly screenStatus?: ScreenStatus;
  readonly offline?: boolean;
  readonly locale?: Locale;
  readonly platform?: AssistantLivePlatform;
  /** Read-only call state owned by the single `useLiveCallMediaLifecycle` controller. */
  readonly liveState: AssistantLiveSurfaceState;
  readonly permissions?: AssistantLivePermissions;
  /** Optional injected native camera preview shown when camera is active. */
  readonly cameraPreview?: React.ReactNode;
  /** Opens Live mode or full-screen call without ending or restarting the call. */
  readonly onOpenLiveMode?: () => void | Promise<void>;
  readonly onRetry?: () => void | Promise<void>;
  readonly onDisconnect?: () => void | Promise<void>;
  readonly onCameraToggle?: () => void | Promise<void>;
  readonly onStopScreenShare?: () => void | Promise<void>;
  readonly testID?: string;
}

/**
 * Compact chat-mode Live status card matching Flutter `AssistantLiveStageCard`
 * (`assistant_live_stage_card.dart`).
 * Shows bounded localized status, worded active-media badges, optional camera
 * preview, and compact double-tap-locked actions without owning media lifecycle.
 */
export function AssistantLiveStageCard({
  scopeKey,
  conversationId = null,
  callId = null,
  screenStatus = 'ready',
  offline = false,
  locale = 'en',
  platform,
  liveState,
  permissions,
  cameraPreview,
  onOpenLiveMode,
  onRetry,
  onDisconnect,
  onCameraToggle,
  onStopScreenShare,
  testID = 'live-stage-card',
}: AssistantLiveStageCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const resolvedPlatform = platform ?? resolveCurrentLivePlatform();

  const { actionError, isActionLocked, runAction } = useLiveScopedActionLock({
    scopeKey,
    conversationId,
    callId,
    connectionStatus: liveState.status,
  });

  if (screenStatus === 'no-permission') {
    return (
      <Card testID={testID} style={{ gap: theme.space['1'] }}>
        <Text variant="ui-sm">{m.navAssistant}</Text>
        <Text variant="body-sm" tone="muted">
          {m.screenNoPermissionTitle}
        </Text>
      </Card>
    );
  }

  if (screenStatus === 'loading') {
    return (
      <Card testID={testID}>
        <Text variant="body-sm" tone="muted">
          {m.commonLoading}
        </Text>
      </Card>
    );
  }

  const canUseLive = permissions?.canUseLive ?? false;
  const canToggleCamera = permissions?.canToggleCamera ?? false;

  const connected = liveState.status === 'connected';
  const isError = liveState.status === 'error';
  const isScreenActive =
    liveState.isScreenSharing || Boolean(liveState.isScreenSharingPending);

  const statusHue = (() => {
    switch (liveState.status) {
      case 'error':
        return theme.hues.red;
      case 'preparing':
      case 'connecting':
      case 'reconnecting':
        return theme.hues.orange;
      case 'connected':
        return theme.hues.blue;
      case 'disconnected':
        return theme.hues.gray;
    }
  })();

  const summary = resolveStageCardSummary(liveState, locale, {
    offline,
    platform: resolvedPlatform,
  });

  const canToggleCameraNow =
    Boolean(onCameraToggle) &&
    (liveState.isCameraActive ||
      (connected && !offline && canUseLive && canToggleCamera)) &&
    !isActionLocked('camera', liveState.isCameraActive);

  const showMutedBadge = connected && !liveState.isMicrophoneActive;
  const showBadgeRow =
    showMutedBadge ||
    liveState.isMicrophoneActive ||
    liveState.isCameraActive ||
    isScreenActive;

  return (
    <Card
      testID={testID}
      style={[
        {
          borderColor: statusHue.fill,
          gap: theme.space['2'],
        },
      ]}
    >
      <View style={[styles.mainRow, { gap: theme.space['2'] }]}>
        {isScreenActive && onStopScreenShare ? (
          <IconButton
            testID="live-stage-card-stop-screen"
            icon="stop-circle-outline"
            variant="destructive"
            accessibilityLabel={m.assistantLiveStopScreen}
            disabled={isActionLocked('stopScreen')}
            onPress={() =>
              runAction('stopScreen', onStopScreenShare, {
                errorMessage: m.assistantLiveDescriptionError,
              })
            }
          />
        ) : null}

        <View
          style={[
            styles.statusIconBox,
            {
              backgroundColor: statusHue.calm,
              borderRadius: theme.radius.md,
            },
          ]}
        >
          <Ionicons
            name={
              liveState.isMicrophoneActive ? 'mic-outline' : 'radio-outline'
            }
            size={18}
            color={statusHue.ink}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>

        <View style={styles.textBlock}>
          <Text variant="ui-sm">{m.assistantLiveTitle}</Text>
          <Text
            testID="live-stage-card-summary"
            variant="small"
            tone="muted"
            numberOfLines={2}
          >
            {summary}
          </Text>
        </View>

        {liveState.isCameraActive && cameraPreview ? (
          <View
            testID="live-stage-card-camera-preview"
            accessible
            accessibilityLabel={m.assistantLiveCameraPreview}
            style={[
              styles.cameraThumb,
              {
                borderRadius: theme.radius.md,
                borderColor: theme.colors.border,
              },
            ]}
          >
            {cameraPreview}
          </View>
        ) : null}

        <View style={styles.actionsRow}>
          {isError ? (
            <>
              {liveState.isCameraActive && onCameraToggle ? (
                <IconButton
                  testID="live-stage-card-camera"
                  icon="videocam-outline"
                  selected
                  accessibilityLabel={m.assistantLiveHideCamera}
                  disabled={!canToggleCameraNow}
                  onPress={
                    canToggleCameraNow
                      ? () =>
                          runAction(
                            'camera',
                            onCameraToggle,
                            {
                              startingMedia: false,
                              errorMessage: m.assistantLiveDescriptionError,
                            },
                            true
                          )
                      : undefined
                  }
                />
              ) : null}
              <IconButton
                testID="live-stage-card-retry"
                icon="refresh-outline"
                accessibilityLabel={m.assistantLiveRetryAction}
                disabled={offline || !onRetry || isActionLocked('retry')}
                onPress={
                  onRetry
                    ? () =>
                        runAction('retry', onRetry, {
                          errorMessage: m.assistantLiveDescriptionError,
                        })
                    : undefined
                }
              />
            </>
          ) : (
            <>
              <IconButton
                testID="live-stage-card-open-live"
                icon="radio-outline"
                accessibilityLabel={m.assistantLiveOpenMode}
                disabled={!onOpenLiveMode || isActionLocked('openLive')}
                onPress={
                  onOpenLiveMode
                    ? () =>
                        runAction('openLive', onOpenLiveMode, {
                          errorMessage: m.assistantLiveDescriptionError,
                        })
                    : undefined
                }
              />
              <IconButton
                testID="live-stage-card-camera"
                icon={
                  liveState.isCameraActive
                    ? 'videocam-outline'
                    : 'videocam-off-outline'
                }
                selected={liveState.isCameraActive}
                accessibilityLabel={
                  liveState.isCameraActive
                    ? m.assistantLiveHideCamera
                    : m.assistantLiveShowCamera
                }
                disabled={!canToggleCameraNow}
                onPress={
                  canToggleCameraNow
                    ? () =>
                        runAction(
                          'camera',
                          onCameraToggle,
                          {
                            startingMedia: !liveState.isCameraActive,
                            errorMessage: m.assistantLiveDescriptionError,
                          },
                          liveState.isCameraActive
                        )
                    : undefined
                }
              />
              <IconButton
                testID="live-stage-card-disconnect"
                icon="close"
                accessibilityLabel={m.assistantLiveDisconnect}
                disabled={!onDisconnect || isActionLocked('disconnect')}
                onPress={
                  onDisconnect
                    ? () =>
                        runAction('disconnect', onDisconnect, {
                          errorMessage: m.assistantLiveDescriptionError,
                        })
                    : undefined
                }
              />
            </>
          )}
        </View>
      </View>

      {showBadgeRow ? (
        <View style={[styles.badgeRow, { gap: theme.space['1.5'] }]}>
          {showMutedBadge ? (
            <Badge
              testID="live-stage-card-muted"
              label={m.assistantLiveCallMuted}
              tone="neutral"
            />
          ) : null}
          <AssistantLiveActiveMediaBadges
            isMicrophoneActive={liveState.isMicrophoneActive}
            isCameraActive={liveState.isCameraActive}
            isScreenSharing={liveState.isScreenSharing}
            isScreenSharingPending={liveState.isScreenSharingPending}
            locale={locale}
            testIDPrefix="live-stage-card-media"
          />
        </View>
      ) : null}

      {actionError ? (
        <Banner
          testID="live-stage-card-action-error"
          tone="error"
          title={actionError}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusIconBox: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  cameraThumb: {
    width: 38,
    height: 48,
    borderWidth: 1,
    overflow: 'hidden',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
