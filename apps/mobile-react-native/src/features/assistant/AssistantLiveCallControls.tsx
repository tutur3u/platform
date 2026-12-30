import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Banner, useTheme, type IconName, type ScreenStatus } from '../../ui';
import { AssistantLiveActiveMediaBadges } from './AssistantLiveActiveMediaBadges';
import { isLiveConnectionBusy } from './callChatTranscript';
import type {
  AssistantLivePermissions,
  AssistantLiveSurfaceState,
} from './callChatTypes';
import { useLiveScopedActionLock } from './useLiveScopedActionLock';

export interface AssistantLiveCallControlsProps {
  /** Required account + workspace key; retires in-flight attempts when changed. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly screenStatus?: ScreenStatus;
  readonly offline?: boolean;
  readonly locale?: Locale;
  /** Read-only call state owned by the single `useLiveCallMediaLifecycle` controller. */
  readonly state: AssistantLiveSurfaceState;
  readonly permissions?: AssistantLivePermissions;
  readonly onMicrophone?: () => void | Promise<void>;
  readonly onCamera?: () => void | Promise<void>;
  readonly onText?: () => void | Promise<void>;
  readonly onDisconnect?: () => void | Promise<void>;
  readonly testID?: string;
}

interface DockControlButtonProps {
  readonly testID: string;
  readonly label: string;
  readonly icon: IconName;
  readonly toggled?: boolean;
  readonly destructive?: boolean;
  readonly disabled: boolean;
  readonly onPress?: () => void;
}

