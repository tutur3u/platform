import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Button, Text, useTheme, type TextTone } from '../../ui';
import { AssistantLiveActiveMediaBadges } from './AssistantLiveActiveMediaBadges';
import { isLiveConnectionBusy } from './callChatTranscript';
import type {
  AssistantLiveEligibility,
  AssistantLivePlatform,
  AssistantLiveSurfaceState,
  AssistantLiveUiState,
  AssistantLiveUiTone,
} from './callChatTypes';
import {
  isLiveEligibilityBlocked,
  resolveLiveBlockedCopy,
  resolveLiveUiDetailLabel,
  resolveLiveUiStatusLabel,
} from './callTypes';

export interface AssistantLiveModeStageProps {
  readonly assistantName: string;
  readonly locale: Locale;
  readonly platform: AssistantLivePlatform;
  readonly offline: boolean;
  readonly compact: boolean;
  readonly liveState: AssistantLiveSurfaceState;
  readonly liveUiState: AssistantLiveUiState;
  readonly canUseLive: boolean;
  readonly canToggleMicrophone: boolean;
  readonly blocked: AssistantLiveEligibility | null;
  readonly orbView?: React.ReactNode;
  readonly cameraPreview?: React.ReactNode;
  readonly actionError: string | null;
  readonly startLocked: boolean;
  readonly retryLocked: boolean;
  readonly blockedLocked: boolean;
  readonly onStart?: () => void;
  readonly onRetry?: () => void;
  readonly onShowBlocked?: () => void;
}

function uiToneToTextTone(tone: AssistantLiveUiTone): TextTone {
  switch (tone) {
    case 'neutral':
      return 'muted';
    case 'positive':
      return 'blue';
    case 'warning':
      return 'orange';
    case 'error':
      return 'destructive';
  }
}

/**
 * In-chat Live stage matching Flutter `_LiveCallStage`
 * (`assistant_live_mode_components.dart`).
 */
