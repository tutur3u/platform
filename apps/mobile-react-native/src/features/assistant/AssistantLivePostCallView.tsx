import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantLiveActiveMediaBadges } from './AssistantLiveActiveMediaBadges';
import type { AssistantLivePermissions } from './callChatTypes';
import { useLiveScopedActionLock } from './useLiveScopedActionLock';

export interface AssistantLivePostCallViewProps {
  /** Required account + workspace key; changing it closes any open transcript and retires locks. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly screenStatus?: ScreenStatus;
  readonly offline?: boolean;
  readonly errorBanner?: string | null;
  readonly errorDescription?: string;
  readonly locale?: Locale;
  readonly permissions?: AssistantLivePermissions;
  /** Disables Call again when the server refused Live for the billed workspace. */
  readonly blocked?: boolean;
  /** Optional read-only media flags; if any track is still active, states so in words. */
  readonly isMicrophoneActive?: boolean;
  readonly isCameraActive?: boolean;
  readonly isScreenSharing?: boolean;
  readonly isScreenSharingPending?: boolean;
  /** Explicit user-tap action to call again; never invoked automatically. */
  readonly onCall?: () => void | Promise<void>;
  readonly onRetry?: () => void | Promise<void>;
  /** Retained transcript view rendered only when the user taps View transcript. */
  readonly transcript?: React.ReactNode;
  readonly hasTranscript?: boolean;
  readonly testID?: string;
}

/**
 * Post-call inline surface matching Flutter `AssistantLivePostCallView`
 * (`assistant_live_post_call_view.dart`).
 * Keeps Live selected after a call ends, leaves calling again as an explicit
 * user tap, and toggles the retained transcript while fencing state by
 * `scopeKey`, `conversationId`, and `callId`.
 */
export function AssistantLivePostCallView({
  scopeKey,
  conversationId = null,
  callId = null,
  screenStatus = 'ready',
  offline = false,
  errorBanner = null,
  errorDescription,
  locale = 'en',
  permissions,
  blocked = false,
  isMicrophoneActive = false,
  isCameraActive = false,
  isScreenSharing = false,
  isScreenSharingPending = false,
  onCall,
  onRetry,
  transcript,
  hasTranscript = Boolean(transcript),
  testID = 'live-post-call-view',
}: AssistantLivePostCallViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = screenStatus === 'no-permission';
  const canUseLive = permissions?.canUseLive ?? false;

  const [showTranscript, setShowTranscript] = useState(false);

  const { actionError, isActionLocked, runAction } = useLiveScopedActionLock({
    scopeKey,
    conversationId,
    callId,
  });

  useEffect(() => {
    setShowTranscript(false);
  }, [callId, conversationId, scopeKey]);

  useEffect(() => {
    if (isNoPermission) {
      setShowTranscript(false);
    }
  }, [isNoPermission]);

  if (isNoPermission) {
    return (
      <View
        testID={testID}
        style={[styles.flex, { paddingHorizontal: theme.mobile.gutter }]}
      >
        <Text
          testID="live-post-call-general-title"
          variant="title"
          accessibilityRole="header"
          style={{ paddingTop: theme.space['3'] }}
        >
          {m.navAssistant}
        </Text>
        <ScreenStateGate
          status="no-permission"
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.assistantLiveNoMessagesTitle,
            errorTitle: m.assistantLiveCallFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.assistantLiveFailureOffline,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View />
        </ScreenStateGate>
      </View>
    );
  }

  const callDisabled =
    offline || blocked || !canUseLive || !onCall || isActionLocked('callAgain');

  const actions = (
    <View style={[styles.actionsRow, { gap: theme.space['3'] }]}>
      <Button
        testID="live-post-call-again"
        label={m.assistantLiveCallAgain}
        icon="call-outline"
        variant="primary"
        disabled={callDisabled}
        onPress={
          callDisabled
            ? undefined
            : () =>
                runAction('callAgain', onCall, {
                  errorMessage: m.assistantLiveFailureUnknown,
                })
        }
      />
      <Button
        testID="live-post-call-toggle-transcript"
        label={m.assistantLiveViewTranscript}
        icon={showTranscript ? 'close' : 'document-text-outline'}
        variant="outline"
        onPress={() => setShowTranscript((open) => !open)}
      />
    </View>
  );

  return (
    <ScreenStateGate
      status={screenStatus}
      offline={offline}
      hasSavedContent={screenStatus === 'ready' || hasTranscript}
      errorBanner={errorBanner}
      emptyIcon="mic-outline"
      onRetry={
        onRetry
          ? () =>
              runAction('retry', onRetry, {
                errorMessage: m.assistantLiveDescriptionError,
              })
          : undefined
      }
      labels={{
        loading: m.commonLoading,
        emptyTitle: m.assistantLiveNoMessagesTitle,
        emptyDescription: m.assistantLiveNoMessagesBody,
        errorTitle: m.assistantLiveCallFailed,
        errorDescription: errorDescription ?? m.assistantLiveDescriptionError,
        retryLabel: m.commonRetry,
        offlineTitle: m.screenOfflineTitle,
        offlineDescription: m.assistantLiveFailureOffline,
        noPermissionTitle: m.screenNoPermissionTitle,
        noPermissionDescription: m.screenNoPermissionDescription,
      }}
    >
      {showTranscript ? (
        <View
          testID={testID}
          style={[
            styles.flex,
            {
              padding: theme.space['4'],
              gap: theme.space['4'],
            },
          ]}
        >
          {actions}
          <AssistantLiveActiveMediaBadges
            isMicrophoneActive={isMicrophoneActive}
            isCameraActive={isCameraActive}
            isScreenSharing={isScreenSharing}
            isScreenSharingPending={isScreenSharingPending}
            locale={locale}
            centered
            testIDPrefix="live-post-call-media"
          />
          {actionError ? (
            <Banner
              testID="live-post-call-action-error"
              tone="error"
              title={actionError}
            />
          ) : null}
          <ScrollView
            testID="live-post-call-transcript"
            style={styles.flex}
            contentContainerStyle={{ gap: theme.space['3'] }}
          >
            {transcript ?? (
              <Text variant="body-sm" tone="muted" align="center">
                {m.assistantLiveNoMessagesTitle}
              </Text>
            )}
          </ScrollView>
        </View>
      ) : (
        <ScrollView
          testID={testID}
          contentContainerStyle={[
            styles.centeredScroll,
            {
              padding: theme.space['6'],
              gap: theme.space['5'],
            },
          ]}
        >
          <Text
            testID="live-post-call-heading"
            variant="title"
            align="center"
            accessibilityRole="header"
          >
            {m.assistantLiveCallEnded}
          </Text>
          <AssistantLiveActiveMediaBadges
            isMicrophoneActive={isMicrophoneActive}
            isCameraActive={isCameraActive}
            isScreenSharing={isScreenSharing}
            isScreenSharingPending={isScreenSharingPending}
            locale={locale}
            centered
            testIDPrefix="live-post-call-media"
          />
          {actionError ? (
            <Banner
              testID="live-post-call-action-error"
              tone="error"
              title={actionError}
            />
          ) : null}
          {actions}
        </ScrollView>
      )}
    </ScreenStateGate>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centeredScroll: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
