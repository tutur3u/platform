import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, TextField } from '../../ui';
import { SLIDES_TITLE_MAX_LENGTH } from './slidesDeckLogic';

export interface SlidesEditorDialogsProps {
  locale: Locale;
  conflictOpen: boolean;
  conflictReloading: boolean;
  conflictError: string | null;
  onConfirmOpenLatest: () => void;
  onCancelConflict: () => void;
  discardOpen: boolean;
  onConfirmDiscard: () => void;
  onCancelDiscard: () => void;
  renameOpen: boolean;
  renameValue: string;
  renameValidationError: string | null;
  renameSubmitError: string | null;
  renameSaving: boolean;
  onChangeRenameValue: (text: string) => void;
  onConfirmRename: () => void;
  onCancelRename: () => void;
}

export function SlidesEditorDialogs({
  locale,
  conflictOpen,
  conflictReloading,
  conflictError,
  onConfirmOpenLatest,
  onCancelConflict,
  discardOpen,
  onConfirmDiscard,
  onCancelDiscard,
  renameOpen,
  renameValue,
  renameValidationError,
  renameSubmitError,
  renameSaving,
  onChangeRenameValue,
  onConfirmRename,
  onCancelRename,
}: SlidesEditorDialogsProps) {
  const m = getMessages(locale);

  return (
    <>
      <Dialog
        testID="slides-conflict-dialog"
        visible={conflictOpen}
        title={m.officeConflictTitle}
        description={m.officeConflictDescription}
        confirmLabel={m.officeConflictOpenLatest}
        cancelLabel={m.commonCancel}
        confirmLoading={conflictReloading}
        onConfirm={onConfirmOpenLatest}
        onCancel={onCancelConflict}
      >
        {conflictError ? (
          <Banner
            testID="slides-conflict-error"
            tone="error"
            title={conflictError}
          />
        ) : null}
      </Dialog>

      <Dialog
        testID="slides-discard-dialog"
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={onConfirmDiscard}
        onCancel={onCancelDiscard}
      />

      <Dialog
        testID="slides-rename-dialog"
        visible={renameOpen}
        title={m.officeRename}
        confirmLabel={m.officeRename}
        cancelLabel={m.commonCancel}
        confirmLoading={renameSaving}
        onConfirm={onConfirmRename}
        onCancel={onCancelRename}
      >
        {renameSubmitError ? (
          <Banner
            testID="slides-rename-error"
            tone="error"
            title={renameSubmitError}
          />
        ) : null}
        <TextField
          testID="slides-rename-input"
          label={m.officeTitleLabel}
          placeholder={m.officeSlidesTitlePlaceholder}
          value={renameValue}
          onChangeText={onChangeRenameValue}
          errorText={renameValidationError ?? undefined}
          editable={!renameSaving}
          maxLength={SLIDES_TITLE_MAX_LENGTH}
          onSubmitEditing={onConfirmRename}
        />
      </Dialog>
    </>
  );
}
