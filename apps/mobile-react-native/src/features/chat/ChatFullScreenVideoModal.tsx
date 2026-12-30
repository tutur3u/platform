import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  ErrorState,
  IconButton,
  ScreenStateGate,
  Text,
  useReducedMotion,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatChatFileSize,
  getAttachmentKind,
  resolveSafeHttpsUrl,
  type ChatAttachmentItemData,
} from './messageTypes';
import type {
  ChatVideoPlaybackState,
  ChatVideoSurfaceProps,
} from './threadTypes';

export interface ChatFullScreenVideoModalProps {
  readonly scopeKey: string;
  readonly conversationId: string;
  readonly visible: boolean;
  readonly attachment: ChatAttachmentItemData | null;
  readonly status?: ScreenStatus;
  readonly offline?: boolean;
  /** True only when the video file is cached locally on device (defaults to false). */
  readonly cachedLocally?: boolean;
  readonly renderVideoSurface?: (
    props: ChatVideoSurfaceProps
  ) => React.ReactNode;
  readonly onClose: () => void;
  readonly onRetry?: () => void;
  readonly onPlaybackChange?: (state: ChatVideoPlaybackState) => void;
  readonly locale?: Locale;
  readonly testID?: string;
}

/**
 * Full-screen video player modal matching Flutter `_ChatMediaDialog` for video:
 * - Validates video and poster URLs strictly as `https` via `parseHttpUrl`.
 * - Auto-plays on initialization, tap surface or button toggles play/pause,
 *   supports replay after completion and retry on error.
 * - Supports an injected native video surface (`renderVideoSurface`) while
 *   keeping the screen free of native video package coupling.
 * - Resets playback/error state on close/reopen, attachment change, or scope change,
 *   and closes when `scopeKey` or `conversationId` changes.
 */
