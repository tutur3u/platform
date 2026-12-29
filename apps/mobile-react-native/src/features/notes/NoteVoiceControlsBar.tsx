import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  IconButton,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  NOTE_VOICE_MAX_SECONDS,
  buildNotePartScopeId,
  formatVoiceDuration,
  type NoteVoiceCaptureState,
} from './partsTypes';

export interface NoteVoiceControlsBarProps {
  /** Required account and workspace scope; resets transient lock state on change. */
  scopeKey: string;
  /** Optional current note id; resets state when the note changes. */
  noteId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  capture: NoteVoiceCaptureState;
  hasExistingJob?: boolean;
  canUseVoice?: boolean;
  canSendAudio?: boolean;
  busy?: boolean;
  offline?: boolean;
  locale?: Locale;
  /** Explicit user callbacks; none of these are ever invoked automatically. */
  onStartRecording?: () => void | Promise<void>;
  onPauseRecording?: () => void | Promise<void>;
  onResumeRecording?: () => void | Promise<void>;
  onRetakeRecording?: () => void | Promise<void>;
  onCancelRecording?: () => void | Promise<void>;
  onPlayAudio?: () => void | Promise<void>;
  onPauseAudio?: () => void | Promise<void>;
  onSendAudio?: () => void | Promise<void>;
  onActionError?: (error: unknown) => void;
}

