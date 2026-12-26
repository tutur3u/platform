import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { MailMessageDetail } from './types';

export interface MailMessageScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  message: MailMessageDetail | null;
  canSend?: boolean;
  onReply?: () => void;
  onReplyAll?: () => void;
  onForward?: () => void;
  onArchive?: () => void | Promise<void>;
  onTrash?: () => void | Promise<void>;
  onMarkUnread?: () => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

/**
 * Renders untrusted mail strictly as plain text: no HTML rendering, no remote
 * images, and no automatic link detection.
 */
export function MailMessageScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  message,
  canSend = true,
  onReply,
  onReplyAll,
  onForward,
  onArchive,
  onTrash,
  onMarkUnread,
  onActionError,
  onRetry,
  onBack,
}: MailMessageScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmTrashOpen, setConfirmTrashOpen] = useState(false);
  const archiveLock = useSubmitLock({ onError: onActionError });
  const trashLock = useSubmitLock({ onError: onActionError });
  const unreadLock = useSubmitLock({ onError: onActionError });
  const actionBusy =
    archiveLock.isLocked || trashLock.isLocked || unreadLock.isLocked;

  const subject = message?.subject.trim() || m.mailNoSubject;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && message === null ? 'empty' : status;

  return (
    <Screen title={subject} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={message !== null}
        errorBanner={errorBanner}
        emptyIcon="mail-open-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.mailEmpty,
          errorTitle: m.mailLoadFailed,
          errorDescription: m.mailLoadFailedDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        {message ? (
          <ScrollView
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['3'],
            }}
          >
            <Banner tone="info" title={m.mailPlainTextNotice} />

            <Card>
              <View style={{ gap: theme.space['1'] }}>
                <Text variant="heading">{subject}</Text>
                <Text variant="ui-sm">
                  {`${m.mailFrom}: ${message.from || m.mailUnknownSender}`}
                </Text>
                {message.to.length > 0 ? (
                  <Text variant="small" tone="muted">
                    {`${m.mailTo}: ${message.to.join(', ')}`}
                  </Text>
                ) : null}
                {message.cc && message.cc.length > 0 ? (
                  <Text variant="small" tone="muted">
                    {`${m.mailCc}: ${message.cc.join(', ')}`}
                  </Text>
                ) : null}
                <Text variant="small" tone="muted">
                  {message.dateLabel}
                </Text>
              </View>
            </Card>

            <Card>
              <Text variant="body" selectable testID="mail-plain-body">
                {message.bodyPlainText}
              </Text>
            </Card>

            {message.attachments && message.attachments.length > 0 ? (
              <Card>
                <View style={{ gap: theme.space['2'] }}>
                  <Text variant="label" tone="muted">
                    {m.mailAttachments}
                  </Text>
                  <View style={[styles.chips, { gap: theme.space['2'] }]}>
                    {message.attachments.map((att) => (
                      <Badge
                        key={att.id}
                        label={`${att.fileName} (${att.sizeLabel})`}
                        tone="gray"
                      />
                    ))}
                  </View>
                </View>
              </Card>
            ) : null}

            <View style={[styles.actions, { gap: theme.space['2'] }]}>
              {canSend && onReply ? (
                <Button label={m.mailReply} size="sm" onPress={onReply} />
              ) : null}
              {canSend && onReplyAll ? (
                <Button
                  label={m.mailReplyAll}
                  variant="outline"
                  size="sm"
                  onPress={onReplyAll}
                />
              ) : null}
              {canSend && onForward ? (
                <Button
                  label={m.mailForward}
                  variant="outline"
                  size="sm"
                  onPress={onForward}
                />
              ) : null}
              {onArchive ? (
                <Button
                  testID="mail-message-archive"
                  label={m.mailArchive}
                  variant="secondary"
                  size="sm"
                  disabled={actionBusy}
                  loading={archiveLock.isLocked}
                  onPress={() => archiveLock.run(() => onArchive())}
                />
              ) : null}
              {onMarkUnread ? (
                <Button
                  testID="mail-message-unread"
                  label={m.mailMarkUnread}
                  variant="ghost"
                  size="sm"
                  disabled={actionBusy}
                  loading={unreadLock.isLocked}
                  onPress={() => unreadLock.run(() => onMarkUnread())}
                />
              ) : null}
              {onTrash ? (
                <Button
                  testID="mail-message-trash"
                  label={m.mailTrash}
                  variant="destructive"
                  size="sm"
                  disabled={actionBusy}
                  loading={trashLock.isLocked}
                  onPress={() => setConfirmTrashOpen(true)}
                />
              ) : null}
            </View>
          </ScrollView>
        ) : null}

        <Dialog
          testID="mail-trash-dialog"
          visible={confirmTrashOpen}
          title={m.mailTrashConfirmTitle}
          description={m.mailTrashConfirmDescription}
          confirmLabel={m.mailTrash}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={trashLock.isLocked}
          onCancel={() => setConfirmTrashOpen(false)}
          onConfirm={() => {
            if (!onTrash) return;
            trashLock.run(async () => {
              await onTrash();
              setConfirmTrashOpen(false);
            });
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
