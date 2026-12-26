import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, type Messages } from '../../l10n';
import type { HabitEntryValue, HabitTracker } from '../../logic/habits';
import {
  Badge,
  Banner,
  Card,
  DateField,
  Dialog,
  Text,
  TextArea,
  TextField,
  useTheme,
} from '../../ui';
import type { HabitEntryDeleteTarget } from './entryTypes';
import { formatPeriodLabel, formatZonedTimeOfDay } from './habitEntryModel';
import {
  formatHabitCompactNumber,
  formatHabitFieldValue,
  habitColorToSorbetHue,
  habitIconToIonicon,
  resolvePrimaryMetricForPreview,
} from './habitTemplates';

export interface HabitEntryHeroCardProps {
  tracker: HabitTracker;
  currentPeriodTotal: number;
  latestValue?: HabitEntryValue | null;
  latestOccurredAt?: string | null;
  timeZone: string;
  messages: Messages;
  testID?: string;
}

/** Matches `_EntryHeroCard` in `apps/mobile/lib/features/habits/widgets/habit_tracker_entry_sheet.dart`. */
export function HabitEntryHeroCard({
  tracker,
  currentPeriodTotal,
  latestValue,
  latestOccurredAt,
  timeZone,
  messages: m,
  testID = 'habit-entry-hero',
}: HabitEntryHeroCardProps) {
  const theme = useTheme();
  const hueName = habitColorToSorbetHue(tracker.color);
  const hue = theme.hues[hueName];
  const iconName = habitIconToIonicon(tracker.icon);
  const primaryField = resolvePrimaryMetricForPreview(tracker);
  const periodLabel = formatPeriodLabel(tracker.targetPeriod, m);

  const latestLabel =
    latestValue === null || latestValue === undefined
      ? m.habitsLogEntryAction
      : formatMessage(m.habitsLatestValueLabel, {
          value: formatHabitFieldValue(primaryField, latestValue, m),
        });
  const zonedTime = formatZonedTimeOfDay(latestOccurredAt, timeZone);
  const timeLabel = zonedTime ?? periodLabel;

  return (
    <Card
      testID={testID}
      style={{
        backgroundColor: hue.calm,
        borderColor: hue.fill,
      }}
    >
      <View style={{ gap: theme.space['3'] }}>
        <View style={[styles.heroRow, { gap: theme.space['3'] }]}>
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: hue.fill,
                borderRadius: theme.radius.lg,
              },
            ]}
          >
            <Ionicons
              name={iconName}
              size={22}
              color={hue.ink}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.heroText}>
            <Text variant="heading" numberOfLines={2}>
              {tracker.name}
            </Text>
            <Text variant="body-sm" tone="muted" numberOfLines={2}>
              {`${latestLabel} • ${timeLabel}`}
            </Text>
          </View>
        </View>

        <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
          <Badge
            testID={`${testID}-volume`}
            label={`${m.habitsSummaryVolume}: ${formatHabitCompactNumber(
              currentPeriodTotal
            )}`}
            tone={hueName}
            calm
          />
          <Badge
            testID={`${testID}-target`}
            label={`${m.habitsSummaryTargetsMet}: ${formatHabitCompactNumber(
              currentPeriodTotal
            )} / ${formatHabitCompactNumber(tracker.targetValue)}`}
            tone={hueName}
            calm
          />
          <Badge
            testID={`${testID}-period`}
            label={`${m.habitsTargetPeriodLabel}: ${periodLabel}`}
            tone={hueName}
            calm
          />
        </View>
      </View>
    </Card>
  );
}

export interface HabitEntryFooterSummaryProps {
  tracker: HabitTracker;
  currentPeriodTotal: number;
  latestValue?: HabitEntryValue | null;
  messages: Messages;
  testID?: string;
}

