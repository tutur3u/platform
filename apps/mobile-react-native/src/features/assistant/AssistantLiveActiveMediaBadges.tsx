import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, useTheme } from '../../ui';

export interface AssistantLiveActiveMediaBadgesProps {
  readonly isMicrophoneActive: boolean;
  readonly isCameraActive: boolean;
  readonly isScreenSharing: boolean;
  readonly isScreenSharingPending?: boolean;
  /** Allows omitting the mic badge when an adjacent status line already reads the exact mic-live string. */
  readonly omitMicrophoneBadge?: boolean;
  readonly locale?: Locale;
  readonly centered?: boolean;
  readonly testIDPrefix?: string;
}

/**
 * Renders plain-word status badges for every active Live media track
 * (microphone, camera, screen sharing) so active capture is never conveyed by
 * color or icon alone.
 */
export function AssistantLiveActiveMediaBadges({
  isMicrophoneActive,
  isCameraActive,
  isScreenSharing,
  isScreenSharingPending = false,
  omitMicrophoneBadge = false,
  locale = 'en',
  centered = false,
  testIDPrefix = 'live-media-indicator',
}: AssistantLiveActiveMediaBadgesProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const showMic = isMicrophoneActive && !omitMicrophoneBadge;
  const showScreen = isScreenSharing || isScreenSharingPending;
  if (!showMic && !isCameraActive && !showScreen) {
    return null;
  }

  return (
    <View
      testID={`${testIDPrefix}-row`}
      accessibilityLiveRegion="polite"
      style={[
        styles.row,
        centered ? styles.centered : undefined,
        { gap: theme.space['1.5'] },
      ]}
    >
      {showMic ? (
        <Badge
          testID={`${testIDPrefix}-mic`}
          label={m.assistantLiveStageYouListening}
          tone="green"
        />
      ) : null}
      {isCameraActive ? (
        <Badge
          testID={`${testIDPrefix}-camera`}
          label={m.assistantLiveCameraPreview}
          tone="blue"
        />
      ) : null}
      {isScreenSharing ? (
        <Badge
          testID={`${testIDPrefix}-screen`}
          label={m.assistantLiveScreenActive}
          tone="orange"
        />
      ) : isScreenSharingPending ? (
        <Badge
          testID={`${testIDPrefix}-screen-pending`}
          label={m.assistantLiveScreenPending}
          tone="orange"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  centered: {
    justifyContent: 'center',
  },
});
