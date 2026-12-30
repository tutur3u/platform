import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Button, Checkbox, Sheet, useTheme } from '../../ui';
import type { RecycleBinTask } from './boardTrashTypes';

export interface BoardRecycleBinDeleteConfirmSheetProps {
  visible: boolean;
  selectedTasks: readonly RecycleBinTask[];
  confirmed: boolean;
  busy: boolean;
  locale: Locale;
  onChangeConfirmed: (checked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function BoardRecycleBinDeleteConfirmSheet({
  visible,
  selectedTasks,
  confirmed,
  busy,
  locale,
  onChangeConfirmed,
  onConfirm,
  onCancel,
}: BoardRecycleBinDeleteConfirmSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const count = selectedTasks.length;
  const singleName =
    count === 1
      ? selectedTasks[0]?.name?.trim() || m.taskBoardDetailUntitledTask
      : '';
  const namesSummary = selectedTasks
    .map((task) => task.name?.trim() || m.taskBoardDetailUntitledTask)
    .join(', ');

  return (
    <Sheet
      testID="recycle-bin-delete-confirm"
      visible={visible}
      onClose={() => {
        if (!busy) onCancel();
      }}
      dismissDisabled={busy}
      title={formatMessage(
        m.boardTrashDeleteSelectedTitle,
        { count, name: singleName },
        locale
      )}
      closeLabel={m.commonClose}
      footer={
        <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
          <Button
            testID="recycle-bin-delete-cancel"
            label={m.commonCancel}
            variant="primary"
            disabled={busy}
            onPress={onCancel}
            style={styles.flex}
          />
          <Button
            testID="recycle-bin-delete-confirm-forever"
            label={m.taskBoardDetailDeleteForever}
            variant="destructive"
            icon="trash-outline"
            loading={busy}
            disabled={!confirmed || busy}
            onPress={onConfirm}
            style={styles.flex}
          />
        </View>
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        <Banner
          tone="warning"
          title={formatMessage(
            m.boardTrashDeleteSelectedDescription,
            { count, name: singleName, names: namesSummary },
            locale
          )}
        />
        <Checkbox
          testID="recycle-bin-delete-permanent-check"
          checked={confirmed}
          disabled={busy}
          label={formatMessage(
            m.boardTrashConfirmPermanentTasksCheck,
            { count, name: singleName },
            locale
          )}
          onChange={onChangeConfirmed}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
