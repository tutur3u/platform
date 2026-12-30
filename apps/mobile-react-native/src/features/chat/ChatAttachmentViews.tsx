import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  IconButton,
  Text,
  useSubmitLock,
  useTheme,
  type BadgeTone,
  type IconName,
} from '../../ui';
import {
  formatChatFileSize,
  getAttachmentKind,
  isMediaAttachment,
  resolveSafeHttpsUrl,
  type ChatAttachmentItemData,
  type ChatAttachmentStatus,
} from './messageTypes';

export interface ChatAttachmentCardProps {
  attachment: ChatAttachmentItemData;
  canOpen?: boolean;
  onPreviewMedia?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void;
  /** Opens a non-media file row (matches Flutter `ChatFileRow.onOpen` at `chat_attachment_preview.dart:65-79, 191-196`). */
  onOpen?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void | Promise<void>;
  onRetryAttachment?: (attachmentId: string) => void;
  locale?: Locale;
  testID?: string;
}

function resolveAttachmentIcon(contentType?: string | null): IconName {
  const kind = getAttachmentKind(contentType);
  if (kind === 'image') return 'image-outline';
  if (kind === 'video') return 'videocam-outline';
  if (kind === 'audio') return 'musical-notes-outline';
  const normalized = (contentType ?? '').toLowerCase();
  if (normalized.includes('pdf') || normalized.startsWith('text/')) {
    return 'document-text-outline';
  }
  return 'document-outline';
}

function resolveStatusBadge(
  status: ChatAttachmentStatus,
  locale: Locale
): { label: string; tone: BadgeTone } | null {
  const m = getMessages(locale);
  switch (status) {
    case 'uploading':
      return { label: m.chatAttachmentUploading, tone: 'blue' };
    case 'queued':
      return { label: m.offlineEditQueued, tone: 'gray' };
    case 'failed':
      return { label: m.chatAttachmentFailed, tone: 'red' };
    case 'ready':
      return null;
  }
}

