import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, Card, Checkbox, Text, useTheme } from '../../ui';
import type { TaskRevertField, TaskRevertFieldDiff } from './taskHistoryTypes';

export interface TaskRevertDiffListProps {
  diffs: readonly TaskRevertFieldDiff[];
  selected: ReadonlySet<TaskRevertField>;
  canRevert: boolean;
  locked: boolean;
  locale: Locale;
  onToggleField: (field: TaskRevertField) => void;
  onToggleAll: () => void;
}

export function TaskRevertDiffList({
  diffs,
  selected,
  canRevert,
  locked,
  locale,
  onToggleField,
  onToggleAll,
}: TaskRevertDiffListProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const allSelected = diffs.length > 0 && selected.size === diffs.length;

  return (
    <>
      <View style={styles.summaryHeader}>
        <Text variant="ui-sm" style={styles.flex}>
          {formatMessage(
            m.taskCollabFieldsChanged,
            { count: diffs.length },
            locale
          )}
        </Text>
        {canRevert ? (
          <Button
            testID="task-revert-toggle-all"
            label={
              allSelected ? m.taskCollabDeselectAll : m.taskCollabSelectAll
            }
            variant="ghost"
            size="sm"
            disabled={locked}
            onPress={onToggleAll}
          />
        ) : null}
      </View>

      <Card padded={false}>
        {diffs.map((diff, idx) => (
          <View
            key={diff.field}
            testID={`task-revert-row-${diff.wireField}`}
            style={{
              paddingHorizontal: theme.space['4'],
              paddingVertical: theme.space['3'],
              gap: theme.space['1'],
              borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
              borderTopColor: theme.colors.border,
            }}
          >
            {canRevert ? (
              <Checkbox
                testID={`task-revert-field-${diff.wireField}`}
                checked={selected.has(diff.field)}
                label={diff.label}
                disabled={locked}
                onChange={() => onToggleField(diff.field)}
              />
            ) : (
              <Text variant="ui">{diff.label}</Text>
            )}
            <View
              style={{
                paddingLeft: canRevert ? theme.space['8'] : 0,
                gap: theme.space['0.5'],
              }}
            >
              <Text variant="body-sm" tone="muted">
                {`${m.taskCollabRevertFrom}: ${diff.fromValue}`}
              </Text>
              <Text variant="body-sm">
                {`${m.taskCollabRevertTo}: ${diff.toValue}`}
              </Text>
            </View>
          </View>
        ))}
      </Card>

      <Text variant="small" tone="muted">
        {m.taskCollabRevertWarning}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  summaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
