import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';
import {
  Banner,
  IconButton,
  ListRow,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type IconName,
} from '../../ui';
import { resolveEffectiveFirstDayLabel } from './AppSettingsHubScreen';
import type { CalendarAppSettingsState } from './partsTypes';

export interface CalendarAppSettingsSectionProps {
  /** Required account + workspace key; changing it closes the picker sheet, reverts pending picks, and clears errors. */
  scopeKey: string;
  calendar: CalendarAppSettingsState | null;
  personalTimezone?: string | null;
  hasWorkspace: boolean;
  calendarIntegrationsEnabled?: boolean;
  locale?: Locale;
  onSaveFirstDayOfWeek?: (
    preference: FirstDayOfWeekPreference
  ) => void | Promise<void>;
  onRetryCalendarSettings?: () => void;
  onOpenTimeZoneSettings?: () => void;
  onOpenCalendarConnections?: () => void;
}

interface DayOption {
  readonly value: FirstDayOfWeekPreference;
  readonly label: string;
  readonly description?: string;
  readonly icon: IconName;
}

export function CalendarAppSettingsSection({
  scopeKey,
  calendar,
  personalTimezone,
  hasWorkspace,
  calendarIntegrationsEnabled = false,
  locale = 'en',
  onSaveFirstDayOfWeek,
  onRetryCalendarSettings,
  onOpenTimeZoneSettings,
  onOpenCalendarConnections,
}: CalendarAppSettingsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingValue, setPendingValue] =
    useState<FirstDayOfWeekPreference | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    generationRef.current += 1;
    setPickerOpen(false);
    setSaveError(null);
    setPendingValue(null);
  }, [scopeKey]);

  const saveLock = useSubmitLock();
  const isBusy = saveLock.isLocked || Boolean(calendar?.saving);
  const canOpenFirstDay =
    Boolean(calendar?.userLoaded) && !isBusy && Boolean(onSaveFirstDayOfWeek);

  const handleSelectFirstDay = useCallback(
    (next: FirstDayOfWeekPreference) => {
      if (!calendar || !onSaveFirstDayOfWeek || isBusy) return;
      if (next === calendar.userPreference && saveError === null) {
        setPickerOpen(false);
        return;
      }
      saveLock.run(async () => {
        const generation = ++generationRef.current;
        setSaveError(null);
        setPendingValue(next);
        try {
          await onSaveFirstDayOfWeek(next);
          if (mountedRef.current && generationRef.current === generation) {
            setPendingValue(null);
            setPickerOpen(false);
          }
        } catch {
          if (mountedRef.current && generationRef.current === generation) {
            // Revert to the server-confirmed preference on failure.
            setPendingValue(null);
            setSaveError(m.calendarSettingsError);
          }
        }
      });
    },
    [
      calendar,
      isBusy,
      m.calendarSettingsError,
      onSaveFirstDayOfWeek,
      saveError,
      saveLock,
    ]
  );

  const dayOptions: readonly DayOption[] = [
    {
      value: 'auto',
      label: m.settingsFirstDayAuto,
      description: m.settingsFirstDayAutoDescription,
      icon: 'sparkles-outline',
    },
    {
      value: 'monday',
      label: m.settingsFirstDayMonday,
      icon: 'calendar-outline',
    },
    {
      value: 'sunday',
      label: m.settingsFirstDaySunday,
      icon: 'calendar-outline',
    },
    {
      value: 'saturday',
      label: m.settingsFirstDaySaturday,
      icon: 'calendar-outline',
    },
  ];

  const displayedFirstDay = calendar
    ? resolveEffectiveFirstDayLabel(
        pendingValue ?? calendar.userPreference,
        calendar.workspacePreference,
        locale
      )
    : undefined;

  const selectedInSheet = pendingValue ?? calendar?.userPreference ?? 'auto';
  const timezoneValue =
    !personalTimezone || personalTimezone === 'auto'
      ? m.settingsFirstDayAuto
      : personalTimezone;

  return (
    <View style={{ gap: theme.space['5'] }}>
      <Section
        title={m.settingsAppWeekGroup}
        description={m.settingsFooterFirstDay}
      >
        {calendar ? (
          <ListRow
            testID="settings-first-day-row"
            title={m.settingsFirstDayOfWeek}
            subtitle={
              calendar.isFromCache ? m.settingsDataStatusCached : undefined
            }
            value={displayedFirstDay}
            leadingIcon="calendar-outline"
            showChevron={Boolean(onSaveFirstDayOfWeek)}
            disabled={!canOpenFirstDay}
            divider
            onPress={
              canOpenFirstDay
                ? () => {
                    setSaveError(null);
                    setPendingValue(null);
                    setPickerOpen(true);
                  }
                : undefined
            }
          />
        ) : null}

        {calendar?.error ? (
          <ListRow
            testID="settings-calendar-error"
            title={m.calendarSettingsError}
            leadingIcon="alert-circle-outline"
            leadingTone="destructive"
            divider
            trailing={
              onRetryCalendarSettings ? (
                <IconButton
                  testID="settings-calendar-error-retry"
                  icon="refresh-outline"
                  accessibilityLabel={m.commonRetry}
                  disabled={Boolean(calendar.loading) || isBusy}
                  onPress={onRetryCalendarSettings}
                />
              ) : undefined
            }
          />
        ) : null}

        <ListRow
          testID="settings-calendar-timezone-row"
          title={m.settingsTimeZoneGroup}
          value={timezoneValue}
          leadingIcon="globe-outline"
          showChevron={Boolean(onOpenTimeZoneSettings)}
          onPress={onOpenTimeZoneSettings}
        />
      </Section>

      {calendarIntegrationsEnabled &&
      hasWorkspace &&
      onOpenCalendarConnections ? (
        <Section
          title={m.settingsAppConnectionsGroup}
          description={m.settingsFooterCalendarAccounts}
        >
          <ListRow
            testID="settings-calendar-connections-row"
            title={m.calendarConnectionsTitle}
            leadingIcon="link-outline"
            showChevron
            onPress={onOpenCalendarConnections}
          />
        </Section>
      ) : null}

      <Sheet
        testID="settings-first-day-sheet"
        visible={pickerOpen && calendar !== null}
        onClose={() => {
          if (!isBusy) {
            setPickerOpen(false);
            setSaveError(null);
            setPendingValue(null);
          }
        }}
        title={m.settingsFirstDayOfWeek}
        closeLabel={m.commonClose}
        dismissDisabled={isBusy}
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.settingsFirstDayOfWeekDescription}
          </Text>

          {saveError ? (
            <Banner
              testID="settings-first-day-save-error"
              tone="error"
              title={saveError}
            />
          ) : null}

          <View style={{ gap: theme.space['1'] }}>
            {dayOptions.map((option) => {
              const selected = selectedInSheet === option.value;
              return (
                <Pressable
                  key={option.value}
                  testID={`first-day-option-${option.value}`}
                  disabled={isBusy}
                  accessibilityRole="radio"
                  accessibilityLabel={
                    option.description
                      ? `${option.label}, ${option.description}`
                      : option.label
                  }
                  accessibilityState={{ selected, disabled: isBusy }}
                  onPress={() => handleSelectFirstDay(option.value)}
                  style={({ pressed }) => [
                    styles.choiceRow,
                    {
                      minHeight: Math.max(
                        theme.mobile.listRowMinHeight,
                        theme.mobile.touchTarget
                      ),
                      paddingHorizontal: theme.space['3'],
                      paddingVertical: theme.space['2'],
                      borderRadius: theme.radius.md,
                      backgroundColor: selected
                        ? theme.colors.accent
                        : pressed
                          ? theme.colors.hover
                          : 'transparent',
                      opacity: isBusy ? 0.55 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={option.icon}
                    size={18}
                    color={theme.colors.foreground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <View style={styles.choiceText}>
                    <Text variant="ui">{option.label}</Text>
                    {option.description ? (
                      <Text variant="body-sm" tone="muted">
                        {option.description}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? (
                    <Ionicons
                      name="checkmark"
                      size={18}
                      color={theme.colors.primary}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  choiceText: {
    flex: 1,
    gap: 2,
  },
});
