import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  ErrorState,
  Section,
  SkeletonRows,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { MailAttachmentItem } from './organizeTypes';
import { MailAttachmentThumbnailCard } from './MailAttachmentThumbnailCard';
import {
  computeAttachmentGridColumns,
  MAIL_MAX_AUTO_THUMBNAILS,
  sanitizeMailError,
} from './restAttachmentHelpers';
import type { MailAttachmentLoader } from './restTypes';

export interface MailAttachmentThumbnailGridProps {
  /** Account + workspace scope key; propagated to every card so late loads are ignored. */
  scopeKey: string;
  mailboxId: string;
  messageId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Pane width used to compute 1 (<400), 2 (>=400), or 3 (>=640) columns. */
  containerWidth?: number;
  attachments: readonly MailAttachmentItem[];
  onLoadLocalData?: MailAttachmentLoader;
  onPreview?: (attachment: MailAttachmentItem) => void;
  onOpenElsewhere?: (attachment: MailAttachmentItem) => void | Promise<void>;
  onRetry?: () => void;
}

export function MailAttachmentThumbnailGrid({
  scopeKey,
  mailboxId,
  messageId,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  containerWidth = 360,
  attachments,
  onLoadLocalData,
  onPreview,
  onOpenElsewhere,
  onRetry,
}: MailAttachmentThumbnailGridProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const columns = computeAttachmentGridColumns(containerWidth);

  const rows = useMemo(() => {
    const grouped: MailAttachmentItem[][] = [];
    for (let i = 0; i < attachments.length; i += columns) {
      grouped.push(attachments.slice(i, i + columns));
    }
    return grouped;
  }, [attachments, columns]);

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID="mail-attachment-grid-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.mailTitle}
        description={m.mailAccessRequired}
      />
    );
  }

  const hasSaved = attachments.length > 0;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSaved ? 'empty' : status;

  if (
    offline &&
    !hasSaved &&
    (effectiveStatus === 'empty' || effectiveStatus === 'error')
  ) {
    return (
      <EmptyState
        testID="mail-attachment-grid-offline"
        icon="cloud-offline-outline"
        tone="orange"
        title={m.screenOfflineTitle}
        description={m.screenOfflineDescription}
        actionLabel={onRetry ? m.commonRetry : undefined}
        onAction={onRetry}
      />
    );
  }

  if (effectiveStatus === 'loading' && !(offline && hasSaved)) {
    return <SkeletonRows count={3} loadingLabel={m.commonLoading} />;
  }

  if (effectiveStatus === 'error' && !(offline && hasSaved)) {
    return (
      <ErrorState
        testID="mail-attachment-grid-error"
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
        testID="mail-attachment-grid-empty"
        icon="attach-outline"
        tone="blue"
        title={m.mailNoAttachments}
      />
    );
  }

  const safeErrorBanner = errorBanner
    ? sanitizeMailError(errorBanner, m.mailActionFailed)
    : null;

  const sectionTitle = formatMessage(
    m.mailAttachmentCount,
    { count: attachments.length },
    locale
  );

  return (
    <View
      testID={`mail-attachment-grid-${columns}`}
      style={{ gap: theme.space['3'] }}
    >
      {offline ? (
        <Banner
          testID="mail-attachment-grid-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
        />
      ) : null}

      {safeErrorBanner ? (
        <Banner
          testID="mail-attachment-grid-error-banner"
          tone="error"
          title={safeErrorBanner}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      <Section title={sectionTitle} grouped={false}>
        <View style={{ gap: theme.space['3'] }}>
          {rows.map((row, rowIndex) => (
            <View
              key={rowIndex}
              style={[styles.row, { gap: theme.space['3'] }]}
            >
              {Array.from({ length: columns }, (_, colIndex) => {
                const item = row[colIndex];
                if (!item) {
                  return (
                    <View key={`spacer-${colIndex}`} style={styles.cell} />
                  );
                }
                const absoluteIndex = rowIndex * columns + colIndex;
                return (
                  <View key={item.id} style={styles.cell}>
                    <MailAttachmentThumbnailCard
                      scopeKey={scopeKey}
                      mailboxId={mailboxId}
                      messageId={item.messageId ?? messageId}
                      status="ready"
                      offline={offline}
                      locale={locale}
                      attachment={item}
                      loadThumbnail={absoluteIndex < MAIL_MAX_AUTO_THUMBNAILS}
                      onLoadLocalData={onLoadLocalData}
                      onPreview={onPreview}
                      onOpenElsewhere={onOpenElsewhere}
                    />
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  cell: {
    flex: 1,
  },
});
