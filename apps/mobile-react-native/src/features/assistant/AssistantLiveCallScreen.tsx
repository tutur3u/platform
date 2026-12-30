import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantLiveBlockedSheet } from './AssistantLiveBlockedSheet';
import { AssistantLiveCallCaptions } from './AssistantLiveCallCaptions';
import {
  AssistantLiveCallControlsGrid,
  AssistantLiveCallEndedActions,
} from './AssistantLiveCallControlsGrid';
import { AssistantLiveCallHeader } from './AssistantLiveCallHeader';
import { AssistantLiveCallInsights } from './AssistantLiveCallInsights';
import { AssistantLiveInfoSheet } from './AssistantLiveInfoSheet';
import { AssistantLiveScreenControl } from './AssistantLiveScreenControl';
import {
  buildLiveCaptions,
  deriveLiveCallPhase,
  isLiveCallPhaseActive,
  isLiveEligibilityBlocked,
  resolveCurrentLivePlatform,
  resolveLiveBlockedCopy,
  type AssistantLiveConnectionStatus,
  type AssistantLiveEligibility,
  type AssistantLiveFailureToken,
  type AssistantLiveInsightCard,
  type AssistantLivePermissionState,
  type AssistantLivePlatform,
  type AssistantLiveScreenShareError,
  type AssistantLiveStartupTimings,
  type AssistantLiveTurnSummary,
  type AssistantLiveUiState,
} from './callTypes';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';
import type { AssistantLiveMediaLifecycle } from './useLiveCallMediaLifecycle';

export interface AssistantLiveCallScreenProps {
  /** Account + workspace key; changing it resets local UI overlays. */
  scopeKey: string;
  /** Active conversation id; changing it resets local UI overlays. */
  conversationId?: string | null;
  /** Single host-owned media lifecycle instance shared across Live surfaces. */
  mediaLifecycle: AssistantLiveMediaLifecycle;
  screenStatus?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  platform?: AssistantLivePlatform;
  assistantName?: string;
  connectionStatus: AssistantLiveConnectionStatus;
  awaitingStart?: boolean;
  callStartedAt?: Date | number | null;
  endedDurationMs?: number | null;
  clock?: () => number;
  isMicrophoneActive?: boolean;
  isCameraActive?: boolean;
  isScreenSharing?: boolean;
  isScreenSharingPending?: boolean;
  screenSharingSupported?: boolean;
  screenShareRequiresMicrophone?: boolean;
  screenSharingError?: AssistantLiveScreenShareError | null;
  isAssistantSpeaking?: boolean;
  microphonePermission?: AssistantLivePermissionState;
  cameraPermission?: AssistantLivePermissionState;
  failure?: AssistantLiveFailureToken | string | null;
  goAwayTimeLeft?: string | null;
  completedTurns?: readonly AssistantLiveTurnSummary[];
  userDraft?: string | null;
  userTranscript?: string | null;
  assistantDraft?: string | null;
  assistantTranscript?: string | null;
  initialCaptionsOpen?: boolean;
  insightCards?: readonly AssistantLiveInsightCard[];
  /** Optional injected voice-reactive orb visualization. */
  orbView?: React.ReactNode;
  /** Optional injected native camera preview view. */
  cameraPreview?: React.ReactNode;
  /** Server eligibility block, if Live is currently blocked for the billed workspace. */
  blocked?: AssistantLiveEligibility | null;
  /** Optional HTTPS billing URL for Android blocked sheet. */
  billingUrl?: string | null;
  /** Optional UI state snapshot for the Live info sheet. */
  infoUiState?: AssistantLiveUiState | null;
  startupTimings?: AssistantLiveStartupTimings;
  modelLabel?: string;
  onRetry?: () => void | Promise<void>;
  onOpenKeyboard?: () => void | Promise<void>;
  /** Dismisses the full-screen view while keeping any active call running. */
  onMinimize?: () => void | Promise<void>;
  /** Closes the full-screen view without ending an active call. */
  onClose?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  onOpenUrl?: (url: string) => void;
  onOpenBillingUrl?: (url: string) => void | Promise<void>;
}

/**
 * Full-screen Mira Live call surface driven by a single host-owned
 * `useLiveCallMediaLifecycle` instance. Closing or unmounting this screen
 * never ends the call or stops media.
 */
