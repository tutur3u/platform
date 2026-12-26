import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, IconButton, useTheme } from '../../ui';
import type { DriveViewMode } from './types';

export interface DriveHeaderActionsProps {
  locale: Locale;
  selecting: boolean;
  selectedCount: number;
  canManageDrive: boolean;
  viewMode: DriveViewMode;
  hasMove: boolean;
  hasDelete: boolean;
  hasCreate: boolean;
  onMoveSelected: () => void;
  onDeleteSelected: () => void;
  onDoneSelecting: () => void;
  onToggleView: () => void;
  onOpenSort: () => void;
  onOpenUsage: () => void;
  onOpenCreate: () => void;
}

export function DriveHeaderActions({
  locale,
  selecting,
  selectedCount,
  canManageDrive,
  viewMode,
  hasMove,
  hasDelete,
  hasCreate,
  onMoveSelected,
  onDeleteSelected,
  onDoneSelecting,
  onToggleView,
  onOpenSort,
  onOpenUsage,
  onOpenCreate,
}: DriveHeaderActionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (selecting) {
    return (
      <View style={[styles.row, { gap: theme.space['1'] }]}>
        {canManageDrive && hasMove ? (
          <IconButton
            icon="folder-open-outline"
            accessibilityLabel={m.driveMoveTitle}
            onPress={onMoveSelected}
            testID="drive-move-selected"
          />
        ) : null}
        {canManageDrive && hasDelete ? (
          <IconButton
            icon="trash-outline"
            variant="destructive"
            accessibilityLabel={formatMessage(
              m.driveDeleteSelected,
              { count: selectedCount },
              locale
            )}
            onPress={onDeleteSelected}
            testID="drive-delete-selected"
          />
        ) : null}
        <Button
          label={m.commonDone}
          variant="ghost"
          size="sm"
          onPress={onDoneSelecting}
          testID="drive-done-selecting"
        />
      </View>
    );
  }

  return (
    <View style={[styles.row, { gap: theme.space['1'] }]}>
      <IconButton
        icon={viewMode === 'list' ? 'grid-outline' : 'list-outline'}
        accessibilityLabel={
          viewMode === 'list' ? m.driveGridView : m.driveListView
        }
        onPress={onToggleView}
        testID="drive-view-toggle"
      />
      <IconButton
        icon="swap-vertical-outline"
        accessibilityLabel={m.sortBy}
        onPress={onOpenSort}
        testID="drive-sort-button"
      />
      {canManageDrive ? (
        <IconButton
          icon="pie-chart-outline"
          accessibilityLabel={m.driveStorageUsage}
          onPress={onOpenUsage}
          testID="drive-usage-button"
        />
      ) : null}
      {canManageDrive && hasCreate ? (
        <IconButton
          icon="add"
          variant="primary"
          accessibilityLabel={m.commonCreate}
          onPress={onOpenCreate}
          testID="drive-create-button"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
