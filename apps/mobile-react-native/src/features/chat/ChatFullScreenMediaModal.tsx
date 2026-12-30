import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Modal, StyleSheet, View } from 'react-native';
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

export interface ChatFullScreenMediaModalProps {
  scopeKey: string;
  conversationId: string;
  visible: boolean;
  attachment: ChatAttachmentItemData | null;
  status?: ScreenStatus;
  offline?: boolean;
  /** True only when the media file is cached locally on device (defaults to false). */
  cachedLocally?: boolean;
  onClose: () => void;
  onRetry?: () => void;
  onToggleVideoPlayback?: (playing: boolean) => void;
  locale?: Locale;
  testID?: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

export function ChatFullScreenMediaModal({
  scopeKey,
  conversationId,
  visible,
  attachment,
  status = 'ready',
  offline = false,
  cachedLocally = false,
  onClose,
  onRetry,
  onToggleVideoPlayback,
  locale = 'en',
  testID = 'chat-fullscreen-media',
}: ChatFullScreenMediaModalProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const itemKey = `${contextKey}\u0000${attachment?.id ?? ''}`;

  const [trackedContextKey, setTrackedContextKey] = useState(contextKey);
  const [trackedItemKey, setTrackedItemKey] = useState(itemKey);
  const [trackedVisible, setTrackedVisible] = useState(visible);
  const [zoom, setZoom] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const prevScopeRef = useRef(contextKey);

  if (trackedContextKey !== contextKey) {
    setTrackedContextKey(contextKey);
    setTrackedItemKey(itemKey);
    setTrackedVisible(visible);
    setZoom(1);
    setPlaying(false);
    setImageFailed(false);
  } else if (trackedItemKey !== itemKey) {
    setTrackedItemKey(itemKey);
    setTrackedVisible(visible);
    setZoom(1);
    setPlaying(false);
    setImageFailed(false);
  } else if (trackedVisible !== visible) {
    setTrackedVisible(visible);
    if (!visible) {
      setZoom(1);
      setPlaying(false);
      setImageFailed(false);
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

  const safeUrl = resolveSafeHttpsUrl(
    attachment?.url ?? attachment?.previewUrl
  );
  const safePosterUrl = resolveSafeHttpsUrl(attachment?.previewUrl);
  const kind = getAttachmentKind(attachment?.contentType);
  const isVideo = kind === 'video';
  const sizeLabel = formatChatFileSize(attachment?.sizeBytes);

  const handleTogglePlayback = useCallback(() => {
    setPlaying((prev) => {
      const next = !prev;
      onToggleVideoPlayback?.(next);
      return next;
    });
  }, [onToggleVideoPlayback]);

  const handleRetryImage = useCallback(() => {
    setImageFailed(false);
    onRetry?.();
  }, [onRetry]);

  const isNoPermission = status === 'no-permission';

  const headerTitle = isNoPermission
    ? m.chatTitle
    : (attachment?.filename ?? m.chatTitle);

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
            testID="chat-media-close"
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
                  testID="chat-media-unsafe-url"
                />
              </View>
            ) : imageFailed ? (
              <View style={styles.center}>
                <ErrorState
                  title={m.assistantMediaPreviewError}
                  retryLabel={m.chatRetry}
                  onRetry={handleRetryImage}
                  testID="chat-media-load-error"
                />
              </View>
            ) : isVideo ? (
              <View
                style={[styles.mediaStage, { gap: theme.space['4'] }]}
                testID="chat-media-video-stage"
              >
                {safePosterUrl ? (
                  <Image
                    source={{ uri: safePosterUrl }}
                    resizeMode="contain"
                    onError={() => setImageFailed(true)}
                    style={styles.mediaCanvas}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View
                    style={[
                      styles.videoPlaceholder,
                      {
                        backgroundColor: theme.colors.surfaceSunken,
                        borderRadius: theme.radius.lg,
                      },
                    ]}
                  >
                    <Ionicons
                      name="videocam-outline"
                      size={48}
                      color={theme.colors.mutedForeground}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  </View>
                )}
                <Button
                  label={playing ? m.chatMediaPause : m.chatMediaPlay}
                  icon={playing ? 'pause-outline' : 'play-outline'}
                  variant="primary"
                  onPress={handleTogglePlayback}
                  testID="chat-media-play-toggle"
                />
              </View>
            ) : (
              <View style={styles.mediaStage} testID="chat-media-image-stage">
                <Image
                  source={{ uri: safeUrl }}
                  resizeMode="contain"
                  onError={() => setImageFailed(true)}
                  style={[styles.mediaCanvas, { transform: [{ scale: zoom }] }]}
                  testID="chat-media-image"
                  accessibilityIgnoresInvertColors
                />
                <View
                  style={[
                    styles.zoomRow,
                    {
                      gap: theme.space['2'],
                      paddingVertical: theme.space['2'],
                    },
                  ]}
                >
                  <IconButton
                    icon="remove-outline"
                    variant="surface"
                    accessibilityLabel={m.chatMediaZoomOut}
                    disabled={zoom <= MIN_ZOOM}
                    onPress={() =>
                      setZoom((z) =>
                        Math.max(MIN_ZOOM, Number((z - 0.5).toFixed(1)))
                      )
                    }
                    testID="chat-media-zoom-out"
                  />
                  <IconButton
                    icon="contract-outline"
                    variant="surface"
                    accessibilityLabel={m.chatMediaResetZoom}
                    disabled={zoom === 1}
                    onPress={() => setZoom(1)}
                    testID="chat-media-zoom-reset"
                  />
                  <IconButton
                    icon="add-outline"
                    variant="surface"
                    accessibilityLabel={m.chatMediaZoomIn}
                    disabled={zoom >= MAX_ZOOM}
                    onPress={() =>
                      setZoom((z) =>
                        Math.min(MAX_ZOOM, Number((z + 0.5).toFixed(1)))
                      )
                    }
                    testID="chat-media-zoom-in"
                  />
                </View>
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
  mediaStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  mediaCanvas: {
    width: '100%',
    flex: 1,
  },
  videoPlaceholder: {
    width: '100%',
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
