import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, IconButton, Text, useSubmitLock, useTheme } from '../../ui';
import type { AssistantVoiceCaptureViewState } from './chatTypes';

/** Maximum voice clip duration matching Flutter `assistant_voice_capture_cubit.dart` (120s). */
export const ASSISTANT_VOICE_MAX_SECONDS = 120;

export function formatVoiceDuration(seconds: number): string {
  const safe =
    Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export interface AssistantInlineVoiceBarProps {
  /** Required account + workspace key; changing it resets lock epoch and cancels stale actions. */
  scopeKey: string;
  conversationId?: string | null;
  state: AssistantVoiceCaptureViewState;
  locale?: Locale;
  offline?: boolean;
  onCancel: () => void | Promise<void>;
  onPause: () => void | Promise<void>;
  onResume: () => void | Promise<void>;
  onRestart: () => void | Promise<void>;
  onAttach: () => void | Promise<void>;
  onSendNow: () => void | Promise<void>;
  testID?: string;
}

/**
 * Matches Flutter `AssistantInlineVoiceControls` + `AssistantComposerPrimaryAction` voice states:
 * - Recording: Cancel, live level bars + M:SS timer, Pause
 * - Paused: Cancel, Record again (retake), level bars + M:SS timer, Attach recording,
 *   Resume (disabled at >= 120s), and Send now (locked against double tap).
 * Native audio recording is owned by the host; this component exposes UI state and callbacks only.
 */
export function AssistantInlineVoiceBar({
  scopeKey,
  conversationId = null,
  state,
  locale = 'en',
  offline = false,
  onCancel,
  onPause,
  onResume,
  onRestart,
  onAttach,
  onSendNow,
  testID = 'assistant-inline-voice-bar',
}: AssistantInlineVoiceBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const submitLock = useSubmitLock();
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
  }, [scopeKey, conversationId]);

  const isVisible = state.status !== 'idle';
  const isRecording = state.status === 'recording';
  const isPaused = state.status === 'paused';
  const isBusy =
    state.status === 'starting' ||
    state.status === 'finishing' ||
    submitLock.isLocked;

  const errorBannerText =
    state.error === 'permission'
      ? m.voicePermission
      : state.error === 'recording'
        ? m.voiceRecordingError
        : null;

  if (!isVisible && !errorBannerText) return null;

  const runGuarded = (action: () => void | Promise<void>) => {
    const captured = epochRef.current;
    submitLock.run(async () => {
      if (epochRef.current !== captured) return;
      await action();
    });
  };

  const bars = state.levels.slice(-24);

  return (
    <View testID={testID} style={{ gap: theme.space['2'] }}>
      {errorBannerText ? (
        <Banner
          testID="assistant-voice-error"
          title={errorBannerText}
          tone="error"
        />
      ) : null}

      {isVisible ? (
        <View
          accessibilityLabel={isPaused ? m.voicePaused : m.voiceRecording}
          style={[
            styles.bar,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.lg,
              paddingHorizontal: theme.space['2'],
              paddingVertical: theme.space['1'],
              gap: theme.space['1'],
            },
          ]}
        >
          <IconButton
            testID="assistant-voice-cancel"
            icon="close"
            accessibilityLabel={m.assistantCancelAction}
            onPress={() => {
              void Promise.resolve(onCancel()).catch(() => undefined);
            }}
          />

          {isPaused ? (
            <IconButton
              testID="assistant-voice-restart"
              icon="refresh-outline"
              accessibilityLabel={m.voiceRetake}
              disabled={isBusy}
              onPress={() => runGuarded(onRestart)}
            />
          ) : null}

          <View
            testID="assistant-voice-waveform"
            style={[styles.meterRow, { gap: 2 }]}
            accessible
            accessibilityLabel={`${isPaused ? m.voicePaused : m.voiceRecording} ${formatVoiceDuration(state.seconds)}`}
          >
            <View style={styles.barsWrap}>
              {(bars.length > 0 ? bars : [0.15, 0.25, 0.15]).map(
                (rawLevel, index) => {
                  const clamped = Number.isFinite(rawLevel)
                    ? Math.max(0.08, Math.min(1, rawLevel))
                    : 0.08;
                  return (
                    <View
                      key={index}
                      style={[
                        styles.barLine,
                        {
                          height: Math.round(4 + clamped * 24),
                          backgroundColor: theme.colors.primary,
                        },
                      ]}
                    />
                  );
                }
              )}
            </View>
            <Text testID="assistant-voice-timer" variant="small" tone="muted">
              {formatVoiceDuration(state.seconds)}
            </Text>
          </View>

          {isPaused ? (
            <IconButton
              testID="assistant-voice-attach"
              icon="attach-outline"
              accessibilityLabel={m.voiceAttach}
              disabled={isBusy || offline}
              onPress={() => runGuarded(onAttach)}
            />
          ) : null}

          {isPaused ? (
            <IconButton
              testID="assistant-voice-resume"
              icon="mic-outline"
              accessibilityLabel={m.voiceResume}
              disabled={isBusy || state.seconds >= ASSISTANT_VOICE_MAX_SECONDS}
              onPress={() => runGuarded(onResume)}
            />
          ) : (
            <IconButton
              testID="assistant-voice-pause"
              icon="pause"
              variant="primary"
              accessibilityLabel={m.voicePause}
              disabled={isBusy || !isRecording}
              onPress={() => runGuarded(onPause)}
            />
          )}

          {isPaused ? (
            <IconButton
              testID="assistant-voice-send"
              icon="send"
              variant="primary"
              accessibilityLabel={m.voiceSendNow}
              disabled={isBusy || offline}
              onPress={() => runGuarded(onSendNow)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    minHeight: 52,
  },
  meterRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  barsWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    height: 32,
  },
  barLine: {
    width: 3,
    borderRadius: 2,
  },
});
