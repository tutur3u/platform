import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Dialog, Text, useSubmitLock, useTheme } from '../../ui';
import type { AssistantLiveScreenShareError } from './callTypes';

export interface AssistantLiveScreenControlProps {
  /** Account + workspace key; changing it dismisses the privacy prompt and clears local state. */
  scopeKey: string;
  conversationId?: string | null;
  connected: boolean;
  offline?: boolean;
  isMicrophoneActive: boolean;
  isScreenSharing: boolean;
  isScreenSharingPending?: boolean;
  screenSharingSupported?: boolean;
  screenShareRequiresMicrophone?: boolean;
  screenSharingError?: AssistantLiveScreenShareError | null;
  locale?: Locale;
  onStartScreenShare?: () => void | Promise<void>;
  onStopScreenShare?: () => void | Promise<void>;
}

/**
 * In-call screen-sharing control with explicit privacy confirmation before
 * starting and plain-word status feedback while pending or active.
 */
export function AssistantLiveScreenControl({
  scopeKey,
  conversationId = null,
  connected,
  offline = false,
  isMicrophoneActive,
  isScreenSharing,
  isScreenSharingPending = false,
  screenSharingSupported = false,
  screenShareRequiresMicrophone = false,
  screenSharingError = null,
  locale = 'en',
  onStartScreenShare,
  onStopScreenShare,
}: AssistantLiveScreenControlProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localError, setLocalError] =
    useState<AssistantLiveScreenShareError | null>(null);
  const epochRef = useRef(0);
  const startLock = useSubmitLock();
  const stopLock = useSubmitLock();

  useEffect(() => {
    epochRef.current += 1;
    setConfirmOpen(false);
    setLocalError(null);
  }, [scopeKey, conversationId]);

  useEffect(() => {
    if (!connected) {
      setConfirmOpen(false);
    }
  }, [connected]);

  const sharing = isScreenSharing || isScreenSharingPending;
  if (!screenSharingSupported && !sharing) {
    return null;
  }

  const effectiveError = screenSharingError ?? localError;

  const detail = (() => {
    if (effectiveError === 'microphone_required') {
      return m.assistantLiveScreenMicrophoneRequired;
    }
    if (effectiveError === 'connection_required') {
      return m.assistantLiveScreenConnectionRequired;
    }
    if (effectiveError === 'capture_unavailable') {
      return m.assistantLiveScreenUnavailable;
    }
    if (isScreenSharing) {
      return m.assistantLiveScreenActive;
    }
    if (isScreenSharingPending) {
      return m.assistantLiveScreenPending;
    }
    return null;
  })();

  const handlePress = () => {
    if (sharing) {
      if (!onStopScreenShare) return;
      const capturedEpoch = epochRef.current;
      setLocalError(null);
      stopLock.run(async () => {
        try {
          await onStopScreenShare();
        } catch {
          if (epochRef.current !== capturedEpoch) return;
          setLocalError('capture_unavailable');
        }
      });
      return;
    }

    if (offline) return;
    if (!connected) {
      setLocalError('connection_required');
      return;
    }
    if (screenShareRequiresMicrophone && !isMicrophoneActive) {
      setLocalError('microphone_required');
      return;
    }
    if (!onStartScreenShare) return;
    setLocalError(null);
    setConfirmOpen(true);
  };

  const handleConfirmStart = () => {
    setConfirmOpen(false);
    if (offline || !connected || !onStartScreenShare) return;
    if (screenShareRequiresMicrophone && !isMicrophoneActive) {
      setLocalError('microphone_required');
      return;
    }
    const capturedEpoch = epochRef.current;
    setLocalError(null);
    startLock.run(async () => {
      try {
        await onStartScreenShare();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setLocalError('capture_unavailable');
      }
    });
  };

  return (
    <View style={[styles.root, { gap: theme.space['2'] }]}>
      {detail ? (
        <Text
          testID="assistant-live-screen-status"
          variant="body-sm"
          tone={effectiveError ? 'destructive' : 'muted'}
          align="center"
          accessibilityLiveRegion="polite"
        >
          {detail}
        </Text>
      ) : null}

      <Button
        testID="assistant-live-screen-toggle"
        label={sharing ? m.assistantLiveStopScreen : m.assistantLiveShareScreen}
        icon={sharing ? 'stop-circle-outline' : 'share-outline'}
        variant={sharing ? 'destructive' : 'outline'}
        disabled={
          sharing
            ? stopLock.isLocked || !onStopScreenShare
            : startLock.isLocked || offline || !connected || !onStartScreenShare
        }
        onPress={handlePress}
      />

      <Dialog
        testID="assistant-live-screen-privacy-dialog"
        visible={confirmOpen}
        title={m.assistantLiveShareScreen}
        description={m.assistantLiveScreenPrivacy}
        confirmLabel={m.assistantLiveShareScreen}
        cancelLabel={m.commonCancel}
        onConfirm={handleConfirmStart}
        onCancel={() => setConfirmOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    alignItems: 'center',
  },
});
