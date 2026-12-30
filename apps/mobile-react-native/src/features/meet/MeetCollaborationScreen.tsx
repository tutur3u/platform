import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  Screen,
  ScreenStateGate,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  allowsMeetCollaborationNavigation,
  authorizeMeetCollaborationBridgeRequest,
  buildMeetCollaborationUrl,
  getNonAdmittedMessageKey,
} from './callHelpers';
import type {
  MeetCallAdmission,
  MeetCollaborationAction,
  MeetCollaborationBridgeRequest,
} from './callTypes';

export interface MeetCollaborationRenderParams {
  editorUrl: string;
  canManage: boolean;
  onLoadError: () => void;
  allowsNavigation: (
    candidateUrl: string | null | undefined,
    isMainFrame: boolean
  ) => boolean;
  authorizeBridge: (
    request: MeetCollaborationBridgeRequest,
    currentUrl: string | null | undefined
  ) =>
    | { ok: true; action: MeetCollaborationAction; payload: unknown }
    | { ok: false; reason: string };
}

export interface MeetCollaborationScreenProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  editorBaseUrl: string;
  meetingId: string;
  nonce: string;
  canManage?: boolean;
  hasLoadError?: boolean;
  renderCollaborationView?: (
    params: MeetCollaborationRenderParams
  ) => React.ReactNode;
  onRetry?: () => void;
  onBack?: () => void;
}

export function MeetCollaborationScreen({
  scopeKey,
  admission,
  status,
  offline = false,
  errorBanner = null,
  locale = 'en',
  editorBaseUrl,
  meetingId,
  nonce,
  canManage = false,
  hasLoadError = false,
  renderCollaborationView,
  onRetry,
  onBack,
}: MeetCollaborationScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [loadFailed, setLoadFailed] = useState(false);
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setLoadFailed(false);
  }, [scopeKey, meetingId, nonce]);

  useEffect(() => {
    if (admission !== 'admitted' || status === 'no-permission') {
      epochRef.current += 1;
      setLoadFailed(false);
    }
  }, [admission, status]);

  const isNoPermission = status === 'no-permission';
  const isAdmittedActive = admission === 'admitted' && !isNoPermission;

  const editorUrl = useMemo(() => {
    if (!isAdmittedActive) return null;
    return buildMeetCollaborationUrl(editorBaseUrl, locale, meetingId, nonce);
  }, [isAdmittedActive, editorBaseUrl, locale, meetingId, nonce]);

  const handleLoadError = useCallback(() => {
    setLoadFailed(true);
  }, []);

  const allowsNavigation = useCallback(
    (candidateUrl: string | null | undefined, isMainFrame: boolean) => {
      if (!isAdmittedActive || !editorUrl) return false;
      return allowsMeetCollaborationNavigation(editorUrl, candidateUrl, {
        isMainFrame,
      });
    },
    [isAdmittedActive, editorUrl]
  );

  const authorizeBridge = useCallback(
    (
      request: MeetCollaborationBridgeRequest,
      currentUrl: string | null | undefined
    ) => {
      if (!isAdmittedActive || !editorUrl) {
        return { ok: false as const, reason: 'Room access denied' };
      }
      return authorizeMeetCollaborationBridgeRequest({
        request,
        expectedNonce: nonce,
        editorUrl,
        currentUrl,
        admission,
      });
    },
    [isAdmittedActive, editorUrl, nonce, admission]
  );

  if (isNoPermission) {
    return (
      <Screen
        title={m.meetCollaboration}
        onBack={onBack}
        backLabel={m.navBack}
        testID="meet-collaboration-screen"
      >
        <View style={styles.center}>
          <EmptyState
            testID="meet-collaboration-no-permission"
            icon="lock-closed-outline"
            tone="gray"
            title={m.meetAccessDenied}
          />
        </View>
      </Screen>
    );
  }

  if (admission !== 'admitted') {
    const messageKey = getNonAdmittedMessageKey(admission);
    return (
      <Screen
        title={m.meetCollaboration}
        onBack={onBack}
        backLabel={m.navBack}
        testID="meet-collaboration-screen"
      >
        <View style={styles.center}>
          <EmptyState
            testID="meet-collaboration-gated"
            icon={
              admission === 'waiting' ? 'time-outline' : 'lock-closed-outline'
            }
            tone="gray"
            title={m[messageKey]}
          />
        </View>
      </Screen>
    );
  }

  const unavailable = !editorUrl || loadFailed || hasLoadError;

  return (
    <Screen
      title={m.meetCollaboration}
      onBack={onBack}
      backLabel={m.navBack}
      testID="meet-collaboration-screen"
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={false}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.meetCollaborationUnavailable,
          errorTitle: m.meetCollaborationUnavailable,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.meetAccessDenied,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {unavailable ? (
          <View style={styles.center}>
            <EmptyState
              testID="meet-collaboration-unavailable"
              icon="alert-circle-outline"
              tone="orange"
              title={m.meetCollaborationUnavailable}
              actionLabel={onRetry ? m.commonRetry : undefined}
              onAction={
                onRetry
                  ? () => {
                      setLoadFailed(false);
                      onRetry();
                    }
                  : undefined
              }
            />
          </View>
        ) : (
          <View
            testID="meet-collaboration-container"
            style={[styles.flex, { backgroundColor: theme.colors.background }]}
          >
            {renderCollaborationView
              ? renderCollaborationView({
                  editorUrl,
                  canManage,
                  onLoadError: handleLoadError,
                  allowsNavigation,
                  authorizeBridge,
                })
              : null}
          </View>
        )}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center' },
});