/** Matches `_EntryFooterSummary` in `apps/mobile/lib/features/habits/widgets/habit_tracker_entry_sheet.dart`. */
export function HabitEntryFooterSummary({
  tracker,
  currentPeriodTotal,
  latestValue,
  messages: m,
  testID = 'habit-entry-footer-summary',
}: HabitEntryFooterSummaryProps) {
  const theme = useTheme();
  const primaryField = resolvePrimaryMetricForPreview(tracker);
  const currentLabel = formatHabitCompactNumber(currentPeriodTotal);
  const latestLabel =
    latestValue === null || latestValue === undefined
      ? m.habitsLogEntryAction
      : formatHabitFieldValue(primaryField, latestValue, m);

  return (
    <View testID={testID} style={[styles.footerRow, { gap: theme.space['3'] }]}>
      <Text variant="ui-sm" numberOfLines={1} style={styles.footerVolume}>
        {`${m.habitsSummaryVolume}: ${currentLabel}`}
      </Text>
      <Text
        variant="body-sm"
        tone="muted"
        numberOfLines={1}
        align="right"
        style={styles.footerLatest}
      >
        {latestLabel}
      </Text>
    </View>
  );
}

export interface HabitDeleteEntryDialogProps {
  visible: boolean;
  target: HabitEntryDeleteTarget | null;
  errorMessage?: string | null;
  confirmLoading?: boolean;
  messages: Messages;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}

/**
 * Confirmation dialog for permanently deleting a habit entry.
 * Always displays the habit name, entry day, and formatted entry value.
 */
export function HabitDeleteEntryDialog({
  visible,
  target,
  errorMessage,
  confirmLoading = false,
  messages: m,
  onConfirm,
  onCancel,
  testID = 'habit-entry-delete-dialog',
}: HabitDeleteEntryDialogProps) {
  const details = target
    ? formatMessage(m.habitsEntryDeleteConfirmDetails, {
        habit: target.habitName,
        date: target.entryDate,
        value: target.valueLabel,
      })
    : '';
  const description = details
    ? `${details}\n${m.habitsDeleteEntryMessage}`
    : m.habitsDeleteEntryMessage;

  return (
    <Dialog
      testID={testID}
      visible={visible && target !== null}
      title={m.habitsDeleteEntryTitle}
      description={description}
      confirmLabel={m.habitsDeleteEntryAction}
      cancelLabel={m.commonCancel}
      destructive
      confirmLoading={confirmLoading}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {errorMessage ? (
        <Banner testID={`${testID}-error`} title={errorMessage} tone="error" />
      ) : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: {
    flex: 1,
    gap: 2,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerVolume: {
    flex: 1,
  },
  footerLatest: {
    flexShrink: 1,
  },
});

export interface HabitEntryDetailsCardProps {
  entryDate: string;
  note: string;
  tagsText: string;
  entryDateError?: string;
  noteError?: string;
  tagsError?: string;
  canManage: boolean;
  disabled: boolean;
  canPickDate: boolean;
  messages: Messages;
  onPickDate: () => void;
  onChangeNote: (next: string) => void;
  onChangeTags: (next: string) => void;
  testIDPrefix: string;
}

/** Matches the Date / Note / Tags section in `habit_tracker_entry_sheet.dart:133-163`. */
export function HabitEntryDetailsCard({
  entryDate,
  note,
  tagsText,
  entryDateError,
  noteError,
  tagsError,
  canManage,
  disabled,
  canPickDate,
  messages: m,
  onPickDate,
  onChangeNote,
  onChangeTags,
  testIDPrefix,
}: HabitEntryDetailsCardProps) {
  const theme = useTheme();
  const isDisabled = !canManage || disabled;

  return (
    <Card testID={`${testIDPrefix}-details-section`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={{ gap: theme.space['1'] }}>
          <Text variant="heading">{m.habitsEntryDateLabel}</Text>
          <Text variant="body-sm" tone="muted">
            {m.habitsEntryNoteLabel}
          </Text>
        </View>

        <DateField
          testID={`${testIDPrefix}-date`}
          label={m.habitsEntryDateLabel}
          placeholder={m.inputPlaceholderDate}
          value={entryDate}
          disabled={isDisabled || !canPickDate}
          errorText={entryDateError}
          onPress={onPickDate}
        />

        <TextArea
          testID={`${testIDPrefix}-note`}
          label={m.habitsEntryNoteLabel}
          placeholder={m.inputPlaceholderNote}
          value={note}
          editable={!isDisabled}
          errorText={noteError}
          onChangeText={onChangeNote}
        />

        <TextField
          testID={`${testIDPrefix}-tags`}
          label={m.habitsEntryTagsLabel}
          placeholder={m.habitsEntryTagsHint}
          value={tagsText}
          editable={!isDisabled}
          errorText={tagsError}
          onChangeText={onChangeTags}
        />
      </View>
    </Card>
  );
}
