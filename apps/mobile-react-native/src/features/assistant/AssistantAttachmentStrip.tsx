import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  assistantAttachmentFailureMessage,
  inspectAssistantAttachment,
} from './assistantAttachments';
import type {
  AssistantChatAttachment,
  AssistantOpenLinkHandler,
  InspectedAssistantAttachment,
  SafeToolLink,
} from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export interface AssistantAttachmentStripProps {
  /** Required account + workspace key; resets preview/confirmation state on change. */
  scopeKey: string;
  conversationId?: string | null;
  attachments: readonly AssistantChatAttachment[];
  locale?: Locale;
  horizontal?: boolean;
  offline?: boolean;
  onRemove?: (attachmentId: string) => void | Promise<void>;
  onRetry?: (attachmentId: string) => void | Promise<void>;
  onOpenDocument?: AssistantOpenLinkHandler;
  /** Optional safe native media preview renderer for verified video/audio attachments. */
  renderMediaPreview?: (
    inspected: InspectedAssistantAttachment
  ) => React.ReactNode;
  testID?: string;
}

/**
 * Displays attached files with name, inspected type, and formatted size.
 * - Sender MIME type is never trusted alone (cross-checked with extension and optional byte sniffing).
 * - Upload progress replaces thumbnail while uploading (matching Flutter).
 * - Retry is offered only for retryable failures (`network`, `server`) and locked against double taps.
 * - Remote documents open only via callback after HTTPS non-local validation and host confirmation.
 */
