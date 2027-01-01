import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Dialog, IconButton, useSubmitLock } from '../../ui';

export interface NoteReadActionsProps {
  readonly locale: Locale;
  readonly archived: boolean;
  /** Left out where the note cannot be changed here. */
  readonly onEdit?: () => void;
  readonly onToggleArchive?: () => Promise<unknown>;
  readonly onDelete?: () => Promise<unknown>;
}

/** What can be done with the open note. One thing at a time. */
export function NoteReadActions({
  locale,
  archived,
  onEdit,
  onToggleArchive,
  onDelete,
}: NoteReadActionsProps) {
  const m = getMessages(locale);
  /** Deletes the note as it was when the person was asked. */
  const [asked, setAsked] = useState<(() => Promise<unknown>) | null>(null);
  const { isLocked, run } = useSubmitLock();
  return (
    <View style={styles.row}>
      {onEdit ? (
        <IconButton
          icon="create-outline"
          accessibilityLabel={m.notesEdit}
          disabled={isLocked}
          onPress={onEdit}
          testID="note-edit"
        />
      ) : null}
      {onToggleArchive ? (
        <IconButton
          icon={archived ? 'arrow-undo-outline' : 'archive-outline'}
          accessibilityLabel={archived ? m.notesRestore : m.notesArchive}
          disabled={isLocked}
          onPress={() => run(onToggleArchive)}
          testID="note-toggle-archive"
        />
      ) : null}
      {onDelete ? (
        <IconButton
          icon="trash-outline"
          accessibilityLabel={m.notesDelete}
          disabled={isLocked}
          onPress={() => setAsked(() => onDelete)}
          testID="note-delete"
        />
      ) : null}
      <Dialog
        testID="note-delete-dialog"
        visible={asked !== null}
        title={m.notesDelete}
        description={m.notesDeleteDescription}
        confirmLabel={m.commonDelete}
        confirmTestID="note-delete-confirm"
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setAsked(null)}
        onConfirm={() => {
          // A security check could not open over this dialog.
          setAsked(null);
          if (asked) run(asked);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
