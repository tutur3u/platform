import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, useTheme } from '../../ui';
import {
  hasActiveBoardFilters,
  type BoardDisplaySettings,
  type BoardFilterValues,
} from './boardFormTypes';

export interface BoardActiveFiltersBarProps {
  filters: BoardFilterValues;
  settings: BoardDisplaySettings;
  locale?: Locale;
  onOpenFilters: () => void;
  onClearFilters: () => void;
}

export function BoardActiveFiltersBar({
  filters,
  settings,
  locale = 'en',
  onOpenFilters,
  onClearFilters,
}: BoardActiveFiltersBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const chips: string[] = [];
  if (!settings.showCompleted) {
    chips.push(m.taskBoardActiveFiltersActiveOnly);
  }
  if (filters.listIds.length > 0) {
    chips.push(`${m.taskBoardDetailFilterLists} (${filters.listIds.length})`);
  }
  if (filters.statuses.length > 0) {
    chips.push(
      `${m.taskBoardDetailFilterStatuses} (${filters.statuses.length})`
    );
  }
  if (filters.priorities.length > 0) {
    chips.push(`${m.taskBoardDetailPriority} (${filters.priorities.length})`);
  }
  if (filters.assigneeIds.length > 0) {
    chips.push(
      `${m.taskBoardDetailFilterAssignees} (${filters.assigneeIds.length})`
    );
  }
  if (filters.labelIds.length > 0) {
    chips.push(`${m.taskBoardDetailFilterLabels} (${filters.labelIds.length})`);
  }
  if (filters.projectIds.length > 0) {
    chips.push(
      `${m.taskBoardDetailFilterProjects} (${filters.projectIds.length})`
    );
  }
  if (filters.undatedOnly) {
    chips.push(m.taskBoardDetailFilterUndated);
  }

  if (chips.length === 0) return null;

  return (
    <View
      testID="board-active-filters-bar"
      style={[styles.wrap, { gap: theme.space['1.5'] }]}
    >
      {chips.map((label) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onOpenFilters}
          style={[styles.chipTouch, { minHeight: theme.mobile.touchTarget }]}
        >
          <Badge label={label} tone="primary" calm />
        </Pressable>
      ))}
      {hasActiveBoardFilters(filters) ? (
        <Button
          testID="board-active-filters-clear"
          label={m.taskBoardDetailClearFilters}
          variant="ghost"
          size="sm"
          onPress={onClearFilters}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  chipTouch: {
    justifyContent: 'center',
  },
});