export function ChatFullScreenVideoModal({
  scopeKey,
  conversationId,
  visible,
  attachment,
  status = 'ready',
  offline = false,
  cachedLocally = false,
  renderVideoSurface,
  onClose,
  onRetry,
  onPlaybackChange,
  locale = 'en',
  testID = 'chat-fullscreen-video',
}: ChatFullScreenVideoModalProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const itemKey = `${contextKey}\u0000${attachment?.id ?? ''}`;
  const hasNativeSurface = Boolean(renderVideoSurface);

  const [trackedContextKey, setTrackedContextKey] = useState(contextKey);
  const [trackedItemKey, setTrackedItemKey] = useState(itemKey);
  const [trackedVisible, setTrackedVisible] = useState(visible);
  const [playbackState, setPlaybackState] = useState<ChatVideoPlaybackState>(
    hasNativeSurface ? 'loading' : 'playing'
  );
  const [posterFailed, setPosterFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const prevScopeRef = useRef(contextKey);

  if (trackedContextKey !== contextKey || trackedItemKey !== itemKey) {
    setTrackedContextKey(contextKey);
    setTrackedItemKey(itemKey);
    setTrackedVisible(visible);
    setPlaybackState(hasNativeSurface ? 'loading' : 'playing');
    setPosterFailed(false);
    setReloadNonce(0);
  } else if (trackedVisible !== visible) {
    setTrackedVisible(visible);
    if (!visible) {
      setPlaybackState(hasNativeSurface ? 'loading' : 'playing');
      setPosterFailed(false);
      setReloadNonce((n) => n + 1);
    }
  }

  useEffect(() => {
    if (prevScopeRef.current !== contextKey) {
      prevScopeRef.current = contextKey;
      if (visible) {
        onClose();
      }
    }
  }, [contextKey, onClose, visible]);

  const isVideoAttachment =
    attachment !== null &&
    getAttachmentKind(attachment.contentType) === 'video';
  const safeUrl = isVideoAttachment
    ? resolveSafeHttpsUrl(attachment?.url)
    : null;
  const safePosterUrl = resolveSafeHttpsUrl(attachment?.previewUrl);
  const sizeLabel = formatChatFileSize(attachment?.sizeBytes);

  const updatePlayback = useCallback(
    (next: ChatVideoPlaybackState) => {
      setPlaybackState(next);
      onPlaybackChange?.(next);
    },
    [onPlaybackChange]
  );

  const handleSurfaceReady = useCallback(() => {
    if (!visible) return;
    updatePlayback('playing');
  }, [updatePlayback, visible]);

  const handleSurfaceError = useCallback(() => {
    updatePlayback('error');
  }, [updatePlayback]);

  const handleSurfaceEnded = useCallback(() => {
    updatePlayback('ended');
  }, [updatePlayback]);

  const handleTogglePlayback = useCallback(() => {
    if (playbackState === 'loading' || playbackState === 'error') return;
    if (playbackState === 'playing') {
      updatePlayback('paused');
    } else {
      updatePlayback('playing');
    }
  }, [playbackState, updatePlayback]);

  const handleRetryVideo = useCallback(() => {
    setPosterFailed(false);
    setReloadNonce((n) => n + 1);
    updatePlayback(hasNativeSurface ? 'loading' : 'playing');
    onRetry?.();
  }, [hasNativeSurface, onRetry, updatePlayback]);

  const isNoPermission = status === 'no-permission';

  const headerTitle = isNoPermission
    ? m.chatTitle
    : (attachment?.filename ?? m.chatTitle);

  const toggleLabel =
    playbackState === 'playing'
      ? m.chatMediaPause
      : playbackState === 'ended'
        ? m.chatMediaReplay
        : m.chatMediaPlay;
  const toggleIcon =
    playbackState === 'playing'
      ? 'pause-outline'
      : playbackState === 'ended'
        ? 'refresh-outline'
        : 'play-outline';

  return (
    <Modal
      visible={visible}
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <SafeAreaView
        testID={testID}
        style={[styles.root, { backgroundColor: theme.colors.background }]}
      >
        <View
          style={[
            styles.header,
            {
              minHeight: theme.mobile.headerHeight,
              paddingHorizontal: theme.mobile.gutter,
              borderBottomColor: theme.colors.border,
              gap: theme.space['2'],
            },
          ]}
        >
          <IconButton
            icon="close"
            accessibilityLabel={m.commonClose}
            onPress={onClose}
            testID="chat-video-close"
          />
          <View style={styles.titleBlock}>
            <Text
              variant="heading"
              numberOfLines={1}
              accessibilityRole="header"
            >
              {headerTitle}
            </Text>
            {!isNoPermission && sizeLabel ? (
              <Text variant="small" tone="muted" numberOfLines={1}>
                {sizeLabel}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.body}>
          <ScreenStateGate
            status={status}
            offline={offline}
            hasSavedContent={cachedLocally}
            onRetry={onRetry}
            labels={{
              loading: m.commonLoading,
              emptyTitle: m.assistantMediaPreviewError,
              errorTitle: m.assistantMediaPreviewError,
              retryLabel: m.chatRetry,
              offlineTitle: m.screenOfflineTitle,
              offlineDescription: m.screenOfflineDescription,
              noPermissionTitle: m.chatNoAccessTitle,
              noPermissionDescription: m.chatNoAccessDescription,
            }}
          >
            {!attachment || !safeUrl ? (
              <View style={styles.center}>
                <ErrorState
                  title={m.chatAttachmentUnsafeUrl}
                  description={m.assistantMediaPreviewError}
                  retryLabel={onRetry ? m.chatRetry : undefined}
                  onRetry={onRetry}
                  testID="chat-video-unsafe-url"
                />
              </View>
            ) : playbackState === 'error' ? (
              <View style={styles.center}>
                <ErrorState
                  title={m.assistantMediaPreviewError}
                  retryLabel={m.chatRetry}
                  onRetry={handleRetryVideo}
                  testID="chat-video-playback-error"
                />
              </View>
            ) : (
              <View
                style={[styles.stage, { gap: theme.space['4'] }]}
                testID="chat-video-stage"
              >
                <Pressable
                  testID="chat-video-surface-tap"
                  accessibilityRole="button"
                  accessibilityLabel={toggleLabel}
                  accessibilityState={{
                    busy: playbackState === 'loading',
                    disabled: playbackState === 'loading',
                  }}
                  disabled={playbackState === 'loading'}
                  onPress={handleTogglePlayback}
                  style={[
                    styles.surfaceFrame,
                    {
                      backgroundColor: theme.colors.surfaceSunken,
                      borderRadius: theme.radius.lg,
                    },
                  ]}
                >
                  {renderVideoSurface ? (
                    <View
                      key={`${attachment.id}-${reloadNonce}`}
                      style={styles.surfaceFill}
                    >
                      {renderVideoSurface({
                        uri: safeUrl,
                        playing: visible && playbackState === 'playing',
                        onReady: handleSurfaceReady,
                        onError: handleSurfaceError,
                        onEnded: handleSurfaceEnded,
                      })}
                    </View>
                  ) : safePosterUrl && !posterFailed ? (
                    <Image
                      source={{ uri: safePosterUrl }}
                      resizeMode="contain"
                      onError={() => setPosterFailed(true)}
                      style={styles.surfaceFill}
                      accessibilityIgnoresInvertColors
                    />
                  ) : (
                    <Ionicons
                      name="videocam-outline"
                      size={52}
                      color={theme.colors.mutedForeground}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  )}

                  {playbackState === 'loading' ? (
                    <View
                      testID="chat-video-loading"
                      style={[
                        styles.overlay,
                        { backgroundColor: theme.colors.scrim },
                      ]}
                    >
                      <ActivityIndicator
                        size="large"
                        color={theme.colors.primaryForeground}
                        accessibilityLabel={m.chatMediaVideoLoading}
                      />
                    </View>
                  ) : playbackState !== 'playing' ? (
                    <View
                      style={[
                        styles.playBadge,
                        {
                          backgroundColor: theme.colors.scrim,
                          borderRadius: theme.radius.full,
                        },
                      ]}
                      accessible={false}
                    >
                      <Ionicons
                        name={toggleIcon}
                        size={28}
                        color={theme.colors.primaryForeground}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    </View>
                  ) : null}
                </Pressable>

                <Button
                  label={toggleLabel}
                  icon={toggleIcon}
                  variant="primary"
                  disabled={playbackState === 'loading'}
                  onPress={handleTogglePlayback}
                  testID="chat-video-play-toggle"
                />
              </View>
            )}
          </ScreenStateGate>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  body: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  surfaceFrame: {
    width: '100%',
    flex: 1,
    minHeight: 220,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  surfaceFill: {
    width: '100%',
    height: '100%',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    position: 'absolute',
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