export function AssistantLiveModeStage({
  assistantName,
  locale,
  platform,
  offline,
  compact,
  liveState,
  liveUiState,
  canUseLive,
  canToggleMicrophone,
  blocked,
  orbView,
  cameraPreview,
  actionError,
  startLocked,
  retryLocked,
  blockedLocked,
  onStart,
  onRetry,
  onShowBlocked,
}: AssistantLiveModeStageProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const connected = liveState.status === 'connected';
  const idle = liveState.status === 'disconnected';
  const isBusy = isLiveConnectionBusy(liveState.status);
  const recovery =
    liveUiState.kind === 'error' ||
    liveUiState.kind === 'reconnecting' ||
    liveUiState.kind === 'permissionDenied';
  const speaking = connected && Boolean(liveState.isAssistantSpeaking);
  const blockedEligibility =
    idle && !recovery && isLiveEligibilityBlocked(blocked) ? blocked : null;
  const blockedCopy = blockedEligibility
    ? resolveLiveBlockedCopy(blockedEligibility, locale, { platform })
    : null;
  const canStart =
    idle &&
    !recovery &&
    blockedEligibility === null &&
    liveUiState.isEligible &&
    canUseLive &&
    canToggleMicrophone &&
    Boolean(onStart);

  const stageStatus = recovery
    ? resolveLiveUiStatusLabel(liveUiState.kind, locale)
    : liveState.hasEnded && idle
      ? m.assistantLiveCallEnded
      : idle
        ? null
        : isBusy
          ? formatMessage(
              m.assistantLiveCallingAssistant,
              { assistantName },
              locale
            )
          : speaking
            ? m.assistantLiveStageAssistantSpeaking
            : liveState.isMicrophoneActive
              ? m.assistantLiveStageYouListening
              : m.assistantLiveStageYouMuted;

  const statusAlreadySaysMicLive =
    stageStatus === m.assistantLiveStageYouListening;

  const detailText = recovery
    ? resolveLiveUiDetailLabel(
        liveUiState,
        liveState.isMicrophoneActive,
        locale,
        platform
      )
    : null;

  const goAwayText =
    liveState.status === 'reconnecting' &&
    liveState.goAwayTimeLeft &&
    liveState.goAwayTimeLeft.length > 0
      ? formatMessage(
          m.assistantLiveReconnectBanner,
          { timeLeft: liveState.goAwayTimeLeft },
          locale
        )
      : null;

  const orbHue =
    liveUiState.kind === 'error'
      ? theme.hues.red
      : isBusy || liveUiState.kind === 'permissionDenied'
        ? theme.hues.orange
        : speaking || liveState.isMicrophoneActive
          ? theme.hues.blue
          : theme.hues.gray;

  const orbSize = compact ? 120 : 164;

  const orbNode = orbView ?? (
    <View
      testID="live-stage-orb"
      style={[
        styles.defaultOrb,
        {
          width: orbSize,
          height: orbSize,
          borderRadius: theme.radius.full,
          backgroundColor: orbHue.calm,
          borderColor: orbHue.fill,
        },
      ]}
    >
      <Ionicons
        name={
          liveUiState.kind === 'error'
            ? 'alert-circle-outline'
            : liveState.isMicrophoneActive
              ? 'mic-outline'
              : 'radio-outline'
        }
        size={40}
        color={orbHue.ink}
        accessible={false}
        importantForAccessibility="no"
      />
    </View>
  );

  return (
    <View
      testID="live-call-stage"
      style={[styles.stage, { gap: theme.space['3'] }]}
    >
      <View style={styles.orbRow}>
        {canStart ? (
          <Pressable
            testID="live-stage-orb-start"
            accessibilityRole="button"
            accessibilityLabel={m.assistantLiveStartTalking}
            accessibilityState={{ disabled: offline || startLocked }}
            disabled={offline || startLocked}
            onPress={onStart}
            style={({ pressed }) => [
              styles.orbPressable,
              {
                opacity: offline || startLocked ? 0.45 : pressed ? 0.82 : 1,
              },
            ]}
          >
            {orbNode}
          </Pressable>
        ) : (
          orbNode
        )}

        {connected && liveState.isCameraActive && cameraPreview ? (
          <View
            testID="live-stage-camera-preview"
            accessible
            accessibilityLabel={m.assistantLiveCameraPreview}
            style={[
              styles.cameraPreview,
              {
                borderRadius: theme.radius.lg,
                borderColor: theme.colors.border,
              },
            ]}
          >
            {cameraPreview}
          </View>
        ) : null}
      </View>

      {stageStatus ? (
        <Text
          testID="live-stage-status"
          variant="heading"
          tone={recovery ? uiToneToTextTone(liveUiState.tone) : 'default'}
          align="center"
          accessibilityLiveRegion="polite"
        >
          {stageStatus}
        </Text>
      ) : null}

      <AssistantLiveActiveMediaBadges
        isMicrophoneActive={liveState.isMicrophoneActive}
        isCameraActive={liveState.isCameraActive}
        isScreenSharing={liveState.isScreenSharing}
        isScreenSharingPending={liveState.isScreenSharingPending}
        omitMicrophoneBadge={statusAlreadySaysMicLive}
        locale={locale}
        centered
        testIDPrefix="live-mode-media"
      />

      {goAwayText ? (
        <Text
          testID="live-stage-goaway"
          variant="body-sm"
          tone="muted"
          align="center"
        >
          {goAwayText}
        </Text>
      ) : null}

      {detailText ? (
        <Text
          testID="live-stage-detail"
          variant="body-sm"
          tone="muted"
          align="center"
        >
          {detailText}
        </Text>
      ) : null}

      {actionError ? (
        <Banner
          testID="live-mode-action-error"
          tone="error"
          title={actionError}
        />
      ) : null}

      {recovery && onRetry ? (
        <Button
          testID="live-stage-retry"
          label={m.assistantLiveRetryAction}
          variant="outline"
          disabled={offline || retryLocked}
          onPress={onRetry}
        />
      ) : null}

      {blockedCopy ? (
        <View style={[styles.blockedBox, { gap: theme.space['3'] }]}>
          <View
            testID="live-stage-locked"
            accessible
            accessibilityLabel={formatMessage(
              m.assistantLiveBlockedLockedLabel,
              { reason: blockedCopy.shortReason },
              locale
            )}
            style={[styles.lockedRow, { gap: theme.space['1.5'] }]}
          >
            <Ionicons
              name="lock-closed-outline"
              size={16}
              color={theme.colors.mutedForeground}
              accessible={false}
              importantForAccessibility="no"
            />
            <Text variant="small" tone="muted" align="center">
              {blockedCopy.shortReason}
            </Text>
          </View>
          {onShowBlocked ? (
            <Button
              testID="live-stage-see-why"
              label={m.assistantLiveBlockedSeeWhy}
              variant="outline"
              disabled={blockedLocked}
              onPress={onShowBlocked}
            />
          ) : null}
        </View>
      ) : null}

      {canStart ? (
        <Button
          testID="live-stage-start"
          label={m.assistantLiveStartTalking}
          icon="mic-outline"
          variant="primary"
          disabled={offline || startLocked}
          onPress={onStart}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    alignItems: 'center',
  },
  orbRow: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  orbPressable: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 48,
    minHeight: 48,
  },
  defaultOrb: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraPreview: {
    position: 'absolute',
    right: 0,
    top: 0,
    width: 64,
    height: 80,
    borderWidth: 1,
    overflow: 'hidden',
  },
  blockedBox: {
    alignItems: 'center',
  },
  lockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
