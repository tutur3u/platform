import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Button, Dialog, Sheet, TextArea, useTheme } from '../../ui';
import type { AssistantMemoryItem } from './settingsTypes';

export interface AssistantMemoryDialogsProps {
  locale: Locale;
  editingMemory: AssistantMemoryItem | null;
  memoryValue: string;
  conflictLatest: string | null;
  auditWarning: boolean;
  deletingMemory: AssistantMemoryItem | null;
  busy: boolean;
  onChangeMemoryValue: (value: string) => void;
  onSaveMemory: () => void;
  onCloseEditor: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

export function AssistantMemoryDialogs({
  locale,
  editingMemory,
  memoryValue,
  conflictLatest,
  auditWarning,
  deletingMemory,
  busy,
  onChangeMemoryValue,
  onSaveMemory,
  onCloseEditor,
  onConfirmDelete,
  onCancelDelete,
}: AssistantMemoryDialogsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      <Sheet
        visible={editingMemory !== null}
        onClose={onCloseEditor}
        title={m.assistantMemoryEditTitle}
        closeLabel={m.commonClose}
        testID="assistant-memory-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {conflictLatest ? (
            <Banner
              testID="assistant-memory-conflict"
              title={m.assistantMemoryEditConflict}
              description={conflictLatest}
              tone="warning"
            />
          ) : null}
          {auditWarning ? (
            <Banner
              testID="assistant-memory-audit-warning"
              title={m.assistantMemoryEditAuditWarning}
              tone="warning"
            />
          ) : null}
          <TextArea
            testID="assistant-memory-input"
            label={m.assistantMemoryEditText}
            placeholder={m.inputPlaceholderAssistantMemory}
            maxLength={20000}
            value={memoryValue}
            onChangeText={onChangeMemoryValue}
          />
          <Button
            testID="assistant-memory-save"
            label={m.assistantMemorySaveChanges}
            variant="primary"
            loading={busy}
            disabled={busy}
            onPress={onSaveMemory}
            fullWidth
          />
        </View>
      </Sheet>

      <Dialog
        visible={deletingMemory !== null}
        title={m.assistantMemoryDeleteTitle}
        description={m.assistantMemoryDeleteDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={busy}
        onConfirm={onConfirmDelete}
        onCancel={onCancelDelete}
        testID="assistant-memory-delete-dialog"
      />
    </>
  );
}
