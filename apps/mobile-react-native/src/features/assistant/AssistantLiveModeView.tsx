import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantLiveModeStage } from './AssistantLiveModeStage';
import { AssistantLiveScreenControl } from './AssistantLiveScreenControl';
import { AssistantLiveTranscriptSection } from './AssistantLiveTranscriptSection';
import {
  hasLiveTranscriptContent,
  isLiveConnectionBusy,
} from './callChatTranscript';
import type {
  AssistantLiveCompletedTurn,
  AssistantLiveEligibility,
  AssistantLiveHistoryMessage,
  AssistantLiveOpenUrlHandler,
  AssistantLivePermissions,
  AssistantLivePlatform,
  AssistantLiveSurfaceState,
  AssistantLiveTranscriptPart,
  AssistantLiveUiState,
} from './callChatTypes';
import { resolveCurrentLivePlatform } from './callTypes';
import { useLiveScopedActionLock } from './useLiveScopedActionLock';

export interface AssistantLiveModeViewProps {
  /** Required account + workspace key; changing it resets local state and isolates transcripts. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly screenStatus?: ScreenStatus;
  readonly offline?: boolean;
  readonly errorBanner?: string | null;
  readonly errorDescription?: string;
  readonly locale?: Locale;
  readonly platform?: AssistantLivePlatform;
  readonly assistantName?: string;
  /** Read-only call state owned by the single `useLiveCallMediaLifecycle` controller. */
  readonly liveState: AssistantLiveSurfaceState;
  readonly liveUiState: AssistantLiveUiState;
  readonly permissions?: AssistantLivePermissions;
  /** Server refusal for the billed workspace; hides Start and offers See why. */
  readonly blocked?: AssistantLiveEligibility | null;
  /** Optional injected voice-reactive orb visualization. */
  readonly orbView?: React.ReactNode;
  /** Optional injected native camera preview view. */
  readonly cameraPreview?: React.ReactNode;
  readonly chatScopeKey: string | null;
  readonly chatConversationId: string | null;
  readonly liveScopeKey: string | null;
  readonly liveConversationId: string | null;
  readonly liveCallId?: string | null;
  readonly historyMessages?: readonly AssistantLiveHistoryMessage[];
  readonly completedTurns?: readonly AssistantLiveCompletedTurn[];
  readonly userDraft?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantDraft?: string | null;
  readonly assistantTranscript?: string | null;
  readonly assistantParts?: readonly AssistantLiveTranscriptPart[];
  readonly onRetry?: () => void | Promise<void>;
  readonly onToggleMicrophone?: () => void | Promise<void>;
  readonly onStartScreenShare?: () => void | Promise<void>;
  readonly onStopScreenShare?: () => void | Promise<void>;
  /** Reopens the full-screen call without ending or restarting the active call. */
  readonly onReturnToCall?: () => void | Promise<void>;
  readonly onShowBlocked?: () => void | Promise<void>;
  readonly onOpenUrl?: AssistantLiveOpenUrlHandler;
  readonly testID?: string;
}

/**
 * In-chat Live mode surface matching Flutter `AssistantLiveModeView`
 * (`assistant_live_mode_view.dart` + `assistant_live_mode_components.dart`).
 * Renders the single call's state and forwards taps through props without
 * owning or tearing down media on view switches.
 */