export function AssistantAttachmentStrip({
  scopeKey,
  conversationId = null,
  attachments,
  locale = 'en',
  horizontal = false,
  offline = false,
  onRemove,
  onRetry,
  onOpenDocument,
  renderMediaPreview,
  testID = 'assistant-attachment-strip',
}: AssistantAttachmentStripProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const actionLock = useSubmitLock();
  const epochRef = useRef(0);

  const [previewItem, setPreviewItem] =
    useState<InspectedAssistantAttachment | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [pendingDocLink, setPendingDocLink] = useState<SafeToolLink | null>(
    null
  );
  const [retryingIds, setRetryingIds] = useState<readonly string[]>([]);

  useEffect(() => {
    epochRef.current += 1;
    setPreviewItem(null);
    setPreviewFailed(false);
    setPendingDocLink(null);
    setRetryingIds([]);
  }, [scopeKey, conversationId]);

  const inspectedList = useMemo(
    () =>
      attachments.map((raw) => ({
        raw,
        inspected: inspectAssistantAttachment(raw, locale),
      })),
    [attachments, locale]
  );

  if (attachments.length === 0) return null;

  const handleRetry = (attachmentId: string) => {
    if (!onRetry || offline || retryingIds.includes(attachmentId)) return;
    const captured = epochRef.current;
    setRetryingIds((prev) =>
      prev.includes(attachmentId) ? prev : [...prev, attachmentId]
    );
    actionLock.run(async () => {
      try {
        await onRetry(attachmentId);
      } finally {
        if (epochRef.current === captured) {
          setRetryingIds((prev) => prev.filter((id) => id !== attachmentId));
        }
      }
    });
  };

  const handleRemove = (attachmentId: string) => {
    if (!onRemove) return;
    const captured = epochRef.current;
    actionLock.run(async () => {
      if (epochRef.current !== captured) return;
      await onRemove(attachmentId);
    });
  };

  const handleTapItem = (
    raw: AssistantChatAttachment,
    inspected: InspectedAssistantAttachment
  ) => {
    if (inspected.retryable && onRetry && !offline) {
      handleRetry(raw.id);
      return;
    }
    if (raw.uploadState === 'uploading') return;
    if (inspected.canPreviewMedia) {
      setPreviewFailed(false);
      setPreviewItem(inspected);
      return;
    }
    if (inspected.safeDocumentLink && onOpenDocument) {
      const verified = resolveSafeToolUrl(inspected.safeDocumentLink.href);
      if (verified) setPendingDocLink(verified);
    }
  };

  const cards = inspectedList.map(({ raw, inspected }) => {
    const isUploading = raw.uploadState === 'uploading';
    const isFailed = raw.uploadState === 'error';
    const isRetrying = retryingIds.includes(raw.id);
    const uploadStatusLabel = isUploading
      ? raw.uploadProgress === null || raw.uploadProgress === undefined
        ? m.assistantAttachmentPreparing
        : formatMessage(
            m.assistantAttachmentUploadingPercent,
            {
              percent: Math.round(
                Math.max(0, Math.min(1, raw.uploadProgress)) * 100
              ),
            },
            locale
          )
      : null;

    const failureReason = isFailed
      ? assistantAttachmentFailureMessage(raw.failure, locale)
      : null;

    const metaLabel = formatMessage(
      m.assistantAttachmentMeta,
      { type: inspected.typeLabel, size: inspected.sizeLabel },
      locale
    );

    const canTapCard =
      (inspected.retryable && Boolean(onRetry) && !offline) ||
      (!isUploading &&
        (inspected.canPreviewMedia ||
          (inspected.safeDocumentLink !== null && Boolean(onOpenDocument))));

    return (
      <Card
        key={raw.id}
        testID={`assistant-attachment-${raw.id}`}
        padded={false}
        onPress={canTapCard ? () => handleTapItem(raw, inspected) : undefined}
        accessibilityLabel={`${inspected.displayName}, ${metaLabel}`}
        style={[
          styles.card,
          {
            padding: theme.space['2'],
            gap: theme.space['1.5'],
          },
        ]}
      >
        <View style={[styles.row, { gap: theme.space['2'] }]}>
          {isUploading ? (
            <View
              testID={`assistant-attachment-spinner-${raw.id}`}
              style={styles.thumbSlot}
            >
              <ActivityIndicator size="small" color={theme.colors.primary} />
            </View>
          ) : inspected.category === 'image' &&
            inspected.canPreviewMedia &&
            inspected.safeMediaUrl ? (
            <Image
              testID={`assistant-attachment-thumb-${raw.id}`}
              source={{ uri: inspected.safeMediaUrl }}
              style={[styles.thumbImage, { borderRadius: theme.radius.sm }]}
              accessibilityLabel={inspected.displayName}
            />
          ) : null}

          <View style={styles.metaColumn}>
            <Text variant="ui-sm" numberOfLines={1}>
              {inspected.displayName}
            </Text>
            <Text
              testID={`assistant-attachment-meta-${raw.id}`}
              variant="small"
              tone="muted"
              numberOfLines={1}
            >
              {metaLabel}
            </Text>
          </View>

          {onRemove ? (
            <IconButton
              testID={`assistant-attachment-remove-${raw.id}`}
              icon="close"
              size={16}
              accessibilityLabel={`${m.commonDelete}: ${inspected.displayName}`}
              onPress={() => handleRemove(raw.id)}
            />
          ) : null}
        </View>

        <View style={[styles.badgeRow, { gap: theme.space['1'] }]}>
          {uploadStatusLabel ? (
            <Badge
              testID={`assistant-attachment-progress-${raw.id}`}
              label={uploadStatusLabel}
              tone="blue"
            />
          ) : null}
          {inspected.typeMismatch || inspected.unsafeType ? (
            <Badge
              testID={`assistant-attachment-mismatch-${raw.id}`}
              label={m.assistantAttachmentTypeMismatch}
              tone="orange"
            />
          ) : null}
          {isFailed ? (
            <Badge
              testID={`assistant-attachment-error-${raw.id}`}
              label={m.assistantAttachmentFailedShort}
              tone="destructive"
            />
          ) : null}
          {inspected.safeDocumentLink ? (
            <Badge
              testID={`assistant-attachment-host-${raw.id}`}
              label={inspected.safeDocumentLink.host}
              tone="neutral"
            />
          ) : null}
        </View>

        {failureReason ? (
          <Text variant="small" tone="destructive">
            {failureReason}
          </Text>
        ) : null}

        {inspected.retryable && onRetry ? (
          <Button
            testID={`assistant-attachment-retry-${raw.id}`}
            label={m.assistantAttachmentRetry}
            size="sm"
            variant="outline"
            loading={isRetrying}
            disabled={offline || isRetrying || actionLock.isLocked}
            onPress={() => handleRetry(raw.id)}
          />
        ) : null}
      </Card>
    );
  });

  return (
    <View testID={testID}>
      {horizontal ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: theme.space['2'] }}
        >
          {cards}
        </ScrollView>
      ) : (
        <View style={[styles.wrap, { gap: theme.space['2'] }]}>{cards}</View>
      )}

      <Sheet
        visible={previewItem !== null}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.displayName ?? m.assistantAttachmentSheetTitle}
        closeLabel={m.commonClose}
        testID="assistant-attachment-preview-sheet"
      >
        {previewItem ? (
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="small" tone="muted">
              {formatMessage(
                m.assistantAttachmentMeta,
                { type: previewItem.typeLabel, size: previewItem.sizeLabel },
                locale
              )}
            </Text>

            {previewFailed ? (
              <Banner title={m.assistantMediaPreviewError} tone="error" />
            ) : renderMediaPreview ? (
              renderMediaPreview(previewItem)
            ) : previewItem.category === 'image' && previewItem.safeMediaUrl ? (
              <Image
                testID="assistant-attachment-preview-image"
                source={{ uri: previewItem.safeMediaUrl }}
                style={[styles.previewImage, { borderRadius: theme.radius.md }]}
                resizeMode="contain"
                onError={() => setPreviewFailed(true)}
                accessibilityLabel={previewItem.displayName}
              />
            ) : (
              <Banner
                title={m.assistantAttachmentPreviewUnavailable}
                tone="info"
              />
            )}
          </View>
        ) : null}
      </Sheet>

      <Dialog
        visible={pendingDocLink !== null}
        title={m.assistantToolLinkConfirmTitle}
        description={
          pendingDocLink
            ? formatMessage(
                m.assistantToolLinkConfirmDescription,
                { host: pendingDocLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.commonOpen}
        cancelLabel={m.commonCancel}
        onConfirm={() => {
          if (!pendingDocLink || !onOpenDocument) {
            setPendingDocLink(null);
            return;
          }
          const verified = resolveSafeToolUrl(pendingDocLink.href);
          setPendingDocLink(null);
          if (verified) {
            void onOpenDocument(verified.href, verified.host);
          }
        }}
        onCancel={() => setPendingDocLink(null)}
        testID="assistant-attachment-link-dialog"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  card: {
    minWidth: 180,
    maxWidth: 260,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaColumn: {
    flex: 1,
    gap: 2,
  },
  thumbSlot: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: 28,
    height: 28,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  previewImage: {
    width: '100%',
    height: 280,
  },
});
