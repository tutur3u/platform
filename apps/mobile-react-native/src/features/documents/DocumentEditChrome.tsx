import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Banner, Dialog, Text, useTheme } from '../../ui';
import type { DocumentEditSaveState } from './editTypes';

export interface DocumentSaveStatusBarProps {
  locale?: Locale;
  saveState: DocumentEditSaveState;
  saveError?: string | null;
  isUnsupportedReadOnly?: boolean;
  onRetrySave?: () => void;
  onOpenLatest?: () => void;
  testID?: string;
}

/**
 * Displays the document save status (`saving`, `saved`, `offline`, `failed`, `conflict`)
 * and read-only warning for documents with unsupported formatting.
 */
export function DocumentSaveStatusBar({
  locale = 'en',
  saveState,
  saveError,
  isUnsupportedReadOnly = false,
  onRetrySave,
  onOpenLatest,
  testID = 'document-edit-status',
}: DocumentSaveStatusBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!isUnsupportedReadOnly && saveState === 'idle') {
    return null;
  }

  return (
    <View testID={testID} style={{ gap: theme.space['2'] }}>
      {isUnsupportedReadOnly ? (
        <Banner
          testID="document-readonly-unsupported-banner"
          tone="info"
          icon="lock-closed-outline"
          title={m.documentsReadOnlyUnsupportedTitle}
          description={m.documentsReadOnlyUnsupportedDescription}
        />
      ) : null}

      {saveState === 'saving' ? (
        <View style={[styles.inlineRow, { gap: theme.space['2'] }]}>
          <Badge
            testID="document-save-state-saving"
            label={m.documentsSaving}
            tone="blue"
            calm
          />
        </View>
      ) : null}

      {saveState === 'saved' ? (
        <Text testID="document-save-state-saved" variant="small" tone="muted">
          {m.documentsSaved}
        </Text>
      ) : null}

      {saveState === 'offline' ? (
        <Banner
          testID="document-save-state-offline"
          tone="offline"
          title={m.documentsSaveOffline}
        />
      ) : null}

      {saveState === 'failed' ? (
        <Banner
          testID="document-save-state-failed"
          tone="error"
          title={saveError?.trim() || m.documentsSaveError}
          actionLabel={onRetrySave ? m.commonRetry : undefined}
          onAction={onRetrySave}
        />
      ) : null}

      {saveState === 'conflict' ? (
        <Banner
          testID="document-save-state-conflict"
          tone="warning"
          title={m.officeConflictTitle}
          description={m.officeConflictDescription}
          actionLabel={onOpenLatest ? m.officeConflictOpenLatest : undefined}
          onAction={onOpenLatest}
        />
      ) : null}
    </View>
  );
}

export interface DocumentLeaveConfirmDialogProps {
  visible: boolean;
  locale?: Locale;
  onDiscard: () => void;
  onCancel: () => void;
  testID?: string;
}

/**
 * Confirmation dialog shown before leaving a document with unsaved edits.
 */
export function DocumentLeaveConfirmDialog({
  visible,
  locale = 'en',
  onDiscard,
  onCancel,
  testID = 'document-leave-dialog',
}: DocumentLeaveConfirmDialogProps) {
  const m = getMessages(locale);

  return (
    <Dialog
      visible={visible}
      title={m.officeDiscardTitle}
      description={m.officeDiscardMessage}
      confirmLabel={m.officeDiscard}
      cancelLabel={m.commonCancel}
      destructive
      onConfirm={onDiscard}
      onCancel={onCancel}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
