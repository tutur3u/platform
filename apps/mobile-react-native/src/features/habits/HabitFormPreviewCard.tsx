import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import type { HabitComposerMode, HabitTargetPeriod } from '../../logic/habits';
import { Badge, Card, Text, useTheme } from '../../ui';
import { habitColorToSorbetHue, habitIconToIonicon } from './habitTemplates';

export interface HabitFormPreviewCardProps {
  trackerName: string;
  description?: string | null;
  color: string;
  icon: string;
  targetValue: string;
  unit?: string | null;
  composerMode: HabitComposerMode;
  targetPeriod: HabitTargetPeriod;
  locale?: Locale;
  testID?: string;
}

export function HabitFormPreviewCard({
  trackerName,
  description,
  color,
  icon,
  targetValue,
  unit,
  composerMode,
  targetPeriod,
  locale = 'en',
  testID = 'habit-form-preview-card',
}: HabitFormPreviewCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const hueName = habitColorToSorbetHue(color);
  const hue = theme.hues[hueName];
  const iconName = habitIconToIonicon(icon);

  const displayName =
    trackerName.trim().length > 0
      ? trackerName.trim()
      : m.habitsCreateTrackerTitle;
  const trimmedDescription = description?.trim() ?? '';
  const formattedTarget =
    targetValue.trim().length > 0 ? targetValue.trim() : '0';
  const trimmedUnit = unit?.trim() ?? '';
  const targetLabel =
    trimmedUnit.length > 0
      ? `${formattedTarget} ${trimmedUnit}`
      : formattedTarget;

  const composerLabel = (() => {
    switch (composerMode) {
      case 'quick_check':
        return m.habitsComposerQuickCheck;
      case 'quick_increment':
        return m.habitsComposerQuickIncrement;
      case 'measurement':
        return m.habitsComposerMeasurement;
      case 'workout_session':
        return m.habitsComposerWorkoutSession;
      case 'advanced_custom':
        return m.habitsComposerAdvancedCustom;
    }
  })();

  const periodLabel =
    targetPeriod === 'weekly' ? m.habitsPeriodWeekly : m.habitsPeriodDaily;

  return (
    <Card
      testID={testID}
      style={{
        backgroundColor: hue.calm,
        borderColor: hue.fill,
      }}
    >
      <View style={{ gap: theme.space['3'] }}>
        <View style={[styles.headerRow, { gap: theme.space['3'] }]}>
          <View
            style={[
              styles.iconTile,
              {
                backgroundColor: hue.fill,
                borderRadius: theme.radius.lg,
              },
            ]}
            accessible={false}
          >
            <Ionicons
              name={iconName}
              size={22}
              color={hue.ink}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.titleBlock}>
            <Text variant="heading" numberOfLines={1}>
              {displayName}
            </Text>
            {trimmedDescription.length > 0 ? (
              <Text variant="body-sm" tone="muted" numberOfLines={2}>
                {trimmedDescription}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
          <Badge
            testID={`${testID}-target`}
            label={`${m.habitsTargetValueLabel}: ${targetLabel}`}
            tone={hueName}
          />
          <Badge
            testID={`${testID}-composer`}
            label={`${m.habitsLibraryComposerChip}: ${composerLabel}`}
            tone="neutral"
            calm
          />
          <Badge
            testID={`${testID}-period`}
            label={`${m.habitsTargetPeriodLabel}: ${periodLabel}`}
            tone="green"
            calm
          />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
