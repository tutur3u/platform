import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  Screen,
  ScreenStateGate,
  Skeleton,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatAttachmentSize,
  getAttachmentIcon,
  isAttachmentOversize,
  MAIL_MAX_ATTACHMENT_BYTES,
  mailAttachmentMimeType,
  resolveAttachmentState,
} from './organizeHelpers';
import type { MailAttachmentItem } from './organizeTypes';
import {
  isDeclaredSafeImage,
  resolveSafeImagePreview,
  sanitizeMailError,
} from './restHelpers';
import type { MailAttachmentLoader } from './restTypes';

export interface MailAttachmentPreviewScreenProps {
  /** Account + workspace scope key; changing it resets preview state and ignores late loads. */
  scopeKey: string;
  mailboxId: string;
  messageId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  attachment: MailAttachmentItem | null;
  /** Callback returning verified local attachment bytes/URI; never a tokenized remote URL. */
  onLoadLocalData?: MailAttachmentLoader;
  /** Opens or shares the attachment in another app (OS share/open sheet). */
  onOpenElsewhere?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;

export function MailAttachmentPreviewScreen({
  scopeKey,
  mailboxId,
  messageId,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  attachment,
  onLoadLocalData,
  onOpenElsewhere,
  onRetry,
  onBack,
}: MailAttachmentPreviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const attachmentId = attachment?.id ?? '';
  const scopeIdentity = `${scopeKey}:${mailboxId}:${messageId}:${attachmentId}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;
  const generationRef = useRef(0);

  const [imageUri, setImageUri] = useState<string | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [fallbackForced, setFallbackForced] = useState(false);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [actionError, setActionError] = useState<string | null>(null);

  const openLock = useSubmitLock();

  const effectiveAttachmentState = attachment
    ? resolveAttachmentState(attachment, offline)
    : 'ready';
  const explicitUploadOversize = attachment?.state === 'oversize';
  const tooLargeForInlinePreview = attachment
    ? isAttachmentOversize(attachment.sizeBytes) || explicitUploadOversize
    : false;
  const offlineUnavailable = effectiveAttachmentState === 'offline-unavailable';

  const shouldAttemptImageLoad =
    status === 'ready' &&
    attachment !== null &&
    !tooLargeForInlinePreview &&
    !offlineUnavailable &&
    Boolean(onLoadLocalData) &&
    isDeclaredSafeImage(attachment);

  const loadImage = useCallback(async () => {
    if (!attachment || !onLoadLocalData || !shouldAttemptImageLoad) return;
    const generation = ++generationRef.current;
    const requestScope = activeScopeRef.current;
    setLoadingImage(true);
    setImageLoadFailed(false);
    setFallbackForced(false);
    try {
      const localData = await onLoadLocalData(attachment);
      if (
        generationRef.current !== generation ||
        activeScopeRef.current !== requestScope
      ) {
        return;
      }
      const resolution = resolveSafeImagePreview(
        attachment,
        localData,
        MAIL_MAX_ATTACHMENT_BYTES
      );
      setLoadingImage(false);
      if (resolution.kind === 'image') {
        setImageUri(resolution.uri);
        setFallbackForced(false);
      } else {
        setImageUri(null);
        setFallbackForced(true);
      }
    } catch {
      if (
        generationRef.current !== generation ||
        activeScopeRef.current !== requestScope
      ) {
        return;
      }
      setLoadingImage(false);
      setImageUri(null);
      setImageLoadFailed(true);
    }
  }, [attachment, onLoadLocalData, shouldAttemptImageLoad]);

  useEffect(() => {
    generationRef.current += 1;
    setImageUri(null);
    setLoadingImage(false);
    setImageLoadFailed(false);
    setFallbackForced(false);
    setZoom(MIN_ZOOM);
    setActionError(null);
  }, [scopeIdentity]);

  useEffect(() => {
    if (shouldAttemptImageLoad) {
      void loadImage();
    }
  }, [shouldAttemptImageLoad, loadImage, scopeIdentity]);

  const handleOpenElsewhere = useCallback(() => {
    if (
      !attachment ||
      !onOpenElsewhere ||
      explicitUploadOversize ||
      offlineUnavailable
    ) {
      return;
    }
    const requestScope = activeScopeRef.current;
    setActionError(null);
    openLock.run(async () => {
      try {
        await onOpenElsewhere(attachment);
      } catch (error: unknown) {
        if (activeScopeRef.current !== requestScope) return;
        setActionError(sanitizeMailError(error, m.mailActionFailed));
      }
    });
  }, [
    attachment,
    explicitUploadOversize,
    m.mailActionFailed,
    offlineUnavailable,
    onOpenElsewhere,
    openLock,
  ]);

  const fileName = attachment?.fileName.trim() || m.mailAttachmentFallbackName;
  const declaredMime = attachment
    ? mailAttachmentMimeType(attachment.contentType)
    : '';
  const typeLabel = declaredMime || m.mailAttachmentUnknownType;
  const sizeText = attachment
    ? attachment.sizeLabel?.trim() ||
      formatAttachmentSize(attachment.sizeBytes, locale)
    : '';

  const screenTitle =
    status === 'no-permission'
      ? m.mailTitle
      : attachment
        ? fileName
        : m.mailAttachments;

  const canShareFromHeader =
    status === 'ready' &&
    attachment !== null &&
    Boolean(onOpenElsewhere) &&
    !explicitUploadOversize &&
    !offlineUnavailable &&
    !loadingImage &&
    !openLock.isLocked;

  const safeErrorBanner = errorBanner
    ? sanitizeMailError(errorBanner, m.mailActionFailed)
    : null;

  const effectiveStatus: ScreenStatus =
    status === 'ready' && attachment === null ? 'empty' : status;

  const renderFallbackCard = () => {
    if (!attachment) return null;
    return (
      <View
        testID="mail-preview-fallback"
        style={[styles.centeredContent, { padding: theme.mobile.gutter }]}
      >
        <Card style={styles.fallbackCard}>
          <View style={[styles.fallbackInner, { gap: theme.space['3'] }]}>
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: theme.hues.blue.calm,
                  borderRadius: theme.radius.full,
                },
              ]}
              accessible={false}
            >
              <Ionicons
                name={getAttachmentIcon(attachment.contentType)}
                size={28}
                color={theme.hues.blue.ink}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>

            <Text variant="heading" align="center" testID="mail-preview-name">
              {fileName}
            </Text>

            <View style={{ gap: theme.space['1'], alignItems: 'center' }}>
              <Text variant="body-sm" tone="muted" testID="mail-preview-type">
                {typeLabel}
              </Text>
              {sizeText ? (
                <Text variant="body-sm" tone="muted" testID="mail-preview-size">
                  {sizeText}
                </Text>
              ) : null}
            </View>

            {explicitUploadOversize ? (
              <Banner
                testID="mail-preview-oversize-banner"
                tone="error"
                title={m.mailAttachmentStateOversize}
              />
            ) : offlineUnavailable ? (
              <Banner
                testID="mail-preview-offline-banner"
                tone="offline"
                title={m.mailAttachmentStateOffline}
              />
            ) : (
              <Text variant="small" tone="muted" align="center">
                {m.mailAttachmentPreviewUnavailable}
              </Text>
            )}

            {onOpenElsewhere &&
            !explicitUploadOversize &&
            !offlineUnavailable ? (
              <Button
                testID="mail-preview-open-elsewhere"
                label={m.mailAttachmentOpenElsewhere}
                icon="open-outline"
                loading={openLock.isLocked}
                disabled={openLock.isLocked}
                fullWidth
                onPress={handleOpenElsewhere}
              />
            ) : null}
          </View>
        </Card>
      </View>
    );
  };

  return (
    <Screen
      testID="mail-attachment-preview-screen"
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        status !== 'no-permission' && onOpenElsewhere ? (
          <IconButton
            testID="mail-preview-download"
            icon="download-outline"
            accessibilityLabel={m.mailDownload}
            disabled={!canShareFromHeader}
            onPress={handleOpenElsewhere}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={attachment !== null && !offlineUnavailable}
        errorBanner={safeErrorBanner}
        emptyIcon="attach-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.mailNoAttachments,
          errorTitle: m.mailLoadFailed,
          errorDescription: m.mailLoadFailedDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        <View style={styles.flex}>
          {actionError ? (
            <View
              style={{
                paddingHorizontal: theme.mobile.gutter,
                paddingTop: theme.space['3'],
              }}
            >
              <Banner
                testID="mail-preview-action-error"
                tone="error"
                title={actionError}
              />
            </View>
          ) : null}

          {!shouldAttemptImageLoad || fallbackForced ? (
            renderFallbackCard()
          ) : loadingImage ? (
            <View
              testID="mail-preview-loading-image"
              style={[styles.centeredContent, { padding: theme.mobile.gutter }]}
            >
              <Skeleton width="100%" height={260} radius={theme.radius.lg} />
            </View>
          ) : imageLoadFailed ? (
            <View style={styles.centeredContent}>
              <ErrorState
                testID="mail-preview-image-error"
                title={m.mailActionFailed}
                retryLabel={m.commonRetry}
                onRetry={() => {
                  void loadImage();
                }}
              />
            </View>
          ) : imageUri ? (
            <View style={styles.flex}>
              <ScrollView
                style={styles.flex}
                contentContainerStyle={[
                  styles.imageScrollContent,
                  { padding: theme.mobile.gutter },
                ]}
                maximumZoomScale={MAX_ZOOM}
                minimumZoomScale={MIN_ZOOM}
              >
                <Image
                  testID="mail-preview-image"
                  source={{ uri: imageUri }}
                  resizeMode="contain"
                  accessibilityLabel={fileName}
                  style={[
                    styles.previewImage,
                    { transform: [{ scale: zoom }] },
                  ]}
                  onError={() => {
                    setImageUri(null);
                    setImageLoadFailed(true);
                  }}
                />
              </ScrollView>

              <View
                style={[
                  styles.zoomBar,
                  {
                    paddingHorizontal: theme.mobile.gutter,
                    paddingVertical: theme.space['2'],
                    borderTopColor: theme.colors.border,
                    backgroundColor: theme.colors.surface,
                    gap: theme.space['2'],
                  },
                ]}
              >
                <IconButton
                  testID="mail-preview-zoom-out"
                  icon="remove-outline"
                  accessibilityLabel={m.mailAttachmentZoomOut}
                  disabled={zoom <= MIN_ZOOM}
                  onPress={() =>
                    setZoom((prev) => Math.max(MIN_ZOOM, prev - ZOOM_STEP))
                  }
                />
                <Button
                  testID="mail-preview-zoom-reset"
                  label={`${Math.round(zoom * 100)}%`}
                  accessibilityLabel={m.mailAttachmentZoomReset}
                  variant="ghost"
                  size="sm"
                  disabled={zoom === MIN_ZOOM}
                  onPress={() => setZoom(MIN_ZOOM)}
                />
                <IconButton
                  testID="mail-preview-zoom-in"
                  icon="add-outline"
                  accessibilityLabel={m.mailAttachmentZoomIn}
                  disabled={zoom >= MAX_ZOOM}
                  onPress={() =>
                    setZoom((prev) => Math.min(MAX_ZOOM, prev + ZOOM_STEP))
                  }
                />
              </View>
            </View>
          ) : (
            <EmptyState
              icon="image-outline"
              tone="gray"
              title={m.mailAttachmentPreviewUnavailable}
            />
          )}
        </View>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centeredContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackCard: {
    width: '100%',
    maxWidth: 420,
  },
  fallbackInner: {
    alignItems: 'center',
  },
  iconBadge: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageScrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImage: {
    width: '100%',
    minHeight: 280,
    flex: 1,
  },
  zoomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