export function NoteVoiceControlsBar(props: NoteVoiceControlsBarProps) {
  if (props.locked) {
    return null;
  }

  return (
    <NoteVoiceControlsBarBody
      key={buildNotePartScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteVoiceControlsBarBody({
  capture,
  hasExistingJob = false,
  canUseVoice = false,
  canSendAudio = false,
  busy = false,
  offline = false,
  locale = 'en',
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onRetakeRecording,
  onCancelRecording,
  onPlayAudio,
  onPauseAudio,
  onSendAudio,
  onActionError,
}: NoteVoiceControlsBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const actionLock = useSubmitLock({
    locked: busy,
    onError: onActionError,
  });

  if (!canUseVoice) {
    return null;
  }

  const isVisibleCapture = capture.status !== 'idle';
  const isCaptureBusy =
    capture.status === 'starting' || capture.status === 'finishing';
  const isPaused = capture.status === 'paused';
  const isRecording = capture.status === 'recording';
  const controlsDisabled = actionLock.isLocked || isCaptureBusy;
  const maxReached = capture.seconds >= NOTE_VOICE_MAX_SECONDS;
  const levels = capture.levels ?? [];

  const canPlayPreview = Boolean(
    (isPaused || capture.hasRecording) &&
    (capture.isPlaying ? onPauseAudio : onPlayAudio)
  );
  const canTriggerSend = Boolean(
    onSendAudio &&
    !offline &&
    !controlsDisabled &&
    (isPaused || canSendAudio || capture.hasRecording)
  );

  return (
    <View testID="note-voice-controls-bar" style={{ gap: theme.space['2'] }}>
      {capture.error ? (
        <Banner
          testID="note-voice-capture-error"
          tone="error"
          title={
            capture.error === 'permission'
              ? m.notesVoicePermission
              : m.notesVoiceRecordingError
          }
        />
      ) : null}

      {isVisibleCapture ? (
        <Card testID="note-voice-capture-active">
          <View style={{ gap: theme.space['3'] }}>
            <View
              style={styles.controlsRow}
              accessibilityLabel={isPaused ? m.voicePaused : m.voiceRecording}
            >
              {onCancelRecording ? (
                <IconButton
                  testID="note-voice-cancel-recording"
                  icon="close"
                  accessibilityLabel={m.commonCancel}
                  disabled={controlsDisabled}
                  onPress={() => actionLock.run(() => onCancelRecording())}
                />
              ) : null}

              {isPaused && onRetakeRecording ? (
                <IconButton
                  testID="note-voice-retake-recording"
                  icon="refresh"
                  accessibilityLabel={m.voiceRetake}
                  disabled={controlsDisabled}
                  onPress={() => actionLock.run(() => onRetakeRecording())}
                />
              ) : null}

              <View
                testID="note-voice-waveform"
                style={[styles.waveform, { gap: theme.space['1'] }]}
                accessible={false}
              >
                {(levels.length > 0
                  ? levels.slice(-16)
                  : [0.15, 0.15, 0.15, 0.15]
                ).map((level, index) => {
                  const clamped = Number.isFinite(level)
                    ? Math.max(0, Math.min(1, level))
                    : 0;
                  const barHeight = Math.round(4 + clamped * 24);
                  return (
                    <View
                      key={index}
                      style={{
                        width: 3,
                        height: barHeight,
                        borderRadius: theme.radius.full,
                        backgroundColor: theme.colors.primary,
                      }}
                    />
                  );
                })}
              </View>

              <Text testID="note-voice-duration" variant="numeric" tone="muted">
                {formatVoiceDuration(capture.seconds)}
              </Text>

              {isPaused && onResumeRecording ? (
                <IconButton
                  testID="note-voice-resume-recording"
                  icon="mic-outline"
                  accessibilityLabel={m.voiceResume}
                  disabled={controlsDisabled || maxReached}
                  onPress={() => actionLock.run(() => onResumeRecording())}
                />
              ) : isRecording && onPauseRecording ? (
                <IconButton
                  testID="note-voice-pause-recording"
                  icon="pause"
                  accessibilityLabel={m.voicePause}
                  disabled={controlsDisabled}
                  onPress={() => actionLock.run(() => onPauseRecording())}
                />
              ) : null}

              {canPlayPreview ? (
                <IconButton
                  testID="note-voice-play-toggle"
                  icon={
                    capture.isPlaying
                      ? 'pause-circle-outline'
                      : 'play-circle-outline'
                  }
                  accessibilityLabel={
                    capture.isPlaying
                      ? m.notesVoicePauseAudio
                      : m.notesVoicePlayAudio
                  }
                  disabled={controlsDisabled}
                  onPress={() => {
                    const handler = capture.isPlaying
                      ? onPauseAudio
                      : onPlayAudio;
                    if (handler) actionLock.run(() => handler());
                  }}
                />
              ) : null}
            </View>

            {onSendAudio ? (
              <View style={{ gap: theme.space['1.5'] }}>
                <Button
                  testID="note-voice-send-audio"
                  label={m.notesVoiceAnalyze}
                  icon="sparkles-outline"
                  loading={busy}
                  disabled={!canTriggerSend}
                  onPress={() => actionLock.run(() => onSendAudio())}
                  fullWidth
                />
                <Text variant="small" tone="muted">
                  {m.notesVoiceCredits}
                </Text>
              </View>
            ) : null}
          </View>
        </Card>
      ) : (
        <View style={{ gap: theme.space['2'] }}>
          <View style={[styles.idleActions, { gap: theme.space['2'] }]}>
            {onStartRecording ? (
              <Button
                testID="note-voice-start-recording"
                label={hasExistingJob ? m.notesVoiceNew : m.notesVoiceRecord}
                icon="mic-outline"
                variant="outline"
                disabled={controlsDisabled}
                onPress={() => actionLock.run(() => onStartRecording())}
                style={styles.flexButton}
              />
            ) : null}

            {canPlayPreview ? (
              <Button
                testID="note-voice-play-toggle"
                label={
                  capture.isPlaying
                    ? m.notesVoicePauseAudio
                    : m.notesVoicePlayAudio
                }
                icon={capture.isPlaying ? 'pause-outline' : 'play-outline'}
                variant="outline"
                disabled={controlsDisabled}
                onPress={() => {
                  const handler = capture.isPlaying
                    ? onPauseAudio
                    : onPlayAudio;
                  if (handler) actionLock.run(() => handler());
                }}
                style={styles.flexButton}
              />
            ) : null}
          </View>

          {onSendAudio && (canSendAudio || capture.hasRecording) ? (
            <View style={{ gap: theme.space['1.5'] }}>
              <Button
                testID="note-voice-send-audio"
                label={m.notesVoiceAnalyze}
                icon="sparkles-outline"
                loading={busy}
                disabled={!canTriggerSend}
                onPress={() => actionLock.run(() => onSendAudio())}
                fullWidth
              />
              <Text variant="small" tone="muted">
                {m.notesVoiceCredits}
              </Text>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  waveform: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 36,
  },
  idleActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexButton: {
    flex: 1,
  },
});