export function AssistantLiveCallScreen({
  scopeKey,
  conversationId = null,
  mediaLifecycle,
  screenStatus = 'ready',
  offline = false,
  errorBanner = null,
  errorDescription,
  locale = 'en',
  platform,
  assistantName = 'Mira',
  connectionStatus,
  awaitingStart = false,
  callStartedAt = null,
  endedDurationMs = null,
  clock = Date.now,
  isMicrophoneActive = false,
  isCameraActive = false,
  isScreenSharing = false,
  isScreenSharingPending = false,
  screenSharingSupported = false,
  screenShareRequiresMicrophone = false,
  screenSharingError = null,
  isAssistantSpeaking = false,
  microphonePermission = 'unknown',
  cameraPermission = 'unknown',
  failure = null,
  goAwayTimeLeft = null,
  completedTurns = [],
  userDraft = null,
  userTranscript = null,
  assistantDraft = null,
  assistantTranscript = null,
  initialCaptionsOpen = false,
  insightCards = [],
  orbView,
  cameraPreview,
  blocked = null,
  billingUrl = null,
  infoUiState = null,
  startupTimings,
  modelLabel,
  onRetry,
  onOpenKeyboard,
  onMinimize,
  onClose,
  onOpenSettings,
  onOpenUrl,
  onOpenBillingUrl,
}: AssistantLiveCallScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const resolvedPlatform = platform ?? resolveCurrentLivePlatform();
  const isNoPermission = screenStatus === 'no-permission';
  const resolvedName = assistantName.trim() || m.assistantLiveTitle;

  const phase = deriveLiveCallPhase(connectionStatus, awaitingStart);
  const phaseActive = isLiveCallPhaseActive(phase);
  const isConnected = phase === 'connected';
  const isScreenPending =
    isScreenSharingPending || mediaLifecycle.isScreenPending;
  const isScreenActive = isScreenSharing || isScreenPending;
  const micStoppable = isMicrophoneActive || mediaLifecycle.isMicrophonePending;
  const cameraStoppable = isCameraActive || mediaLifecycle.isCameraPending;
  const blockedEligibility = isLiveEligibilityBlocked(blocked) ? blocked : null;

  const [captionsOpen, setCaptionsOpen] = useState(initialCaptionsOpen);
  const [infoOpen, setInfoOpen] = useState(false);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [pendingToolLink, setPendingToolLink] = useState<SafeToolLink | null>(
    null
  );

  const prevScopeRef = useRef({ scopeKey, conversationId });
  useEffect(() => {
    const prev = prevScopeRef.current;
    if (prev.scopeKey === scopeKey && prev.conversationId === conversationId) {
      return;
    }
    prevScopeRef.current = { scopeKey, conversationId };
    setCaptionsOpen(false);
    setInfoOpen(false);
    setBlockedOpen(false);
    setPendingToolLink(null);
  }, [conversationId, scopeKey]);

  useEffect(() => {
    if (
      connectionStatus === 'error' ||
      phase === 'ended' ||
      screenStatus === 'no-permission' ||
      screenStatus === 'error'
    ) {
      setPendingToolLink(null);
      if (screenStatus === 'no-permission') {
        setInfoOpen(false);
        setBlockedOpen(false);
        setCaptionsOpen(false);
      }
    }
  }, [connectionStatus, phase, screenStatus]);

  const {
    actionError,
    handleMicrophonePress,
    handleCameraPress,
    handleStartScreenShare,
    handleStopScreenShare,
    handleEndCall,
    handleCallAgain,
  } = mediaLifecycle;

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (infoOpen || blockedOpen || pendingToolLink !== null) {
          return false;
        }
        if (!isNoPermission && phaseActive && onMinimize) {
          void onMinimize();
          return true;
        }
        if (onClose) {
          void onClose();
          return true;
        }
        return false;
      }
    );
    return () => subscription.remove();
  }, [
    blockedOpen,
    infoOpen,
    isNoPermission,
    onClose,
    onMinimize,
    pendingToolLink,
    phaseActive,
  ]);

  const captions = useMemo(
    () =>
      buildLiveCaptions({
        completedTurns,
        userDraft,
        userTranscript,
        assistantDraft,
        assistantTranscript,
      }),
    [
      assistantDraft,
      assistantTranscript,
      completedTurns,
      userDraft,
      userTranscript,
    ]
  );

  const micDenied =
    microphonePermission === 'denied' ||
    failure === 'live_microphone_permission';
  const cameraDenied =
    cameraPermission === 'denied' || failure === 'live_camera_permission';
  const showCaptions = captionsOpen && phaseActive;
  const blockedCopy = blockedEligibility
    ? resolveLiveBlockedCopy(blockedEligibility, locale, {
        platform: resolvedPlatform,
      })
    : null;

  return (
    <Screen
      testID="assistant-live-call-screen"
      title={isNoPermission ? m.navAssistant : resolvedName}
      onBack={
        !isNoPermission && phaseActive && onMinimize
          ? () => void onMinimize()
          : onClose
            ? () => void onClose()
            : undefined
      }
      backLabel={
        !isNoPermission && phaseActive && onMinimize
          ? m.assistantLiveCallMinimize
          : m.navBack
      }
      headerRight={
        isNoPermission || !infoUiState ? null : (
          <IconButton
            testID="assistant-live-open-info"
            icon="information-circle-outline"
            variant="surface"
            accessibilityLabel={m.assistantLiveInfoTitle}
            onPress={() => setInfoOpen(true)}
          />
        )
      }
    >
      <ScreenStateGate
        status={screenStatus}
        offline={offline}
        hasSavedContent={screenStatus === 'ready'}
        errorBanner={errorBanner}
        emptyIcon="mic-outline"
        onRetry={onRetry ? () => void onRetry() : undefined}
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
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['5'],
              gap: theme.space['5'],
            },
          ]}
        >
          <AssistantLiveCallHeader
            assistantName={resolvedName}
            phase={phase}
            locale={locale}
            platform={resolvedPlatform}
            callStartedAt={callStartedAt}
            endedDurationMs={endedDurationMs}
            clock={clock}
            isMicrophoneActive={isMicrophoneActive}
            isCameraActive={isCameraActive}
            isScreenSharing={isScreenSharing}
            isScreenSharingPending={isScreenPending}
            isAssistantSpeaking={isAssistantSpeaking}
            failure={failure}
            goAwayTimeLeft={goAwayTimeLeft}
            orbView={orbView}
          />

          {isConnected && isCameraActive && cameraPreview ? (
            <Card
              testID="assistant-live-camera-preview"
              accessibilityLabel={m.assistantLiveCameraPreview}
              padded={false}
              style={styles.cameraCard}
            >
              {cameraPreview}
            </Card>
          ) : null}

          {micDenied ? (
            <Banner
              testID="assistant-live-mic-permission-banner"
              tone="warning"
              title={m.assistantLiveFailureMicrophone}
              actionLabel={
                onOpenSettings ? m.assistantLiveOpenSettings : undefined
              }
              onAction={
                onOpenSettings ? () => void onOpenSettings() : undefined
              }
            />
          ) : null}

          {cameraDenied ? (
            <Banner
              testID="assistant-live-camera-permission-banner"
              tone="warning"
              title={m.assistantLiveFailureCamera}
              actionLabel={
                onOpenSettings ? m.assistantLiveOpenSettings : undefined
              }
              onAction={
                onOpenSettings ? () => void onOpenSettings() : undefined
              }
            />
          ) : null}

          {actionError ? (
            <Banner
              testID="assistant-live-action-error"
              tone="error"
              title={actionError}
            />
          ) : null}

          {blockedCopy && !phaseActive ? (
            <Card
              testID="assistant-live-blocked-card"
              style={{ gap: theme.space['2'] }}
            >
              <Text variant="body-sm" tone="muted" align="center">
                {formatMessage(
                  m.assistantLiveBlockedLockedLabel,
                  { reason: blockedCopy.shortReason },
                  locale
                )}
              </Text>
              <Button
                testID="assistant-live-see-why"
                label={m.assistantLiveBlockedSeeWhy}
                variant="outline"
                onPress={() => setBlockedOpen(true)}
              />
            </Card>
          ) : null}

          {showCaptions ? (
            <AssistantLiveCallCaptions
              captions={captions}
              assistantName={resolvedName}
              locale={locale}
            />
          ) : null}

          <AssistantLiveCallInsights
            cards={insightCards}
            locale={locale}
            onRequestOpenLink={onOpenUrl ? setPendingToolLink : undefined}
          />

          {(isConnected && screenSharingSupported) || isScreenActive ? (
            <AssistantLiveScreenControl
              scopeKey={scopeKey}
              conversationId={conversationId}
              connected={isConnected}
              offline={offline}
              isMicrophoneActive={isMicrophoneActive}
              isScreenSharing={isScreenSharing}
              isScreenSharingPending={isScreenPending}
              screenSharingSupported={screenSharingSupported}
              screenShareRequiresMicrophone={screenShareRequiresMicrophone}
              screenSharingError={screenSharingError}
              locale={locale}
              onStartScreenShare={
                mediaLifecycle.canStartScreenShare
                  ? handleStartScreenShare
                  : undefined
              }
              onStopScreenShare={
                mediaLifecycle.canStopScreenShare
                  ? handleStopScreenShare
                  : undefined
              }
            />
          ) : null}

          <View style={styles.controlsSection}>
            {phaseActive ? (
              <AssistantLiveCallControlsGrid
                connected={isConnected}
                offline={offline}
                microphoneOn={micStoppable}
                cameraOn={cameraStoppable}
                captionsOpen={captionsOpen}
                locale={locale}
                onMicrophone={
                  mediaLifecycle.canMicrophone
                    ? handleMicrophonePress
                    : undefined
                }
                onCamera={
                  mediaLifecycle.canCamera ? handleCameraPress : undefined
                }
                onKeyboard={onOpenKeyboard}
                onCaptions={() => setCaptionsOpen((open) => !open)}
                onEnd={handleEndCall}
                onMinimize={onMinimize}
              />
            ) : (
              <AssistantLiveCallEndedActions
                failed={phase === 'failed'}
                failure={failure}
                offline={offline}
                blocked={blockedEligibility !== null}
                locale={locale}
                onCallAgain={
                  mediaLifecycle.canCallAgain ? handleCallAgain : undefined
                }
                onClose={onClose}
                onOpenSettings={onOpenSettings}
              />
            )}
          </View>
        </ScrollView>
      </ScreenStateGate>

      {blockedEligibility ? (
        <AssistantLiveBlockedSheet
          scopeKey={scopeKey}
          visible={!isNoPermission && blockedOpen}
          eligibility={blockedEligibility}
          locale={locale}
          platform={resolvedPlatform}
          billingUrl={billingUrl}
          onOpenBillingUrl={onOpenBillingUrl}
          orbView={orbView}
          onClose={() => setBlockedOpen(false)}
        />
      ) : null}

      {infoUiState ? (
        <AssistantLiveInfoSheet
          scopeKey={scopeKey}
          visible={!isNoPermission && infoOpen}
          liveUiState={infoUiState}
          isMicrophoneActive={isMicrophoneActive}
          modelLabel={modelLabel}
          startupTimings={startupTimings}
          offline={offline}
          locale={locale}
          platform={resolvedPlatform}
          onClose={() => setInfoOpen(false)}
        />
      ) : null}

      <Dialog
        testID="assistant-live-link-dialog"
        visible={!isNoPermission && pendingToolLink !== null}
        title={m.assistantToolLinkConfirmTitle}
        description={
          pendingToolLink
            ? formatMessage(
                m.assistantToolLinkConfirmDescription,
                { host: pendingToolLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.commonOpen}
        cancelLabel={m.commonCancel}
        onConfirm={() => {
          if (!pendingToolLink || !onOpenUrl) {
            setPendingToolLink(null);
            return;
          }
          const verified = resolveSafeToolUrl(pendingToolLink.href);
          setPendingToolLink(null);
          if (verified) onOpenUrl(verified.href);
        }}
        onCancel={() => setPendingToolLink(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  cameraCard: {
    alignSelf: 'center',
    width: 120,
    height: 160,
    overflow: 'hidden',
  },
  controlsSection: {
    width: '100%',
    alignItems: 'center',
  },
});
