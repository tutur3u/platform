import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  SearchField,
  Section,
  Sheet,
  Text,
  useTheme,
} from '../../ui';
import type { TimezoneChoice } from './restTypes';
import { SUPPORTED_TIMEZONES } from './supportedTimezones';
import {
  buildTimezoneChoices,
  createTimezoneChoice,
  formatGmtOffset,
  getTimezoneOffsetMinutes,
  matchesTimezoneChoice,
  normalizeTimezoneQuery,
} from './timezoneLogic';

export interface TimezonePickerSheetProps {
  /** Account + workspace key; changing it resets search state. */
  scopeKey: string;
  visible: boolean;
  workspace: boolean;
  /** Saved choice: an IANA identifier or `'auto'`. */
  selected: string;
  /** Zone that Automatic currently resolves to, when known. */
  automaticZone?: string | null;
  timezones?: readonly string[];
  /** Reference date for computing today's GMT offsets; defaults to now. */
  now?: Date;
  saving?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onSelect: (zone: string) => void;
  onClose: () => void;
}

export function TimezonePickerSheet({
  scopeKey,
  visible,
  workspace,
  selected,
  automaticZone,
  timezones = SUPPORTED_TIMEZONES,
  now,
  saving = false,
  errorBanner,
  locale = 'en',
  onSelect,
  onClose,
}: TimezonePickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const prevScopeRef = useRef(scopeKey);
  const referenceDate = useMemo(() => now ?? new Date(), [now]);

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setQuery('');
    }
  }, [scopeKey]);

  useEffect(() => {
    if (!visible) {
      setQuery('');
    }
  }, [visible]);

  const choices = useMemo(
    () => buildTimezoneChoices(timezones, referenceDate, locale),
    [timezones, referenceDate, locale]
  );

  const normalizedQuery = normalizeTimezoneQuery(query);
  const searching = normalizedQuery.length > 0;

  const filteredChoices = useMemo(
    () =>
      searching
        ? choices.filter((choice) => matchesTimezoneChoice(choice, query))
        : choices,
    [choices, query, searching]
  );

  const currentChoice = useMemo<TimezoneChoice | null>(() => {
    if (selected === 'auto') return null;
    return (
      choices.find((choice) => choice.id === selected) ??
      createTimezoneChoice(selected, referenceDate, locale)
    );
  }, [choices, locale, referenceDate, selected]);

  const resolvedAutomaticLabel = useMemo(() => {
    if (!automaticZone || automaticZone.trim().length === 0) return null;
    const match = choices.find((choice) => choice.id === automaticZone);
    const city = match?.city ?? automaticZone;
    const offset =
      match?.offsetLabel ??
      formatGmtOffset(getTimezoneOffsetMinutes(automaticZone, referenceDate));
    return [city, offset].filter((part) => part.length > 0).join(' · ');
  }, [automaticZone, choices, referenceDate]);

  const automaticSubtitle = useMemo(() => {
    const explanation = workspace
      ? m.settingsTimezonePickerAutoWorkspace
      : m.settingsTimezonePickerAutoPersonal;
    if (workspace || !resolvedAutomaticLabel) {
      return explanation;
    }
    return `${explanation} ${formatMessage(
      m.settingsTimezonePickerAutoResolved,
      { timezone: resolvedAutomaticLabel },
      locale
    )}`;
  }, [
    locale,
    m.settingsTimezonePickerAutoPersonal,
    m.settingsTimezonePickerAutoResolved,
    m.settingsTimezonePickerAutoWorkspace,
    resolvedAutomaticLabel,
    workspace,
  ]);

  const renderChoiceOption = (
    choice: TimezoneChoice,
    testIDPrefix = 'timezone-option'
  ) => {
    const isSelected = choice.id === selected;
    const detail = choice.city === choice.offsetLabel ? '' : choice.offsetLabel;
    const a11yLabel = [choice.city, choice.region, detail]
      .filter((part) => part.length > 0)
      .join(', ');

    return (
      <Pressable
        key={`${testIDPrefix}-${choice.id}`}
        testID={`${testIDPrefix}-${choice.id}`}
        disabled={saving}
        accessibilityRole="radio"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ selected: isSelected, disabled: saving }}
        onPress={() => onSelect(choice.id)}
        style={({ pressed }) => [
          styles.optionRow,
          {
            minHeight: Math.max(
              theme.mobile.listRowMinHeight,
              theme.mobile.touchTarget
            ),
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            backgroundColor: isSelected
              ? theme.colors.accent
              : pressed
                ? theme.colors.hover
                : 'transparent',
            borderBottomColor: theme.colors.border,
            opacity: saving ? 0.55 : 1,
          },
        ]}
      >
        <View style={styles.optionBody}>
          <Text variant="ui" numberOfLines={1}>
            {choice.city}
          </Text>
          {choice.region.length > 0 ? (
            <Text variant="body-sm" tone="muted" numberOfLines={1}>
              {choice.region}
            </Text>
          ) : null}
        </View>
        {detail.length > 0 ? (
          <Text variant="body-sm" tone="muted" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
        {isSelected ? (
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
  };

  const renderAutomaticOption = (isSelected: boolean) => (
    <Pressable
      testID="timezone-option-auto"
      disabled={saving}
      accessibilityRole="radio"
      accessibilityLabel={`${m.settingsTimezoneAuto}, ${automaticSubtitle}`}
      accessibilityState={{ selected: isSelected, disabled: saving }}
      onPress={() => onSelect('auto')}
      style={({ pressed }) => [
        styles.optionRow,
        {
          minHeight: Math.max(
            theme.mobile.listRowMinHeight,
            theme.mobile.touchTarget
          ),
          paddingHorizontal: theme.space['3'],
          paddingVertical: theme.space['2'],
          backgroundColor: isSelected
            ? theme.colors.accent
            : pressed
              ? theme.colors.hover
              : 'transparent',
          borderBottomColor: theme.colors.border,
          opacity: saving ? 0.55 : 1,
        },
      ]}
    >
      <View style={styles.optionBody}>
        <Text variant="ui">{m.settingsTimezoneAuto}</Text>
        <Text variant="body-sm" tone="muted">
          {automaticSubtitle}
        </Text>
      </View>
      {isSelected ? (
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

  return (
    <Sheet
      testID={
        workspace
          ? 'workspace-timezone-picker-sheet'
          : 'personal-timezone-picker-sheet'
      }
      visible={visible}
      onClose={onClose}
      title={workspace ? m.settingsWorkspaceTimezone : m.settingsTimezone}
      closeLabel={m.commonClose}
      dismissDisabled={saving}
      scrollable={false}
    >
      <View style={[styles.container, { gap: theme.space['3'] }]}>
        <SearchField
          testID="timezone-picker-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.settingsTimezonePickerSearchHint}
          clearLabel={m.commonClearSearch}
        />

        {errorBanner ? (
          <Banner
            testID="timezone-picker-error"
            tone="error"
            title={errorBanner}
          />
        ) : null}

        <FlatList
          key={`${scopeKey}:${workspace ? 'ws' : 'personal'}`}
          data={filteredChoices}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          style={styles.list}
          contentContainerStyle={{
            paddingBottom: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['3'], marginBottom: theme.space['2'] }}
            >
              {!searching || currentChoice !== null ? (
                <Section title={m.settingsTimezonePickerCurrent}>
                  {currentChoice !== null
                    ? renderChoiceOption(currentChoice, 'timezone-current')
                    : renderAutomaticOption(true)}
                  {currentChoice !== null && !searching
                    ? renderAutomaticOption(false)
                    : null}
                </Section>
              ) : null}
              <Text variant="label" tone="muted" accessibilityRole="header">
                {m.settingsTimezonePickerAll}
              </Text>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              testID="timezone-picker-empty"
              icon="globe-outline"
              tone="gray"
              title={formatMessage(
                m.settingsTimezonePickerEmpty,
                { query: query.trim() },
                locale
              )}
              actionLabel={searching ? m.commonClearSearch : undefined}
              onAction={searching ? () => setQuery('') : undefined}
            />
          }
          renderItem={({ item }) => renderChoiceOption(item)}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    flexShrink: 1,
  },
  list: {
    maxHeight: 420,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionBody: {
    flex: 1,
    gap: 2,
  },
});
