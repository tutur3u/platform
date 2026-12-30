import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { Messages } from '../../l10n';
import {
  Card,
  IconButton,
  Select,
  Text,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import type { WorkoutBlockFieldErrors } from './habitExerciseBlockModel';
import type { HabitExerciseBlockDraft } from './partsTypes';

export interface HabitExerciseBlockCardProps {
  block: HabitExerciseBlockDraft;
  index: number;
  canManage: boolean;
  canRemove: boolean;
  unitOptions: readonly SelectOption<string>[];
  errors?: WorkoutBlockFieldErrors;
  messages: Messages;
  testIDPrefix: string;
  onUpdate: (
    updater: (block: HabitExerciseBlockDraft) => HabitExerciseBlockDraft
  ) => void;
  onRemove: () => void;
}

export function HabitExerciseBlockCard({
  block,
  index,
  canManage,
  canRemove,
  unitOptions,
  errors,
  messages: m,
  testIDPrefix,
  onUpdate,
  onRemove,
}: HabitExerciseBlockCardProps) {
  const theme = useTheme();

  return (
    <Card testID={`${testIDPrefix}-block-${index}`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={styles.blockHeader}>
          <Text variant="ui" style={styles.flex}>
            {m.habitsWorkoutBlockTitle}
          </Text>
          {canRemove ? (
            <IconButton
              testID={`${testIDPrefix}-remove-${index}`}
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${m.habitsRemoveExerciseBlock} ${index + 1}`}
              onPress={onRemove}
            />
          ) : null}
        </View>

        <TextField
          testID={`${testIDPrefix}-exercise-${index}`}
          label={m.habitsWorkoutExerciseName}
          placeholder={m.inputPlaceholderWorkoutExercise}
          editable={canManage}
          value={block.exerciseName}
          errorText={errors?.exerciseName}
          onChangeText={(next) =>
            onUpdate((item) => ({ ...item, exerciseName: next }))
          }
        />

        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <View style={styles.flex}>
            <TextField
              testID={`${testIDPrefix}-sets-${index}`}
              label={m.habitsWorkoutSets}
              placeholder={m.inputPlaceholderWorkoutSets}
              keyboardType="number-pad"
              editable={canManage}
              value={block.setsText}
              errorText={errors?.sets}
              onChangeText={(next) =>
                onUpdate((item) => ({ ...item, setsText: next }))
              }
            />
          </View>
          <View style={styles.flex}>
            <TextField
              testID={`${testIDPrefix}-reps-${index}`}
              label={m.habitsWorkoutReps}
              placeholder={m.inputPlaceholderWorkoutReps}
              keyboardType="number-pad"
              editable={canManage}
              value={block.repsText}
              errorText={errors?.reps}
              onChangeText={(next) =>
                onUpdate((item) => ({ ...item, repsText: next }))
              }
            />
          </View>
        </View>

        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <View style={styles.flex}>
            <TextField
              testID={`${testIDPrefix}-weight-${index}`}
              label={m.habitsWorkoutWeight}
              placeholder={m.inputPlaceholderWorkoutWeight}
              keyboardType="numbers-and-punctuation"
              editable={canManage}
              value={block.weightText}
              errorText={errors?.weight}
              onChangeText={(next) =>
                onUpdate((item) => ({ ...item, weightText: next }))
              }
            />
          </View>
          <View style={styles.unitCol}>
            <Select<string>
              testID={`${testIDPrefix}-unit-${index}`}
              label={m.habitsWorkoutWeightUnitLabel}
              placeholder={m.habitsWorkoutWeightUnitPlaceholder}
              closeLabel={m.commonClose}
              disabled={!canManage}
              value={block.unit}
              options={unitOptions}
              onChange={(next) => onUpdate((item) => ({ ...item, unit: next }))}
            />
          </View>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  unitCol: {
    width: 132,
  },
  blockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
