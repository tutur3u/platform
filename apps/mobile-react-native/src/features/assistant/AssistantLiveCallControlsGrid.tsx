import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Text, useSubmitLock, useTheme, type IconName } from '../../ui';
import { needsLiveSettings } from './callTypes';

type CallButtonTone = 'neutral' | 'end';

interface CallCircleButtonProps {
  icon: IconName;
  label: string;
  onPress?: () => void | Promise<void>;
  toggled?: boolean;
  tone?: CallButtonTone;
  diameter?: number;
  disabled?: boolean;
  allowWhileBusy?: boolean;
  testID?: string;
}

function CallCircleButton({
  icon,
  label,
  onPress,
  toggled = false,
  tone = 'neutral',
  diameter = 64,
  disabled = false,
  allowWhileBusy = false,
  testID,
}: CallCircleButtonProps) {
  const theme = useTheme();
  const lock = useSubmitLock({ locked: disabled || !onPress });
  const isDisabled = disabled || !onPress || (!allowWhileBusy && lock.isLocked);

  const palette = (() => {
    if (tone === 'end') {
      return {
        bg: theme.colors.destructive,
        fg: theme.colors.destructiveForeground,
        border: theme.colors.destructive,
      };
    }
    if (toggled) {
      return {
        bg: theme.colors.primary,
        fg: theme.colors.primaryForeground,
        border: theme.colors.primary,
      };
    }
    return {
      bg: theme.colors.surface,
      fg: theme.colors.foreground,
      border: theme.colors.borderStrong,
    };
  })();

  return (
    <View style={[styles.buttonColumn, { width: diameter + 24 }]}>
      <Pressable
        testID={testID}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{
          disabled: isDisabled,
          selected: tone === 'neutral' ? toggled : undefined,
        }}
        onPress={() => {
          if (!onPress) return;
          if (allowWhileBusy) {
            void onPress();
            return;
          }
          lock.run(() => onPress());
        }}
        style={({ pressed }) => [
          styles.circle,
          {
            width: diameter,
            height: diameter,
            minWidth: Math.max(diameter, theme.mobile.touchTarget),
            minHeight: Math.max(diameter, theme.mobile.touchTarget),
            borderRadius: theme.radius.full,
            backgroundColor: palette.bg,
            borderColor: palette.border,
            borderWidth: tone === 'neutral' && !toggled ? 1 : 0,
            opacity: isDisabled ? 0.45 : pressed ? 0.8 : 1,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={Math.round(diameter * 0.4)}
          color={palette.fg}
          accessible={false}
          importantForAccessibility="no"
        />
      </Pressable>
      <Text
        variant="small"
        align="center"
        numberOfLines={2}
        style={{ marginTop: theme.space['2'] }}
      >
        {label}
      </Text>
    </View>
  );
}

export interface AssistantLiveCallControlsGridProps {
  connected: boolean;
  offline?: boolean;
  microphoneOn: boolean;
  cameraOn: boolean;
  captionsOpen: boolean;
  locale?: Locale;
  onMicrophone?: () => void | Promise<void>;
  onCamera?: () => void | Promise<void>;
  onKeyboard?: () => void | Promise<void>;
  onCaptions?: () => void | Promise<void>;
  onEnd?: () => void | Promise<void>;
  onMinimize?: () => void | Promise<void>;
}

/**
 * Phone-style 2x3 Live call controls grid: Mute, Camera, Keyboard on top;
 * Captions, red End button, and Minimize below. Unavailable controls stay in
 * place disabled so the layout does not shift while connecting.
 */
export function AssistantLiveCallControlsGrid({
  connected,
  offline = false,
  microphoneOn,
  cameraOn,
  captionsOpen,
  locale = 'en',
  onMicrophone,
  onCamera,
  onKeyboard,
  onCaptions,
  onEnd,
  onMinimize,
}: AssistantLiveCallControlsGridProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const micDisabled =
    (!microphoneOn && (!connected || offline)) || !onMicrophone;
  const cameraDisabled = (!cameraOn && (!connected || offline)) || !onCamera;
  const keyboardDisabled = !connected || !onKeyboard;

  return (
    <View style={[styles.grid, { gap: theme.space['5'] }]}>
      <View style={styles.row}>
        <CallCircleButton
          testID="assistant-live-call-mic"
          icon={microphoneOn ? 'mic-outline' : 'mic-off-outline'}
          label={m.assistantLiveCallMute}
          toggled={connected && !microphoneOn}
          disabled={micDisabled}
          allowWhileBusy={microphoneOn}
          onPress={onMicrophone}
        />
        <CallCircleButton
          testID="assistant-live-call-camera"
          icon={cameraOn ? 'videocam-outline' : 'videocam-off-outline'}
          label={m.assistantLiveCallCamera}
          toggled={cameraOn}
          disabled={cameraDisabled}
          allowWhileBusy={cameraOn}
          onPress={onCamera}
        />
        <CallCircleButton
          testID="assistant-live-call-keyboard"
          icon="chatbox-outline"
          label={m.assistantLiveCallKeyboard}
          disabled={keyboardDisabled}
          onPress={onKeyboard}
        />
      </View>

      <View style={styles.row}>
        <CallCircleButton
          testID="assistant-live-call-captions-toggle"
          icon="chatbox-ellipses-outline"
          label={m.assistantLiveCallCaptions}
          toggled={captionsOpen}
          disabled={!onCaptions}
          onPress={onCaptions}
        />
        <CallCircleButton
          testID="assistant-live-call-end"
          icon="call-outline"
          label={m.assistantLiveCallEnd}
          tone="end"
          diameter={72}
          disabled={!onEnd}
          onPress={onEnd}
        />
        <CallCircleButton
          testID="assistant-live-call-minimize"
          icon="contract-outline"
          label={m.assistantLiveCallMinimize}
          disabled={!onMinimize}
          onPress={onMinimize}
        />
      </View>
    </View>
  );
}

export interface AssistantLiveCallEndedActionsProps {
  failed: boolean;
  failure?: string | null;
  offline?: boolean;
  blocked?: boolean;
  locale?: Locale;
  onCallAgain?: () => void | Promise<void>;
  onClose?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
}

/**
 * Post-call actions: Close plus Call again / Retry, or Settings when a
 * microphone or camera permission error requires system settings.
 */
export function AssistantLiveCallEndedActions({
  failed,
  failure = null,
  offline = false,
  blocked = false,
  locale = 'en',
  onCallAgain,
  onClose,
  onOpenSettings,
}: AssistantLiveCallEndedActionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const showSettings = failed && needsLiveSettings(failure);

  return (
    <View style={[styles.endedRow, { gap: theme.space['8'] }]}>
      <CallCircleButton
        testID="assistant-live-call-close"
        icon="close"
        label={m.assistantLiveCallClose}
        disabled={!onClose}
        onPress={onClose}
      />

      {showSettings ? (
        <CallCircleButton
          testID="assistant-live-call-settings"
          icon="settings-outline"
          label={m.assistantLiveOpenSettings}
          toggled
          diameter={72}
          disabled={!onOpenSettings}
          onPress={onOpenSettings}
        />
      ) : (
        <CallCircleButton
          testID="assistant-live-call-again"
          icon={failed ? 'refresh-outline' : 'call-outline'}
          label={failed ? m.assistantLiveCallRetry : m.assistantLiveCallAgain}
          toggled
          diameter={72}
          disabled={offline || blocked || !onCallAgain}
          onPress={onCallAgain}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'flex-start',
  },
  endedRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  buttonColumn: {
    alignItems: 'center',
  },
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
