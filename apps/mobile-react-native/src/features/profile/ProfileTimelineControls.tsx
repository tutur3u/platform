import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ErrorState,
  SearchField,
  SkeletonRows,
  Tabs,
  Text,
  useTheme,
  type TabItem,
} from '../../ui';
import type {
  ProfileTimelineFilter,
  ProfileTimelineSource,
} from './partsTypes';
import { getTimelineSourceLabel, TIMELINE_SOURCES } from './profilePartsLogic';

export type ProfileTimelineRangeTab = 'all' | 'today';

export interface ProfileTimelineFilterBarProps {
  filter: ProfileTimelineFilter;
  searching: boolean;
  locale: Locale;
  onQueryChange: (query: string) => void;
  onRangeChange: (tab: ProfileTimelineRangeTab) => void;
  onToggleSource: (source: ProfileTimelineSource) => void;
}

export function ProfileTimelineFilterBar({
  filter,
  searching,
  locale,
  onQueryChange,
  onRangeChange,
  onToggleSource,
}: ProfileTimelineFilterBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const rangeTab: ProfileTimelineRangeTab = filter.todayOnly ? 'today' : 'all';
  const rangeTabs: readonly TabItem<ProfileTimelineRangeTab>[] = [
    { key: 'all', label: m.profileTimelineSourceAll },
    { key: 'today', label: m.profileTimelineToday },
  ];

  return (
    <View
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingTop: theme.space['3'],
        gap: theme.space['2'],
      }}
    >
      {searching ? (
        <SearchField
          testID="profile-timeline-search-input"
          value={filter.query}
          onChangeText={onQueryChange}
          placeholder={m.profileTimelineSearch}
          clearLabel={m.commonClearSearch}
          autoFocus
        />
      ) : null}

      <Tabs
        testID="timeline-range-tabs"
        items={rangeTabs}
        value={rangeTab}
        onChange={onRangeChange}
      />

      <ScrollView
        testID="timeline-source-chips"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[
          styles.chipsRow,
          { gap: theme.space['2'], paddingBottom: theme.space['1'] },
        ]}
      >
        {TIMELINE_SOURCES.map((source) => {
          const selected = filter.source === source;
          const label = getTimelineSourceLabel(source, locale);
          return (
            <Pressable
              key={source}
              testID={`timeline-source-${source}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onToggleSource(source)}
              style={({ pressed }) => [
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
                  opacity: pressed ? 0.82 : 1,
                },
              ]}
            >
              <Text
                variant="ui-sm"
                tone={selected ? 'onPrimary' : 'default'}
                numberOfLines={1}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export interface ProfileTimelineFooterProps {
  loadingMore: boolean;
  showLoadMoreButton: boolean;
  locale: Locale;
  onLoadMore?: () => void;
}

export function ProfileTimelineFooter({
  loadingMore,
  showLoadMoreButton,
  locale,
  onLoadMore,
}: ProfileTimelineFooterProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (loadingMore) {
    return (
      <View
        testID="timeline-loading-more"
        accessible
        accessibilityLabel={m.commonLoading}
        style={styles.footer}
      >
        <ActivityIndicator size="small" color={theme.colors.primary} />
      </View>
    );
  }

  if (showLoadMoreButton && onLoadMore) {
    return (
      <View style={styles.footer}>
        <Button
          testID="timeline-load-more"
          label={m.commonLoadMore}
          variant="outline"
          onPress={onLoadMore}
        />
      </View>
    );
  }

  return null;
}

export interface ProfileTimelineEmptyBodyProps {
  scopeBlocked: boolean;
  accessDenied: boolean;
  isInitialLoading: boolean;
  filterActive: boolean;
  hasAnyLoadedItems: boolean;
  isUnavailable: boolean;
  offline: boolean;
  showManualLoadMore: boolean;
  loadingMore: boolean;
  locale: Locale;
  onClearFilters: () => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
}

export function ProfileTimelineEmptyBody({
  scopeBlocked,
  accessDenied,
  isInitialLoading,
  filterActive,
  hasAnyLoadedItems,
  isUnavailable,
  offline,
  showManualLoadMore,
  loadingMore,
  locale,
  onClearFilters,
  onLoadMore,
  onRetry,
}: ProfileTimelineEmptyBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (scopeBlocked) {
    return (
      <View style={styles.center}>
        <EmptyState
          testID="timeline-unavailable"
          icon="lock-closed-outline"
          tone="gray"
          title={m.profileTimelineUnavailable}
        />
      </View>
    );
  }

  if (isInitialLoading) {
    return (
      <View testID="timeline-loading" style={{ padding: theme.mobile.gutter }}>
        <SkeletonRows count={5} loadingLabel={m.commonLoading} />
      </View>
    );
  }

  if (filterActive && hasAnyLoadedItems) {
    return (
      <View>
        <EmptyState
          testID="timeline-filtered-empty"
          icon="filter-outline"
          tone="blue"
          title={m.profileTimelineFilteredEmpty}
          actionLabel={m.profileTimelineClearFilters}
          onAction={onClearFilters}
        />
        {showManualLoadMore ? (
          <ProfileTimelineFooter
            loadingMore={loadingMore}
            showLoadMoreButton={!loadingMore}
            locale={locale}
            onLoadMore={onLoadMore}
          />
        ) : null}
      </View>
    );
  }

  if (isUnavailable) {
    if (offline && !accessDenied) {
      return (
        <View style={styles.center}>
          <EmptyState
            testID="timeline-offline-empty"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        </View>
      );
    }
    return (
      <View style={styles.center}>
        <ErrorState
          testID="timeline-unavailable"
          icon="cloud-offline-outline"
          title={m.profileTimelineUnavailable}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      </View>
    );
  }

  if (offline) {
    return (
      <View style={styles.center}>
        <EmptyState
          testID="timeline-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <EmptyState
        testID="timeline-empty"
        icon="time-outline"
        tone="gray"
        title={m.profileTimelineEmpty}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chip: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