function DockControlButton({
  testID,
  label,
  icon,
  toggled,
  destructive = false,
  disabled,
  onPress,
}: DockControlButtonProps) {
  const theme = useTheme();
  const isDisabled = disabled || !onPress;

  const palette = (() => {
    if (destructive) {
      return {
        bg: theme.hues.red.calm,
        fg: theme.colors.destructive,
      };
    }
    if (toggled) {
      return {
        bg: theme.colors.primary,
        fg: theme.colors.primaryForeground,
      };
    }
    return {
      bg: 'transparent',
      fg: theme.colors.foreground,
    };
  })();

  return (
    <View style={styles.slot}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{
          disabled: isDisabled,
          ...(toggled !== undefined ? { selected: toggled } : {}),
        }}
        disabled={isDisabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.controlButton,
          {
            minWidth: Math.max(48, theme.mobile.touchTarget),
            minHeight: Math.max(48, theme.mobile.touchTarget),
            borderRadius: theme.radius.control,
            backgroundColor: palette.bg,
            opacity: isDisabled ? 0.45 : pressed ? 0.78 : 1,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={20}
          color={palette.fg}
          accessible={false}
          importantForAccessibility="no"
        />
      </Pressable>
    </View>
  );
}

/**
 * In-shell Live call dock controls matching Flutter `AssistantLiveCallControls`
 * (`assistant_live_call_controls.dart`).
 * Keeps four stable slots (microphone, camera, keyboard, exit/end), states
 * active media in words, locks duplicate taps, and retires stale attempts when
 * the call disconnects, errors, or changes scope/conversation/call.
 */
export function AssistantLiveCallControls({
  scopeKey,
  conversationId = null,
  callId = null,
  screenStatus = 'ready',
  offline = false,
  locale = 'en',
  state,
  permissions,
  onMicrophone,
  onCamera,
  onText,
  onDisconnect,
  testID = 'live-call-controls',
}: AssistantLiveCallControlsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const { actionError, isActionLocked, runAction } = useLiveScopedActionLock({
    scopeKey,
    conversationId,
    callId,
    connectionStatus: state.status,
  });

  if (screenStatus === 'no-permission') {
    return null;
  }

  const canUseLive = permissions?.canUseLive ?? false;
  const canToggleMicrophone = permissions?.canToggleMicrophone ?? false;
  const canToggleCamera = permissions?.canToggleCamera ?? false;
  const canTypeMessage = permissions?.canTypeMessage ?? false;

  const connected = state.status === 'connected';
  const isBusy = isLiveConnectionBusy(state.status);

  // Stopping active media stays allowed regardless of connection, offline, or rights;
  // starting inactive media requires idle/connected, online, and permission.
  const canPressMic =
    Boolean(onMicrophone) &&
    (state.isMicrophoneActive ||
      (!isBusy && !offline && canUseLive && canToggleMicrophone)) &&
    !isActionLocked('microphone', state.isMicrophoneActive);

  const canPressCamera =
    Boolean(onCamera) &&
    (state.isCameraActive ||
      (connected && !offline && canUseLive && canToggleCamera)) &&
    !isActionLocked('camera', state.isCameraActive);

  const canPressKeyboard =
    Boolean(onText) && canTypeMessage && !isActionLocked('keyboard');

  const canPressExit = Boolean(onDisconnect) && !isActionLocked('exit');

  const exitLabel = connected
    ? m.assistantLiveDisconnect
    : isBusy
      ? m.assistantLiveCancelCall
      : m.assistantLiveReturnToChat;

  return (
    <View testID={testID} style={{ gap: theme.space['2'] }}>
      <AssistantLiveActiveMediaBadges
        isMicrophoneActive={state.isMicrophoneActive}
        isCameraActive={state.isCameraActive}
        isScreenSharing={state.isScreenSharing}
        isScreenSharingPending={state.isScreenSharingPending}
        locale={locale}
        centered
        testIDPrefix="live-controls-media"
      />

      {actionError ? (
        <Banner
          testID="live-controls-action-error"
          tone="error"
          title={actionError}
        />
      ) : null}

      <View
        style={[
          styles.dockRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.lg,
            padding: theme.space['1'],
          },
        ]}
      >
        <DockControlButton
          testID="live-control-microphone"
          label={
            state.isMicrophoneActive
              ? m.assistantLiveMute
              : m.assistantLiveListen
          }
          // A crossed-out mic means muted, so only show it in a call.
          icon={
            state.isMicrophoneActive || !connected
              ? 'mic-outline'
              : 'mic-off-outline'
          }
          toggled={state.isMicrophoneActive}
          disabled={!canPressMic}
          onPress={
            canPressMic
              ? () =>
                  runAction(
                    'microphone',
                    onMicrophone,
                    {
                      startingMedia: !state.isMicrophoneActive,
                      errorMessage: m.assistantLiveDescriptionError,
                    },
                    state.isMicrophoneActive
                  )
              : undefined
          }
        />

        <DockControlButton
          testID="live-control-camera"
          label={
            state.isCameraActive
              ? m.assistantLiveHideCamera
              : m.assistantLiveShowCamera
          }
          icon={
            state.isCameraActive ? 'videocam-outline' : 'videocam-off-outline'
          }
          toggled={state.isCameraActive}
          disabled={!canPressCamera}
          onPress={
            canPressCamera
              ? () =>
                  runAction(
                    'camera',
                    onCamera,
                    {
                      startingMedia: !state.isCameraActive,
                      errorMessage: m.assistantLiveDescriptionError,
                    },
                    state.isCameraActive
                  )
              : undefined
          }
        />

        <DockControlButton
          testID="live-control-keyboard"
          label={m.assistantLiveTypeMessage}
          icon="chatbox-outline"
          disabled={!canPressKeyboard}
          onPress={
            canPressKeyboard
              ? () =>
                  runAction('keyboard', onText, {
                    errorMessage: m.assistantLiveDescriptionError,
                  })
              : undefined
          }
        />

        <DockControlButton
          testID="live-control-exit"
          label={exitLabel}
          icon={connected || isBusy ? 'call-outline' : 'close'}
          destructive={connected || isBusy}
          disabled={!canPressExit}
          onPress={
            canPressExit
              ? () =>
                  runAction('exit', onDisconnect, {
                    errorMessage: m.assistantLiveDescriptionError,
                  })
              : undefined
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  slot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlButton: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
