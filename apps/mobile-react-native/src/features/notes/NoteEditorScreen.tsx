import React, { useEffect, useMemo, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { NoteDraft } from './types';

/** As the server counts. */
const MAX_TITLE_LENGTH = 255;

export interface NoteEditorScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  initialNote?: NoteDraft & { archived?: boolean };
  /** Shown in place of a text that cannot be changed here. */
  fixedBody?: string;
  /** Why the note was not saved. */
  problem?: string | null;
  /** True when `initialNote` is itself a text that was never saved. */
  unsaved?: boolean;
  /** What would be lost if the screen went away now; null when nothing. */
  onDraftChange?: (draft: NoteDraft | null) => void;
  saving?: boolean;
  onSave: (draft: NoteDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onToggleArchive?: () => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function NoteEditorScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  initialNote,
  fixedBody,
  problem,
  unsaved = false,
  onDraftChange,
  saving = false,
  onSave,
  onSaveError,
  onToggleArchive,
  onDelete,
  onActionError,
  onRetry,
  onBack,
}: NoteEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo(
    () => ({
      title: initialNote?.title ?? '',
      body: initialNote?.body ?? '',
    }),
    [initialNote?.title, initialNote?.body]
  );

  const {
    values,
    isDirty: isChanged,
    updateField,
  } = useHydratedDraft({
    source: sourceDraft,
    ready: status === 'ready',
    identity: initialNote?.id ?? 'new',
  });

  const isDirty = isChanged || unsaved;
  useEffect(() => onDraftChange?.(isDirty ? values : null));

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const saveLock = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });
  const archiveLock = useSubmitLock({ onError: onActionError ?? onSaveError });
  const deleteLock = useSubmitLock({ onError: onActionError ?? onSaveError });

  const anyLocked =
    saveLock.isLocked || archiveLock.isLocked || deleteLock.isLocked;

  const handleBack = () => {
    if (!onBack || anyLocked) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onBack();
    }
  };

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (confirmDeleteOpen) setConfirmDeleteOpen(false);
        else if (confirmDiscardOpen) setConfirmDiscardOpen(false);
        else handleBack();
        return true;
      }
    );
    return () => subscription.remove();
  });

  const isBlank =
    !initialNote?.id && !values.title.trim() && !values.body.trim();

  const handleSave = () => {
    if (anyLocked || isBlank) return;
    saveLock.run(() =>
      onSave({
        id: initialNote?.id,
        title: values.title.trim(),
        body: values.body,
      })
    );
  };

  const isArchived = Boolean(initialNote?.archived);

  return (
    <Screen
      title={initialNote?.id ? m.notesEdit : m.notesNew}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      headerRight={
        <View style={styles.headerActions}>
          {initialNote?.id && onToggleArchive ? (
            <IconButton
              icon={isArchived ? 'arrow-undo-outline' : 'archive-outline'}
              accessibilityLabel={isArchived ? m.notesRestore : m.notesArchive}
              disabled={anyLocked}
              onPress={() => archiveLock.run(() => onToggleArchive())}
              testID="note-toggle-archive"
            />
          ) : null}
          {initialNote?.id && onDelete ? (
            <IconButton
              icon="trash-outline"
              accessibilityLabel={m.notesDelete}
              disabled={anyLocked}
              onPress={() => setConfirmDeleteOpen(true)}
              testID="note-delete"
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          initialNote !== undefined ||
          values.title.length > 0 ||
          values.body.length > 0
        }
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.notesEmpty,
          errorTitle: m.notesSaveError,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          <TextField
            label={m.notesTitlePlaceholder}
            value={values.title}
            onChangeText={(next) => updateField('title', next)}
            placeholder={m.notesTitlePlaceholder}
            editable={!anyLocked}
            maxLength={MAX_TITLE_LENGTH}
            testID="note-title-input"
          />

          {fixedBody ? (
            <Text variant="body-sm" tone="muted">
              {fixedBody}
            </Text>
          ) : (
            <TextArea
              label={m.notesTitle}
              value={values.body}
              onChangeText={(next) => updateField('body', next)}
              placeholder={m.notesStartWriting}
              editable={!anyLocked}
              minHeight={180}
              testID="note-body-input"
            />
          )}

          {problem ? (
            <Banner testID="note-problem" title={problem} tone="error" />
          ) : null}

          <Button
            label={m.commonSave}
            loading={saveLock.isLocked}
            disabled={anyLocked || isBlank}
            onPress={handleSave}
            fullWidth
            testID="note-save"
          />
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        testID="note-delete-dialog"
        visible={confirmDeleteOpen}
        title={m.notesDelete}
        description={m.notesDeleteDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          if (!onDelete) return;
          deleteLock.run(async () => {
            await onDelete();
            setConfirmDeleteOpen(false);
          });
        }}
      />

      <Dialog
        testID="note-discard-dialog"
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
