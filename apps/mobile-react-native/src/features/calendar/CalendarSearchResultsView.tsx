import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import type { CalendarSearchFilter } from '../../logic/calendar/search';
import { foldSearchText } from '../../logic/shared/searchText';
import {
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { CalendarEventItem } from './types';
import type { CalendarSearchItem } from './partsTypes';

export interface CalendarSearchResultsViewProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  query: string;
  items: readonly CalendarSearchItem[];
  /** Which events are searched, in words. */
  scopeNote?: string | null;
  onQueryChange?: (query: string) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
  onBack?: () => void;
  onRetry?: () => void;
}

export function filterCalendarSearchItems(
  items: readonly CalendarSearchItem[],
  query: string,
  filter: CalendarSearchFilter
): readonly CalendarSearchItem[] {
  const folded = foldSearchText(query);
  return items
    .filter((item) => {
      if (filter === 'allDay' && !item.event.isAllDay) return false;
      if (filter === 'timed' && item.event.isAllDay) return false;
      if (folded.length === 0) return true;
      const fields = [
        item.event.title,
        item.event.location,
        item.event.description,
      ];
      return fields.some(
        (field) =>
          typeof field === 'string' && foldSearchText(field).includes(folded)
      );
    })
    .sort((a, b) => a.sortKey - b.sortKey);
}

export function CalendarSearchResultsView({
  scopeKey,
  status,
  offline = false,
  errorBanner = null,
  errorDescription,
  locale = 'en',
  query,
  items,
  scopeNote,
  onQueryChange,
  onOpenEvent,
  onBack,
  onRetry,
}: CalendarSearchResultsViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [filter, setFilter] = useState<CalendarSearchFilter>('all');

  useEffect(() => {
    setFilter('all');
  }, [scopeKey]);

  const filtered = useMemo(
    () => filterCalendarSearchItems(items, query, filter),
    [items, query, filter]
  );

  const filterChips: readonly { key: CalendarSearchFilter; label: string }[] = [
    { key: 'all', label: m.commonAll },
    { key: 'allDay', label: m.calendarAllDay },
    { key: 'timed', label: m.calendarTimedEvents },
  ];

  return (
    <Screen title={m.calendarTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={items.length > 0}
        errorBanner={errorBanner}
        emptyIcon="search-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.commonNoSearchResults,
          errorTitle: m.calendarLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.calendarNoPermission,
        }}
      >
        <View
          style={[
            styles.controls,
            {
              paddingHorizontal: theme.mobile.gutter,
              paddingTop: theme.space['3'],
              paddingBottom: theme.space['2'],
              gap: theme.space['3'],
            },
          ]}
        >
          {onQueryChange ? (
            <SearchField
              testID="calendar-search-input"
              autoFocus={query === ''}
              value={query}
              onChangeText={onQueryChange}
              placeholder={m.calendarSearchEvents}
              clearLabel={m.commonClearSearch}
            />
          ) : null}
          {scopeNote ? (
            <Text testID="calendar-search-scope" variant="small" tone="muted">
              {scopeNote}
            </Text>
          ) : null}

          <View
            testID="calendar-search-filters"
            style={[styles.chipRow, { gap: theme.space['2'] }]}
          >
            {filterChips.map((chip) => {
              const selected = chip.key === filter;
              return (
                <Pressable
                  key={chip.key}
                  testID={`calendar-search-filter-${chip.key}`}
                  accessibilityRole="radio"
                  accessibilityLabel={chip.label}
                  accessibilityState={{ selected }}
                  onPress={() => setFilter(chip.key)}
                  style={[
                    styles.chip,
                    {
                      minHeight: theme.mobile.touchTarget,
                      paddingHorizontal: theme.space['3'],
                      borderRadius: theme.radius.full,
                      backgroundColor: selected
                        ? theme.colors.primary
                        : theme.colors.surface,
                      borderColor: selected
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                    },
                  ]}
                >
                  <Text
                    variant="ui-sm"
                    tone={selected ? 'onPrimary' : 'default'}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <FlatList
          key={scopeKey}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          data={filtered}
          keyExtractor={(item) => item.event.id}
          contentContainerStyle={{
            paddingBottom: theme.space['6'],
            flexGrow: filtered.length === 0 ? 1 : 0,
          }}
          ListEmptyComponent={
            query.trim() !== '' || items.length > 0 ? (
              <EmptyState
                testID="calendar-search-empty"
                icon="search-outline"
                tone="gray"
                title={m.commonNoSearchResults}
              />
            ) : null
          }
          renderItem={({ item, index }) => {
            const title =
              item.event.title.trim().length > 0
                ? item.event.title
                : m.calendarEventTitle;
            const when = item.event.isAllDay ? m.calendarAllDay : item.timeText;
            const subtitle = [
              item.dateText,
              when,
              item.event.location?.trim() || null,
              item.event.sourceLabel,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <ListRow
                testID={`calendar-search-result-${item.event.id}`}
                title={title}
                subtitle={subtitle}
                divider={index < filtered.length - 1}
                onPress={() => onOpenEvent(item.event)}
              />
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  controls: {
    width: '100%',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