export const ChatAttachmentCard = React.memo(function ChatAttachmentCard({
  attachment,
  canOpen = false,
  onPreviewMedia,
  onOpen,
  onRetryAttachment,
  locale = 'en',
  testID,
}: ChatAttachmentCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isMedia = isMediaAttachment(attachment);
  const isVideo = getAttachmentKind(attachment.contentType) === 'video';
  const rawPrimaryUrl = attachment.url ?? attachment.previewUrl;
  const safeUrl = resolveSafeHttpsUrl(rawPrimaryUrl);
  const safePreviewUrl = isVideo
    ? resolveSafeHttpsUrl(attachment.previewUrl)
    : resolveSafeHttpsUrl(attachment.previewUrl ?? attachment.url);
  const resetKey = `${attachment.id}\u0000${safeUrl ?? ''}\u0000${safePreviewUrl ?? ''}`;
  const [trackedResetKey, setTrackedResetKey] = useState(resetKey);
  const [imageError, setImageError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const resetKeyRef = useRef(resetKey);
  resetKeyRef.current = resetKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (trackedResetKey !== resetKey) {
    setTrackedResetKey(resetKey);
    setImageError(false);
    setActionError(null);
  }

  const { isLocked, run } = useSubmitLock();

  const sizeLabel = formatChatFileSize(attachment.sizeBytes);
  const statusBadge = resolveStatusBadge(attachment.status, locale);
  const hasUnsafeUrl =
    attachment.status === 'ready' &&
    Boolean(rawPrimaryUrl && rawPrimaryUrl.trim().length > 0) &&
    safeUrl === null;

  const handleOpenFile = useCallback(() => {
    if (!canOpen || !onOpen || attachment.status !== 'ready') return;
    if (!safeUrl) {
      setActionError(m.chatAttachmentUnsafeUrl);
      return;
    }
    const capturedResetKey = resetKeyRef.current;
    setActionError(null);
    run(async () => {
      try {
        await onOpen(attachment, safeUrl);
      } catch {
        if (mountedRef.current && resetKeyRef.current === capturedResetKey) {
          setActionError(m.chatAttachmentOpenError);
        }
      }
    });
  }, [
    attachment,
    canOpen,
    m.chatAttachmentOpenError,
    m.chatAttachmentUnsafeUrl,
    onOpen,
    run,
    safeUrl,
  ]);

  const handlePreview = useCallback(() => {
    if (!canOpen || !onPreviewMedia || attachment.status !== 'ready') return;
    if (!safeUrl) {
      setActionError(m.chatAttachmentUnsafeUrl);
      return;
    }
    setActionError(null);
    onPreviewMedia(attachment, safeUrl);
  }, [attachment, canOpen, m.chatAttachmentUnsafeUrl, onPreviewMedia, safeUrl]);

  const canRenderMediaBox =
    isMedia &&
    attachment.status === 'ready' &&
    (isVideo ? Boolean(safeUrl) : Boolean(safePreviewUrl));
  const canOpenFileRow =
    !isMedia &&
    attachment.status === 'ready' &&
    canOpen &&
    Boolean(onOpen) &&
    Boolean(safeUrl) &&
    !hasUnsafeUrl;

  const metaParts = [sizeLabel].filter(Boolean).join(' · ');
  const fileRowAccessibilityLabel = [attachment.filename, sizeLabel]
    .filter(Boolean)
    .join(', ');

  const headerContent = (
    <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
      <View
        style={[
          styles.iconWrap,
          {
            backgroundColor: theme.colors.surfaceSunken,
            borderRadius: theme.radius.sm,
          },
        ]}
        accessible={false}
      >
        <Ionicons
          name={resolveAttachmentIcon(attachment.contentType)}
          size={20}
          color={theme.colors.foreground}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>
      <View style={styles.info}>
        <Text variant="ui-sm" numberOfLines={1}>
          {attachment.filename}
        </Text>
        {metaParts.length > 0 ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {metaParts}
          </Text>
        ) : null}
      </View>
      {statusBadge ? (
        <Badge label={statusBadge.label} tone={statusBadge.tone} />
      ) : canOpenFileRow ? (
        <Ionicons
          name="download-outline"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
      ) : null}
    </View>
  );

  return (
    <Card
      padded={false}
      testID={testID ?? `chat-attachment-${attachment.id}`}
      style={[
        styles.card,
        {
          borderColor:
            attachment.status === 'failed'
              ? theme.colors.destructive
              : theme.colors.border,
          padding: theme.space['3'],
          gap: theme.space['2'],
        },
      ]}
    >
      {canRenderMediaBox ? (
        <Pressable
          testID={`chat-attachment-media-${attachment.id}`}
          disabled={!canOpen || !onPreviewMedia}
          accessibilityRole="button"
          accessibilityLabel={fileRowAccessibilityLabel}
          accessibilityState={{ disabled: !canOpen || !onPreviewMedia }}
          onPress={handlePreview}
          style={({ pressed }) => [
            styles.mediaBox,
            {
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.surfaceSunken,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {isVideo && !safePreviewUrl ? (
            <View
              style={styles.mediaFallback}
              testID={`chat-attachment-video-placeholder-${attachment.id}`}
            >
              <Ionicons
                name="videocam-outline"
                size={28}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          ) : !imageError && safePreviewUrl ? (
            <Image
              source={{ uri: safePreviewUrl }}
              resizeMode="cover"
              onError={() => setImageError(true)}
              style={styles.mediaImage}
              testID={`chat-attachment-image-${attachment.id}`}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View style={styles.mediaFallback}>
              <Ionicons
                name="image-outline"
                size={24}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
              <Text variant="small" tone="muted">
                {m.assistantMediaPreviewError}
              </Text>
            </View>
          )}
          {isVideo ? (
            <View
              style={[
                styles.videoBadge,
                {
                  backgroundColor: theme.colors.scrim,
                  borderRadius: theme.radius.full,
                },
              ]}
              accessible={false}
            >
              <Ionicons
                name="play-outline"
                size={22}
                color={theme.colors.primaryForeground}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          ) : null}
        </Pressable>
      ) : null}

      {canOpenFileRow ? (
        <Pressable
          testID={`chat-attachment-open-${attachment.id}`}
          disabled={isLocked}
          accessibilityRole="button"
          accessibilityLabel={fileRowAccessibilityLabel}
          accessibilityState={{ disabled: isLocked }}
          onPress={handleOpenFile}
          style={({ pressed }) => [
            styles.filePressable,
            {
              minHeight: theme.mobile.touchTarget,
              opacity: pressed ? 0.78 : 1,
            },
          ]}
        >
          {headerContent}
        </Pressable>
      ) : (
        headerContent
      )}

      {attachment.status === 'failed' && attachment.errorMessage ? (
        <Text variant="small" tone="destructive" accessibilityRole="alert">
          {attachment.errorMessage}
        </Text>
      ) : null}

      {hasUnsafeUrl ? (
        <Text
          variant="small"
          tone="destructive"
          accessibilityRole="alert"
          testID={`chat-attachment-unsafe-${attachment.id}`}
        >
          {m.chatAttachmentUnsafeUrl}
        </Text>
      ) : null}

      {actionError ? (
        <Text
          variant="small"
          tone="destructive"
          accessibilityRole="alert"
          testID={`chat-attachment-action-error-${attachment.id}`}
        >
          {actionError}
        </Text>
      ) : null}

      {attachment.status === 'failed' && onRetryAttachment ? (
        <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
          <Button
            label={m.chatRetry}
            variant="outline"
            size="sm"
            onPress={() => onRetryAttachment(attachment.id)}
            testID={`chat-attachment-retry-${attachment.id}`}
          />
        </View>
      ) : null}
    </Card>
  );
});

export interface ChatPendingAttachmentsStripProps {
  attachments: readonly ChatAttachmentItemData[];
  onRemove?: (attachmentId: string) => void;
  onRetry?: (attachmentId: string) => void;
  disabled?: boolean;
  locale?: Locale;
}

export const ChatPendingAttachmentsStrip = React.memo(
  function ChatPendingAttachmentsStrip({
    attachments,
    onRemove,
    onRetry,
    disabled = false,
    locale = 'en',
  }: ChatPendingAttachmentsStripProps) {
    const theme = useTheme();
    const m = getMessages(locale);

    if (attachments.length === 0) return null;

    return (
      <View
        testID="chat-pending-attachments"
        style={[styles.pendingStrip, { gap: theme.space['2'] }]}
      >
        {attachments.map((attachment) => {
          const sizeLabel = formatChatFileSize(attachment.sizeBytes);
          const badge = resolveStatusBadge(attachment.status, locale);
          return (
            <View
              key={attachment.id}
              testID={`chat-pending-attachment-${attachment.id}`}
              style={[
                styles.pendingChip,
                {
                  backgroundColor: theme.colors.surfaceSunken,
                  borderColor:
                    attachment.status === 'failed'
                      ? theme.colors.destructive
                      : theme.colors.border,
                  borderRadius: theme.radius.md,
                  paddingLeft: theme.space['3'],
                  paddingRight: theme.space['1'],
                  paddingVertical: theme.space['1'],
                  gap: theme.space['2'],
                },
              ]}
            >
              <Ionicons
                name={resolveAttachmentIcon(attachment.contentType)}
                size={16}
                color={theme.colors.foreground}
                accessible={false}
                importantForAccessibility="no"
              />
              <View style={styles.pendingInfo}>
                <Text variant="small" numberOfLines={1}>
                  {attachment.filename}
                </Text>
                {sizeLabel ? (
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {sizeLabel}
                  </Text>
                ) : null}
              </View>
              {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
              {attachment.status === 'failed' && onRetry ? (
                <IconButton
                  icon="refresh-outline"
                  size={16}
                  accessibilityLabel={m.chatRetry}
                  disabled={disabled}
                  onPress={() => onRetry(attachment.id)}
                  testID={`chat-pending-retry-${attachment.id}`}
                />
              ) : null}
              {onRemove ? (
                <IconButton
                  icon="close"
                  size={16}
                  accessibilityLabel={formatMessage(
                    m.chatAttachmentRemove,
                    { name: attachment.filename },
                    locale
                  )}
                  disabled={disabled}
                  onPress={() => onRemove(attachment.id)}
                  testID={`chat-pending-remove-${attachment.id}`}
                />
              ) : null}
            </View>
          );
        })}
      </View>
    );
  }
);

const styles = StyleSheet.create({
  card: {
    width: '100%',
  },
  mediaBox: {
    width: '100%',
    height: 170,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaImage: {
    width: '100%',
    height: '100%',
  },
  mediaFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: 12,
  },
  videoBadge: {
    position: 'absolute',
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filePressable: {
    justifyContent: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    flex: 1,
    gap: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  pendingStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  pendingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    maxWidth: '100%',
  },
  pendingInfo: {
    flexShrink: 1,
    maxWidth: 160,
  },
});
