import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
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
  MAIL_MAX_THUMBNAIL_BYTES,
  mailAttachmentMimeType,
  resolveAttachmentState,
} from './organizeHelpers';
import type { MailAttachmentItem } from './organizeTypes';
import {
  computeAttachmentAspectRatio,
  isSafeThumbnailEligible,
  resolveSafeImagePreview,
  sanitizeMailError,
} from './restHelpers';
import type { MailAttachmentLoader } from './restTypes';

export interface MailAttachmentThumbnailCardProps {
  /** Account + workspace scope key; changing it clears loaded thumbnails and drops late responses. */
  scopeKey: string;
  mailboxId: string;
  messageId: string;
  status: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  attachment: MailAttachmentItem | null;
  /** Caller admits a bounded subset of tiles (first 4 in Flutter) for automatic thumbnail reads. */
  loadThumbnail?: boolean;
  onLoadLocalData?: MailAttachmentLoader;
  onPreview?: (attachment: MailAttachmentItem) => void;
  onOpenElsewhere?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onRetry?: () => void;
  testID?: string;
}

export function MailAttachmentThumbnailCard({
  scopeKey,
  mailboxId,
  messageId,
  status,
  offline = false,
  locale = 'en',
  attachment,
  loadThumbnail = false,
  onLoadLocalData,
  onPreview,
  onOpenElsewhere,
  onRetry,
  testID,
}: MailAttachmentThumbnailCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const attachmentId = attachment?.id ?? '';
  const scopeIdentity = `${scopeKey}:${mailboxId}:${messageId}:${attachmentId}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;
  const generationRef = useRef(0);

  const [imageUri, setImageUri] = useState<string | null>(null);
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const openLock = useSubmitLock();

  const effectiveState = attachment
    ? resolveAttachmentState(attachment, offline)
    : 'ready';
  const explicitUploadOversize = attachment?.state === 'oversize';
  const tooLargeForInlinePreview = attachment
    ? isAttachmentOversize(attachment.sizeBytes) || explicitUploadOversize
    : false;
  const offlineBlocked = effectiveState === 'offline-unavailable';

  const eligibleForThumbnail =
    status === 'ready' &&
    attachment !== null &&
    !tooLargeForInlinePreview &&
    !offlineBlocked &&
    Boolean(onLoadLocalData) &&
    isSafeThumbnailEligible(attachment);

  const loadThumbnailImage = useCallback(async () => {
    if (!attachment || !onLoadLocalData || !eligibleForThumbnail) return;
    const generation = ++generationRef.current;
    const requestScope = activeScopeRef.current;
    setThumbLoading(true);
    setThumbFailed(false);
    try {
      const localData = await onLoadLocalData(attachment);
      if (
        generationRef.current !== generation ||
        activeScopeRef.current !== requestScope
      ) {
        return;
      }
      const resolved = resolveSafeImagePreview(
        attachment,
        localData,
        MAIL_MAX_THUMBNAIL_BYTES
      );
      setThumbLoading(false);
      if (resolved.kind === 'image') {
        setImageUri(resolved.uri);
        setThumbFailed(false);
      } else {
        setImageUri(null);
        setThumbFailed(false);
      }
    } catch {
      if (
        generationRef.current !== generation ||
        activeScopeRef.current !== requestScope
      ) {
        return;
      }
      setThumbLoading(false);
      setImageUri(null);
      setThumbFailed(true);
    }
  }, [attachment, eligibleForThumbnail, onLoadLocalData]);

  useEffect(() => {
    generationRef.current += 1;
    setImageUri(null);
    setThumbLoading(false);
    setThumbFailed(false);
    setActionError(null);
  }, [scopeIdentity]);

  useEffect(() => {
    if (loadThumbnail && eligibleForThumbnail) {
      void loadThumbnailImage();
    }
  }, [loadThumbnail, eligibleForThumbnail, loadThumbnailImage, scopeIdentity]);

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID={testID ?? 'mail-attachment-thumb-no-permission'}
        icon="lock-closed-outline"
        tone="gray"
        title={m.mailTitle}
        description={m.mailAccessRequired}
      />
    );
  }

  if (status === 'loading') {
    return (
      <Card testID={testID ?? 'mail-attachment-thumb-loading'}>
        <View style={{ gap: theme.space['2'] }}>
          <Skeleton height={120} radius={theme.radius.md} />
          <Skeleton width="70%" height={14} />
          <Skeleton width="45%" height={12} />
        </View>
      </Card>
    );
  }

  if (status === 'error') {
    return (
      <ErrorState
        testID={testID ?? 'mail-attachment-thumb-error'}
        title={m.mailLoadFailed}
        description={m.mailLoadFailedDescription}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }

  if (status === 'empty' || !attachment) {
    return (
      <EmptyState
        testID={testID ?? 'mail-attachment-thumb-empty'}
        icon="attach-outline"
        tone="blue"
        title={m.mailNoAttachments}
      />
    );
  }

  const fileName = attachment.fileName.trim() || m.mailAttachmentFallbackName;
  const declaredMime = mailAttachmentMimeType(attachment.contentType);
  const sizeText =
    attachment.sizeLabel?.trim() ||
    formatAttachmentSize(attachment.sizeBytes, locale);
  const metadata = [declaredMime || m.mailAttachmentUnknownType, sizeText]
    .filter((part) => part.length > 0)
    .join(' · ');

  const iconName = getAttachmentIcon(attachment.contentType);
  const aspectRatio = computeAttachmentAspectRatio(attachment);

  const canOpenPreview =
    Boolean(onPreview) && !explicitUploadOversize && !offlineBlocked;
  const canOpenExternal =
    Boolean(onOpenElsewhere) &&
    !explicitUploadOversize &&
    !offlineBlocked &&
    !openLock.isLocked;

  const handleOpenElsewhere = () => {
    if (!onOpenElsewhere || !canOpenExternal) return;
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
  };

  return (
    <Card
      padded={false}
      testID={testID ?? `mail-attachment-thumb-${attachment.id}`}
    >
      <Pressable
        testID={`mail-attachment-thumb-surface-${attachment.id}`}
        disabled={!canOpenPreview}
        accessibilityRole="button"
        accessibilityLabel={fileName}
        accessibilityState={{ disabled: !canOpenPreview }}
        onPress={
          canOpenPreview && onPreview ? () => onPreview(attachment) : undefined
        }
        style={[
          styles.frame,
          {
            backgroundColor: theme.colors.surfaceSunken,
            borderBottomColor: theme.colors.border,
          },
        ]}
      >
        <View style={[styles.aspectBox, { aspectRatio }]}>
          {thumbLoading ? (
            <View
              testID={`mail-attachment-thumb-spinner-${attachment.id}`}
              style={styles.centered}
            >
              <Skeleton width="100%" height={120} radius={0} />
            </View>
          ) : imageUri ? (
            <Image
              testID={`mail-attachment-thumb-image-${attachment.id}`}
              source={{ uri: imageUri }}
              resizeMode="contain"
              accessible={false}
              style={styles.image}
              onError={() => {
                setImageUri(null);
                setThumbFailed(true);
              }}
            />
          ) : thumbFailed ? (
            <View
              testID={`mail-attachment-thumb-retry-box-${attachment.id}`}
              style={[styles.centered, { gap: theme.space['2'] }]}
            >
              <Ionicons
                name={iconName}
                size={24}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
              <Button
                testID={`mail-attachment-thumb-retry-${attachment.id}`}
                label={m.commonRetry}
                icon="refresh-outline"
                variant="outline"
                size="sm"
                onPress={() => {
                  void loadThumbnailImage();
                }}
              />
            </View>
          ) : (
            <View style={styles.centered}>
              <Ionicons
                name={iconName}
                size={32}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          )}
        </View>
      </Pressable>

      <View
        style={[
          styles.footer,
          { padding: theme.space['3'], gap: theme.space['2'] },
        ]}
      >
        <Ionicons
          name={iconName}
          size={20}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
        <Pressable
          disabled={!canOpenPreview}
          accessibilityRole="button"
          accessibilityLabel={`${fileName}, ${metadata}`}
          accessibilityState={{ disabled: !canOpenPreview }}
          onPress={
            canOpenPreview && onPreview
              ? () => onPreview(attachment)
              : undefined
          }
          style={[styles.meta, { minHeight: theme.mobile.touchTarget }]}
        >
          <Text variant="ui-sm" numberOfLines={2}>
            {fileName}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {metadata}
          </Text>
        </Pressable>

        {onOpenElsewhere ? (
          <IconButton
            testID={`mail-attachment-thumb-download-${attachment.id}`}
            icon="download-outline"
            accessibilityLabel={`${m.mailDownload}: ${fileName}`}
            disabled={!canOpenExternal}
            onPress={handleOpenElsewhere}
          />
        ) : null}
      </View>

      {actionError ? (
        <View
          style={{
            paddingHorizontal: theme.space['3'],
            paddingBottom: theme.space['3'],
          }}
        >
          <Banner
            testID={`mail-attachment-thumb-error-banner-${attachment.id}`}
            tone="error"
            title={actionError}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  frame: {
    minHeight: 80,
    maxHeight: 240,
    overflow: 'hidden',
    borderBottomWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aspectBox: {
    width: '100%',
    minHeight: 80,
    maxHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centered: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  meta: {
    flex: 1,
    justifyContent: 'center',
    gap: 2,
  },
});
