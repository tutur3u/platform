import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Text, useTheme } from '../../ui';
import { AssistantLiveCallTimer } from './AssistantLiveCallTimer';
import {
  formatLiveCallDuration,
  resolveLiveErrorMessage,
  type AssistantLiveCallPhase,
  type AssistantLivePlatform,
} from './callTypes';

export interface AssistantLiveCallHeaderProps {
  assistantName: string;
  phase: AssistantLiveCallPhase;
  locale?: Locale;
  platform?: AssistantLivePlatform;
  callStartedAt?: Date | number | null;
  endedDurationMs?: number | null;
  clock?: () => number;
  isMicrophoneActive: boolean;
  isCameraActive: boolean;
  isScreenSharing: boolean;
  isScreenSharingPending: boolean;
  isAssistantSpeaking: boolean;
  failure?: string | null;
  goAwayTimeLeft?: string | null;
  orbView?: React.ReactNode;
}

/**
 * Caller header for the Live call surface: voice orb, assistant name,
 * call timer or phase label, explicit worded indicators for every active
 * media track (mic, camera, screen sharing), and bounded failure copy.
 */
export function AssistantLiveCallHeader({
  assistantName,
  phase,
  locale = 'en',
  platform,
  callStartedAt = null,
  endedDurationMs = null,
  clock = Date.now,
  isMicrophoneActive,
  isCameraActive,
  isScreenSharing,
  isScreenSharingPending,
  isAssistantSpeaking,
  failure = null,
  goAwayTimeLeft = null,
  orbView,
}: AssistantLiveCallHeaderProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isConnected = phase === 'connected';
  const isScreenActive = isScreenSharing || isScreenSharingPending;
  const hasActiveMedia = isMicrophoneActive || isCameraActive || isScreenActive;

  const phaseStatusText = (() => {
    switch (phase) {
      case 'connecting':
        return m.assistantLiveCallConnecting;
      case 'reconnecting':
        return m.assistantLiveCallReconnecting;
      case 'failed':
        return m.assistantLiveCallFailed;
      case 'ended':
        return endedDurationMs !== null && endedDurationMs !== undefined
          ? formatMessage(
              m.assistantLiveCallEndedWithDuration,
              { duration: formatLiveCallDuration(endedDurationMs) },
              locale
            )
          : m.assistantLiveCallEnded;
      case 'connected':
        return m.assistantLiveCallConnected;
    }
  })();

  const orbHue = (() => {
    switch (phase) {
      case 'failed':
        return theme.hues.red;
      case 'connecting':
      case 'reconnecting':
        return theme.hues.orange;
      case 'connected':
        return isAssistantSpeaking || isMicrophoneActive
          ? theme.hues.blue
          : theme.hues.gray;
      case 'ended':
        return theme.hues.gray;
    }
  })();

  return (
    <View style={[styles.headerSection, { gap: theme.space['2'] }]}>
      <View style={styles.orbWrap} accessible={false}>
        {orbView ?? (
          <View
            testID="assistant-live-orb"
            style={[
              styles.defaultOrb,
              {
                backgroundColor: orbHue.calm,
                borderColor: orbHue.fill,
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <Ionicons
              name={
                phase === 'failed'
                  ? 'alert-circle-outline'
                  : isMicrophoneActive
                    ? 'mic-outline'
                    : 'radio-outline'
              }
              size={40}
              color={orbHue.ink}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
        )}
      </View>

      <Text variant="title" align="center" accessibilityRole="header">
        {assistantName}
      </Text>

      <View
        accessibilityLiveRegion={isConnected ? 'none' : 'polite'}
        style={styles.statusRow}
      >
        {isConnected && callStartedAt !== null ? (
          <AssistantLiveCallTimer
            startedAt={callStartedAt}
            locale={locale}
            clock={clock}
          />
        ) : (
          <Text
            testID="assistant-live-call-phase"
            variant="body"
            tone="muted"
            align="center"
          >
            {phaseStatusText}
          </Text>
        )}
      </View>

      {isConnected && isAssistantSpeaking ? (
        <Text
          testID="assistant-live-call-activity"
          variant="ui-sm"
          tone="blue"
          align="center"
        >
          {m.assistantLiveCallSpeaking}
        </Text>
      ) : isConnected && isMicrophoneActive ? (
        <Text
          testID="assistant-live-call-activity"
          variant="ui-sm"
          tone="blue"
          align="center"
        >
          {m.assistantLiveCallListening}
        </Text>
      ) : null}

      {isConnected && !isMicrophoneActive ? (
        <View style={[styles.mutedBlock, { gap: theme.space['1'] }]}>
          <Badge
            testID="assistant-live-call-muted-badge"
            label={m.assistantLiveCallMuted}
            tone="neutral"
          />
          <Text variant="small" tone="muted" align="center">
            {m.assistantLiveStageYouMuted}
          </Text>
        </View>
      ) : null}

      {hasActiveMedia ? (
        <View
          testID="assistant-live-active-media-indicators"
          style={[styles.mediaBadges, { gap: theme.space['2'] }]}
        >
          {isMicrophoneActive ? (
            <Badge
              testID="assistant-live-indicator-mic"
              label={m.assistantLiveStageYouListening}
              tone="green"
            />
          ) : null}
          {isCameraActive ? (
            <Badge
              testID="assistant-live-indicator-camera"
              label={m.assistantLiveCameraPreview}
              tone="blue"
            />
          ) : null}
          {isScreenSharing ? (
            <Badge
              testID="assistant-live-indicator-screen"
              label={m.assistantLiveScreenActive}
              tone="orange"
            />
          ) : isScreenSharingPending ? (
            <Badge
              testID="assistant-live-indicator-screen-pending"
              label={m.assistantLiveScreenPending}
              tone="orange"
            />
          ) : null}
        </View>
      ) : null}

      {phase === 'reconnecting' && goAwayTimeLeft ? (
        <Text
          testID="assistant-live-goaway"
          variant="body-sm"
          tone="muted"
          align="center"
        >
          {formatMessage(
            m.assistantLiveReconnectBanner,
            { timeLeft: goAwayTimeLeft },
            locale
          )}
        </Text>
      ) : null}

      {(phase === 'failed' || phase === 'reconnecting') &&
      failure &&
      failure.length > 0 ? (
        <Text
          testID="assistant-live-call-error"
          variant="body-sm"
          tone={phase === 'failed' ? 'destructive' : 'muted'}
          align="center"
        >
          {resolveLiveErrorMessage(failure, locale, platform)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerSection: {
    alignItems: 'center',
  },
  orbWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  defaultOrb: {
    width: 112,
    height: 112,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBlock: {
    alignItems: 'center',
  },
  mediaBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
});