export function AssistantLiveModeView({
  scopeKey,
  conversationId = null,
  callId = null,
  screenStatus = 'ready',
  offline = false,
  errorBanner = null,
  errorDescription,
  locale = 'en',
  platform,
  assistantName = 'Mira',
  liveState,
  liveUiState,
  permissions,
  blocked = null,
  orbView,
  cameraPreview,
  chatScopeKey,
  chatConversationId,
  liveScopeKey,
  liveConversationId,
  liveCallId,
  historyMessages = [],
  completedTurns = [],
  userDraft = null,
  userTranscript = null,
  assistantDraft = null,
  assistantTranscript = null,
  assistantParts = [],
  onRetry,
  onToggleMicrophone,
  onStartScreenShare,
  onStopScreenShare,
  onReturnToCall,
  onShowBlocked,
  onOpenUrl,
  testID = 'live-mode-view',
}: AssistantLiveModeViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const resolvedPlatform = platform ?? resolveCurrentLivePlatform();
  const resolvedName = assistantName.trim() || m.assistantLiveTitle;

  const canUseLive = permissions?.canUseLive ?? false;
  const canToggleMicrophone = permissions?.canToggleMicrophone ?? false;
  const canShareScreen = permissions?.canShareScreen ?? false;

  const { actionError, isActionLocked, runAction } = useLiveScopedActionLock({
    scopeKey,
    conversationId,
    callId,
    connectionStatus: liveState.status,
  });

  const hasTranscript = useMemo(
    () =>
      hasLiveTranscriptContent({
        scopeKey,
        conversationId,
        callId,
        chatScopeKey,
        chatConversationId,
        liveScopeKey,
        liveConversationId,
        liveCallId,
        historyMessages,
        completedTurns,
        userDraft,
        userTranscript,
        assistantDraft,
        assistantTranscript,
        assistantParts,
      }),
    [
      assistantDraft,
      assistantParts,
      assistantTranscript,
      callId,
      chatConversationId,
      chatScopeKey,
      completedTurns,
      conversationId,
      historyMessages,
      liveCallId,
      liveConversationId,
      liveScopeKey,
      scopeKey,
      userDraft,
      userTranscript,
    ]
  );

  if (screenStatus === 'no-permission') {
    return (
      <View
        testID={testID}
        style={[styles.flex, { paddingHorizontal: theme.mobile.gutter }]}
      >
        <Text
          testID="live-mode-general-title"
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

  const connected = liveState.status === 'connected';
  const isBusy = isLiveConnectionBusy(liveState.status);
  const isScreenActive =
    liveState.isScreenSharing || Boolean(liveState.isScreenSharingPending);
  const showReturnToCall = Boolean(onReturnToCall) && (isBusy || connected);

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
      <ScrollView
        testID="live-conversation-scroll"
        contentContainerStyle={[
          styles.scrollContent,
          hasTranscript ? styles.alignTop : styles.alignCenter,
          {
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['5'],
            gap: theme.space['4'],
          },
        ]}
      >
        <View style={[styles.column, { gap: theme.space['4'] }]}>
          {showReturnToCall && onReturnToCall ? (
            <Button
              testID="live-return-to-call"
              label={m.assistantLiveCallReturn}
              icon="call-outline"
              variant="secondary"
              disabled={isActionLocked('return')}
              onPress={() =>
                runAction('return', onReturnToCall, {
                  errorMessage: m.assistantLiveDescriptionError,
                })
              }
            />
          ) : null}

          <AssistantLiveModeStage
            assistantName={resolvedName}
            locale={locale}
            platform={resolvedPlatform}
            offline={offline}
            compact={hasTranscript}
            liveState={liveState}
            liveUiState={liveUiState}
            canUseLive={canUseLive}
            canToggleMicrophone={canToggleMicrophone}
            blocked={blocked}
            orbView={orbView}
            cameraPreview={cameraPreview}
            actionError={actionError}
            startLocked={isActionLocked('start')}
            retryLocked={isActionLocked('retry')}
            blockedLocked={isActionLocked('blocked')}
            onStart={
              onToggleMicrophone
                ? () =>
                    runAction('start', onToggleMicrophone, {
                      startingMedia: true,
                      errorMessage: m.assistantLiveDescriptionError,
                    })
                : undefined
            }
            onRetry={
              onRetry
                ? () =>
                    runAction('retry', onRetry, {
                      errorMessage: m.assistantLiveDescriptionError,
                    })
                : undefined
            }
            onShowBlocked={
              onShowBlocked
                ? () =>
                    runAction('blocked', onShowBlocked, {
                      errorMessage: m.assistantLiveDescriptionError,
                    })
                : undefined
            }
          />

          {isScreenActive ||
          (connected &&
            liveState.screenSharingSupported &&
            canUseLive &&
            canShareScreen) ? (
            <AssistantLiveScreenControl
              scopeKey={scopeKey}
              conversationId={conversationId}
              connected={connected}
              offline={offline}
              isMicrophoneActive={liveState.isMicrophoneActive}
              isScreenSharing={liveState.isScreenSharing}
              isScreenSharingPending={liveState.isScreenSharingPending}
              screenSharingSupported={liveState.screenSharingSupported}
              screenShareRequiresMicrophone={
                liveState.screenShareRequiresMicrophone
              }
              screenSharingError={liveState.screenSharingError}
              locale={locale}
              onStartScreenShare={
                canUseLive && canShareScreen ? onStartScreenShare : undefined
              }
              onStopScreenShare={onStopScreenShare}
            />
          ) : null}

          {hasTranscript ? (
            <AssistantLiveTranscriptSection
              testID="live-retained-transcript"
              scopeKey={scopeKey}
              conversationId={conversationId}
              callId={callId}
              screenStatus={screenStatus}
              assistantName={resolvedName}
              locale={locale}
              chatScopeKey={chatScopeKey}
              chatConversationId={chatConversationId}
              liveScopeKey={liveScopeKey}
              liveConversationId={liveConversationId}
              liveCallId={liveCallId}
              historyMessages={historyMessages}
              completedTurns={completedTurns}
              userDraft={userDraft}
              userTranscript={userTranscript}
              assistantDraft={assistantDraft}
              assistantTranscript={assistantTranscript}
              assistantParts={assistantParts}
              onOpenUrl={onOpenUrl}
            />
          ) : null}
        </View>
      </ScrollView>
    </ScreenStateGate>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  alignCenter: {
    justifyContent: 'center',
  },
  alignTop: {
    justifyContent: 'flex-start',
  },
  column: {
    width: '100%',
    alignItems: 'stretch',
  },
});
