import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  ListRow,
  Section,
  SkeletonRows,
  useSubmitLock,
  useTheme,
  type BadgeTone,
  type ScreenStatus,
} from '../../ui';
import {
  formatAttachmentSize,
  getAttachmentIcon,
  mailAttachmentMimeType,
  resolveActionErrorMessage,
  resolveAttachmentState,
} from './organizeHelpers';
import type { MailAttachmentItem, MailAttachmentState } from './organizeTypes';

export interface MailAttachmentListProps {
  /** Account + workspace scope key; changing it resets action state and drops late responses. */
  scopeKey: string;
  /** Mailbox identifier; changing it resets action state and drops late responses. */
  mailboxId: string;
  /** Optional message identifier; changing it resets action state and drops late responses. */
  messageId?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  attachments: readonly MailAttachmentItem[];
  canDownload?: boolean;
  canRemove?: boolean;
  /** When true (composer uploads), enforce the 25 MiB upload size block. Received files remain downloadable. */
  enforceUploadLimit?: boolean;
  onOpenAttachment?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onDownloadAttachment?: (
    attachment: MailAttachmentItem
  ) => void | Promise<void>;
  onRetryAttachment?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onRemoveAttachment?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onRetry?: () => void;
}

function getStateBadgeConfig(
  state: MailAttachmentState,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (state) {
    case 'cached':
      return { label: m.mailAttachmentStateCached, tone: 'green' };
    case 'loading':
      return { label: m.mailAttachmentStateLoading, tone: 'blue' };
    case 'downloading':
      return { label: m.mailAttachmentStateDownloading, tone: 'blue' };
    case 'uploading':
      return { label: m.mailAttachmentStateUploading, tone: 'blue' };
    case 'offline-unavailable':
      return { label: m.mailAttachmentStateOffline, tone: 'orange' };
    case 'error':
      return { label: m.mailAttachmentStateFailed, tone: 'red' };
    case 'oversize':
      return { label: m.mailAttachmentStateOversize, tone: 'red' };
    case 'ready':
    default:
      return { label: m.mailAttachmentStateReady, tone: 'gray' };
  }
}

