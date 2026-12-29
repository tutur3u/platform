import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import type { HabitExerciseBlock, HabitFieldSchema } from '../../logic/habits';
import { Badge, Card, IconButton, Text, useTheme } from '../../ui';
import {
  formatHabitCompactNumber,
  formatHabitFieldValue,
} from './habitTemplates';
import type { HabitEntryDetailItem } from './partsTypes';

export interface HabitEntryDetailsSectionProps {
  entry: HabitEntryDetailItem;
  inputSchema: readonly HabitFieldSchema[];
  locale?: Locale;
  canManage?: boolean;
  isSubmittingEntry?: boolean;
  onRequestDelete?: (entry: HabitEntryDetailItem) => void;
  testID?: string;
}

function resolveExerciseBlocks(
  entry: HabitEntryDetailItem
): readonly HabitExerciseBlock[] {
  if (entry.exerciseBlocks && entry.exerciseBlocks.length > 0) {
    return entry.exerciseBlocks;
  }
  const raw = entry.values?.['exercise_blocks'];
  if (Array.isArray(raw)) {
    return raw as readonly HabitExerciseBlock[];
  }
  return [];
}

export function HabitEntryDetailsSection({
  entry,
  inputSchema,
  locale = 'en',
  canManage = false,
  isSubmittingEntry = false,
  onRequestDelete,
  testID = `habit-entry-detail-${entry.id}`,
}: HabitEntryDetailsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const exerciseBlocks = resolveExerciseBlocks(entry);
  const headerTitle = entry.memberLabel?.trim() || entry.dateLabel;
  const trimmedNote = entry.note?.trim() ?? '';

  return (
    <Card testID={testID}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
          <Text variant="ui-sm" style={styles.flex} numberOfLines={1}>
            {headerTitle}
          </Text>
          <View style={[styles.trailingRow, { gap: theme.space['1.5'] }]}>
            {entry.syncPending ? (
              <Badge
                testID={`${testID}-sync-pending`}
                label={m.offlineEditQueued}
                tone="orange"
              />
            ) : null}
            <Text variant="small" tone="muted">
              {entry.dateLabel}
            </Text>
            {canManage && onRequestDelete ? (
              <IconButton
                testID={`${testID}-delete`}
                icon="trash-outline"
                variant="destructive"
                disabled={isSubmittingEntry}
                accessibilityLabel={`${m.habitsDeleteEntryAction} ${entry.dateLabel}`}
                onPress={() => onRequestDelete(entry)}
              />
            ) : null}
          </View>
        </View>

        {inputSchema.length > 0 ? (
          <View testID={`${testID}-fields`} style={{ gap: theme.space['1'] }}>
            {inputSchema.map((field) => (
              <Text
                key={field.key}
                testID={`${testID}-field-${field.key}`}
                variant="body-sm"
              >
                {`${field.label}: ${formatHabitFieldValue(
                  field,
                  entry.values?.[field.key],
                  m
                )}`}
              </Text>
            ))}
          </View>
        ) : (
          <Text variant="body-sm">{entry.valueLabel}</Text>
        )}

        {exerciseBlocks.length > 0 ? (
          <View
            testID={`${testID}-exercise-blocks`}
            style={{ gap: theme.space['2'] }}
          >
            {exerciseBlocks.map((block, index) => {
              const unitSuffix = block.unit?.trim()
                ? ` ${block.unit.trim()}`
                : '';
              const weightPart =
                block.weight !== null && block.weight !== undefined
                  ? ` • ${formatHabitCompactNumber(block.weight)}${unitSuffix}`
                  : '';
              const blockNotes = block.notes?.trim() ?? '';

              return (
                <View
                  key={`${entry.id}-block-${index}-${block.exerciseName}`}
                  testID={`${testID}-block-${index}`}
                  style={[
                    styles.blockBox,
                    {
                      backgroundColor: theme.colors.surfaceSunken,
                      borderColor: theme.colors.border,
                      borderRadius: theme.radius.md,
                      padding: theme.space['3'],
                      gap: theme.space['1'],
                    },
                  ]}
                >
                  <Text variant="ui-sm">{block.exerciseName}</Text>
                  <Text variant="body-sm" tone="muted">
                    {`${block.sets} x ${block.reps}${weightPart}`}
                  </Text>
                  {blockNotes.length > 0 ? (
                    <Text variant="body-sm" tone="muted">
                      {blockNotes}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {trimmedNote.length > 0 ? (
          <Text variant="body-sm" tone="muted">
            {trimmedNote}
          </Text>
        ) : null}

        {entry.tags && entry.tags.length > 0 ? (
          <View style={[styles.tagWrap, { gap: theme.space['1'] }]}>
            {entry.tags.map((tag, idx) => (
              <Badge
                key={`${entry.id}-tag-${idx}-${tag}`}
                testID={`${testID}-tag-${idx}`}
                label={tag}
                tone="neutral"
                calm
              />
            ))}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  trailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  blockBox: {
    borderWidth: 1,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
