import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, TextField, useTheme } from '../../ui';

export interface SheetConflictDialogProps {
  visible: boolean;
  loading?: boolean;
  errorText?: string | null;
  locale?: Locale;
  onOpenLatest: () => void;
  onCancel: () => void;
}

/**
 * Shown when a save loses the optimistic-lock race (HTTP 409).
 * Matches Flutter's `confirmOfficeOpenLatest`: never overwrites silently,
 * keeps the user's draft on Cancel, and reloads latest on confirm.
 */
export function SheetConflictDialog({
  visible,
  loading = false,
  errorText,
  locale = 'en',
  onOpenLatest,
  onCancel,
}: SheetConflictDialogProps) {
  const m = getMessages(locale);

  return (
    <Dialog
      testID="sheet-conflict-dialog"
      visible={visible}
      title={m.officeConflictTitle}
      description={m.officeConflictDescription}
      confirmLabel={m.officeConflictOpenLatest}
      cancelLabel={m.commonCancel}
      confirmLoading={loading}
      onConfirm={onOpenLatest}
      onCancel={onCancel}
    >
      {errorText ? (
        <Banner testID="sheet-conflict-error" tone="error" title={errorText} />
      ) : null}
    </Dialog>
  );
}

export interface SheetDiscardDialogProps {
  visible: boolean;
  locale?: Locale;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Shown before leaving a workbook with unsaved changes. */
export function SheetDiscardDialog({
  visible,
  locale = 'en',
  onDiscard,
  onCancel,
}: SheetDiscardDialogProps) {
  const m = getMessages(locale);

  return (
    <Dialog
      testID="sheet-discard-dialog"
      visible={visible}
      title={m.officeDiscardTitle}
      description={m.officeDiscardMessage}
      confirmLabel={m.officeDiscard}
      cancelLabel={m.commonCancel}
      destructive
      onConfirm={onDiscard}
      onCancel={onCancel}
    />
  );
}

export interface SheetRenameDialogProps {
  visible: boolean;
  value: string;
  loading?: boolean;
  errorText?: string | null;
  locale?: Locale;
  onChangeText: (next: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Renames the workbook title (matches Flutter's inline shell title rename). */
export function SheetRenameDialog({
  visible,
  value,
  loading = false,
  errorText,
  locale = 'en',
  onChangeText,
  onConfirm,
  onCancel,
}: SheetRenameDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Dialog
      testID="sheet-rename-dialog"
      visible={visible}
      title={m.officeRename}
      confirmLabel={m.commonSave}
      cancelLabel={m.commonCancel}
      confirmLoading={loading}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <View style={{ gap: theme.space['2'] }}>
        {errorText ? (
          <Banner testID="sheet-rename-error" tone="error" title={errorText} />
        ) : null}
        <TextField
          testID="sheet-rename-input"
          label={m.officeTitleLabel}
          placeholder={m.officeSheetsTitlePlaceholder}
          value={value}
          onChangeText={onChangeText}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={onConfirm}
        />
      </View>
    </Dialog>
  );
}