export function MailAttachmentList({
  scopeKey,
  mailboxId,
  messageId = '',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  attachments,
  canDownload = false,
  canRemove = false,
  enforceUploadLimit = false,
  onOpenAttachment,
  onDownloadAttachment,
  onRetryAttachment,
  onRemoveAttachment,
  onRetry,
}: MailAttachmentListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const scopeIdentity = `${scopeKey}:${mailboxId}:${messageId}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;

  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAttachmentId, setBusyAttachmentId] = useState<string | null>(null);

  useEffect(() => {
    setActionError(null);
    setBusyAttachmentId(null);
  }, [scopeIdentity]);

  const actionLock = useSubmitLock();

  const runAttachmentAction = useCallback(
    (
      attachment: MailAttachmentItem,
      handler: (item: MailAttachmentItem) => void | Promise<void>
    ) => {
      if (actionLock.isLocked) return;
      const submitScope = activeScopeRef.current;
      setActionError(null);
      setBusyAttachmentId(attachment.id);
      actionLock.run(async () => {
        try {
          await handler(attachment);
        } catch (error: unknown) {
          if (activeScopeRef.current !== submitScope) return;
          setActionError(resolveActionErrorMessage(error, m.mailActionFailed));
        } finally {
          if (activeScopeRef.current === submitScope) {
            setBusyAttachmentId(null);
          }
        }
      });
    },
    [actionLock, m.mailActionFailed]
  );

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID="mail-attachments-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.mailTitle}
        description={m.mailAccessRequired}
      />
    );
  }

  const hasSavedContent = attachments.length > 0;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  if (
    offline &&
    !hasSavedContent &&
    (effectiveStatus === 'empty' || effectiveStatus === 'error')
  ) {
    return (
      <EmptyState
        testID="mail-attachments-offline"
        icon="cloud-offline-outline"
        tone="orange"
        title={m.screenOfflineTitle}
        description={m.screenOfflineDescription}
        actionLabel={onRetry ? m.commonRetry : undefined}
        onAction={onRetry}
      />
    );
  }

  if (effectiveStatus === 'loading' && !(offline && hasSavedContent)) {
    return <SkeletonRows count={3} loadingLabel={m.commonLoading} />;
  }

  if (effectiveStatus === 'error' && !(offline && hasSavedContent)) {
    return (
      <ErrorState
        testID="mail-attachments-error"
        title={m.mailLoadFailed}
        description={m.mailLoadFailedDescription}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }

  if (effectiveStatus === 'empty') {
    return (
      <EmptyState
        testID="mail-attachments-empty"
        icon="attach-outline"
        tone="blue"
        title={m.mailNoAttachments}
      />
    );
  }

  const sectionTitle = formatMessage(
    m.mailAttachmentCount,
    { count: attachments.length },
    locale
  );

  return (
    <View testID="mail-attachment-list" style={{ gap: theme.space['3'] }}>
      {offline ? (
        <Banner
          testID="mail-attachments-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {errorBanner ? (
        <Banner
          testID="mail-attachments-error-banner"
          tone="error"
          title={errorBanner}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {actionError ? (
        <Banner
          testID="mail-attachments-action-error"
          tone="error"
          title={actionError}
        />
      ) : null}

      <Section title={sectionTitle}>
        {attachments.map((attachment, idx) => {
          const fileName =
            attachment.fileName.trim() || m.mailAttachmentFallbackName;
          const mime = mailAttachmentMimeType(attachment.contentType);
          const sizeText =
            attachment.sizeLabel?.trim() ||
            formatAttachmentSize(attachment.sizeBytes, locale);
          const effectiveState = resolveAttachmentState(attachment, offline, {
            isUpload: enforceUploadLimit,
          });
          const isRowBusy =
            busyAttachmentId === attachment.id ||
            effectiveState === 'loading' ||
            effectiveState === 'downloading' ||
            effectiveState === 'uploading';
          const badge = getStateBadgeConfig(effectiveState, m);

          const canOpenRow =
            Boolean(onOpenAttachment) &&
            !actionLock.isLocked &&
            !isRowBusy &&
            (effectiveState === 'ready' || effectiveState === 'cached');

          const canTriggerDownload =
            canDownload &&
            Boolean(onDownloadAttachment) &&
            !actionLock.isLocked &&
            !isRowBusy &&
            effectiveState !== 'offline-unavailable' &&
            effectiveState !== 'oversize';

          const retryHandler = onRetryAttachment ?? onOpenAttachment;
          const canTriggerRetry =
            effectiveState === 'error' &&
            Boolean(retryHandler) &&
            !actionLock.isLocked &&
            !offline;

          const metadataParts = [mime, sizeText].filter(
            (part) => part.length > 0
          );
          if (effectiveState === 'error' && attachment.errorMessage?.trim()) {
            metadataParts.push(attachment.errorMessage.trim());
          }
          const subtitle =
            metadataParts.length > 0 ? metadataParts.join(' · ') : undefined;

          return (
            <ListRow
              key={attachment.id}
              testID={`mail-attachment-row-${attachment.id}`}
              title={fileName}
              subtitle={subtitle}
              leadingIcon={getAttachmentIcon(attachment.contentType)}
              disabled={
                !canOpenRow &&
                effectiveState !== 'error' &&
                !canRemove &&
                !canTriggerDownload
              }
              divider={idx < attachments.length - 1}
              onPress={
                canOpenRow && onOpenAttachment
                  ? () => runAttachmentAction(attachment, onOpenAttachment)
                  : undefined
              }
              accessibilityLabel={[fileName, sizeText, badge.label]
                .filter(Boolean)
                .join(', ')}
              trailing={
                <View style={[styles.trailing, { gap: theme.space['1'] }]}>
                  <Badge
                    testID={`mail-attachment-state-${attachment.id}`}
                    label={badge.label}
                    tone={badge.tone}
                    calm
                  />
                  {canTriggerRetry && retryHandler ? (
                    <Button
                      testID={`mail-attachment-retry-${attachment.id}`}
                      label={m.commonRetry}
                      variant="outline"
                      size="sm"
                      onPress={() =>
                        runAttachmentAction(attachment, retryHandler)
                      }
                    />
                  ) : null}
                  {canTriggerDownload && onDownloadAttachment ? (
                    <IconButton
                      testID={`mail-attachment-download-${attachment.id}`}
                      icon="download-outline"
                      accessibilityLabel={`${m.mailDownload}: ${fileName}`}
                      disabled={actionLock.isLocked}
                      onPress={() =>
                        runAttachmentAction(attachment, onDownloadAttachment)
                      }
                    />
                  ) : null}
                  {canRemove && onRemoveAttachment ? (
                    <IconButton
                      testID={`mail-attachment-remove-${attachment.id}`}
                      icon="close"
                      accessibilityLabel={`${m.mailRemoveAttachment}: ${fileName}`}
                      disabled={actionLock.isLocked || isRowBusy}
                      onPress={() =>
                        runAttachmentAction(attachment, onRemoveAttachment)
                      }
                    />
                  ) : null}
                </View>
              }
            />
          );
        })}
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
});
