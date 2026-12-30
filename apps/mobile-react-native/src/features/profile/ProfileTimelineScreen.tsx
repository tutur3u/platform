import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  BackHandler,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  useWindowDimensions,
  View,
  type SectionListData,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  addCalendarDays,
  formatDateKey,
  zonedMidnightUtcMs,
} from '../../logic/shared';
import {
  Banner,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  ProfileActionResult,
  ProfileTimelineFilter,
  ProfileTimelineItem,
  ProfileTimelineSource,
} from './partsTypes';
import {
  DEFAULT_TIMELINE_FILTER,
  formatTimelineClock,
  formatTimelineDayHeader,
  groupTimelineItemsByDay,
  isActionFailureResult,
  isTimelineFilterActive,
  resolveActionFailureMessage,
  toCalendarDate,
  type TimelineDayGroup,
} from './profilePartsLogic';
import {
  ProfileTimelineEmptyBody,
  ProfileTimelineFilterBar,
  ProfileTimelineFooter,
  type ProfileTimelineRangeTab,
} from './ProfileTimelineControls';
import { ProfileTimelineRow } from './ProfileTimelineRow';

function nextDayRolloverDelayMs(current: Date, timeZone?: string): number {
  const currentDay = toCalendarDate(current, timeZone);
  const nextDay = addCalendarDays(currentDay, 1);
  const nextMidnightMs = timeZone
    ? zonedMidnightUtcMs(nextDay.year, nextDay.month, nextDay.day, timeZone)
    : new Date(
        nextDay.year,
        nextDay.month - 1,
        nextDay.day,
        0,
        0,
        0,
        0
      ).getTime();
  return Math.max(1_000, nextMidnightMs - current.getTime() + 50);
}

export interface ProfileTimelineScreenProps {
  /** Required account + workspace scope key; resets filters, search, and in-flight requests on change. */
  scopeKey: string;
  actorId?: string | null;
  /** True only when the signed-in actor has a verified single personal workspace. */
  hasVerifiedPersonalWorkspace?: boolean;
  /** Set true on HTTP 401 or non-MFA 403; clears retained items and hides Retry. */
  accessDenied?: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  items: readonly ProfileTimelineItem[];
  partial?: boolean;
  limited?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  now?: Date;
  timeZone?: string;
  use24Hour?: boolean;
  onOpenItem?: (item: ProfileTimelineItem, route: string) => void;
  onLoadMore?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onRefresh?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onRetry?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onBack?: () => void;
}

export function ProfileTimelineScreen({
  scopeKey,
  actorId,
  hasVerifiedPersonalWorkspace = false,
  accessDenied = false,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  items,
  partial = false,
  limited = false,
  hasMore = false,
  loadingMore = false,
  now,
  timeZone,
  use24Hour,
  onOpenItem,
  onLoadMore,
  onRefresh,
  onRetry,
  onBack,
}: ProfileTimelineScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { width, fontScale } = useWindowDimensions();

  const [filter, setFilter] = useState<ProfileTimelineFilter>(
    DEFAULT_TIMELINE_FILTER
  );
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [localLoadingMore, setLocalLoadingMore] = useState(false);
  const [pagingPaused, setPagingPaused] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [liveNow, setLiveNow] = useState<Date>(() => new Date());

  const generationRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Keep a stable reference Date within the current calendar day while advancing on midnight or app resume.
  useEffect(() => {
    if (now) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = true;

    const scheduleNext = () => {
      if (!active) return;
      const current = new Date();
      setLiveNow((prev) => {
        const prevKey = formatDateKey(toCalendarDate(prev, timeZone));
        const nextKey = formatDateKey(toCalendarDate(current, timeZone));
        return prevKey === nextKey ? prev : current;
      });
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(
        scheduleNext,
        nextDayRolloverDelayMs(current, timeZone)
      );
    };

    scheduleNext();

    const appStateSub =
      typeof AppState?.addEventListener === 'function'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') {
              scheduleNext();
            }
          })
        : null;

    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
      appStateSub?.remove();
    };
  }, [now, timeZone]);

  // Reset filters, search, and pagination state when account/workspace changes, fencing late answers.
  useEffect(() => {
    generationRef.current += 1;
    loadingMoreRef.current = false;
    setFilter(DEFAULT_TIMELINE_FILTER);
    setSearching(false);
    setRefreshing(false);
    setLocalLoadingMore(false);
    setPagingPaused(false);
    setLocalError(null);
  }, [scopeKey, actorId]);

  // Close search and fence late answers if permission/workspace access is revoked.
  useEffect(() => {
    if (
      status === 'no-permission' ||
      !hasVerifiedPersonalWorkspace ||
      accessDenied
    ) {
      generationRef.current += 1;
      loadingMoreRef.current = false;
      setSearching(false);
      setRefreshing(false);
      setLocalLoadingMore(false);
    }
  }, [status, hasVerifiedPersonalWorkspace, accessDenied]);

  const closeSearch = useCallback(() => {
    setSearching(false);
    setFilter((prev) => ({ ...prev, query: '' }));
  }, []);

  const handleBack = useCallback(() => {
    if (searching) {
      closeSearch();
      return;
    }
    onBack?.();
  }, [closeSearch, onBack, searching]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (searching) {
          closeSearch();
          return true;
        }
        if (onBack) {
          onBack();
          return true;
        }
        return false;
      }
    );
    return () => subscription.remove();
  }, [closeSearch, onBack, searching]);

  const runRefresh = useCallback(
    (
      action:
        | (() => ProfileActionResult | Promise<ProfileActionResult>)
        | undefined
    ) => {
      if (!action || refreshing) return;
      const generation = generationRef.current;
      setRefreshing(true);
      setPagingPaused(false);
      setLocalError(null);

      let result: ProfileActionResult | Promise<ProfileActionResult>;
      try {
        result = action();
      } catch (error: unknown) {
        if (mountedRef.current && generationRef.current === generation) {
          setRefreshing(false);
          setLocalError(
            resolveActionFailureMessage(error, m.profileTimelineUnavailable)
          );
        }
        return;
      }

      if (result && 'then' in result) {
        Promise.resolve(result).then(
          (resolved) => {
            if (!mountedRef.current || generationRef.current !== generation)
              return;
            setRefreshing(false);
            if (isActionFailureResult(resolved)) {
              setLocalError(
                resolved.message?.trim() || m.profileTimelineUnavailable
              );
            }
          },
          (error: unknown) => {
            if (!mountedRef.current || generationRef.current !== generation)
              return;
            setRefreshing(false);
            setLocalError(
              resolveActionFailureMessage(error, m.profileTimelineUnavailable)
            );
          }
        );
      } else if (mountedRef.current && generationRef.current === generation) {
        setRefreshing(false);
        if (isActionFailureResult(result)) {
          setLocalError(result.message?.trim() || m.profileTimelineUnavailable);
        }
      }
    },
    [m.profileTimelineUnavailable, refreshing]
  );

  const triggerLoadMore = useCallback(() => {
    if (
      !onLoadMore ||
      loadingMore ||
      localLoadingMore ||
      loadingMoreRef.current ||
      refreshing ||
      pagingPaused ||
      partial ||
      !hasMore ||
      !hasVerifiedPersonalWorkspace ||
      accessDenied
    ) {
      return;
    }

    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLocalLoadingMore(true);
    setLocalError(null);

    let result: ProfileActionResult | Promise<ProfileActionResult>;
    try {
      result = onLoadMore();
    } catch (error: unknown) {
      loadingMoreRef.current = false;
      if (mountedRef.current && generationRef.current === generation) {
        setLocalLoadingMore(false);
        setPagingPaused(true);
        setLocalError(
          resolveActionFailureMessage(error, m.profileTimelineUnavailable)
        );
      }
      return;
    }

    if (result && 'then' in result) {
      Promise.resolve(result).then(
        (resolved) => {
          if (!mountedRef.current || generationRef.current !== generation)
            return;
          loadingMoreRef.current = false;
          setLocalLoadingMore(false);
          if (isActionFailureResult(resolved)) {
            setPagingPaused(true);
            setLocalError(
              resolved.message?.trim() || m.profileTimelineUnavailable
            );
          }
        },
        (error: unknown) => {
          if (!mountedRef.current || generationRef.current !== generation)
            return;
          loadingMoreRef.current = false;
          setLocalLoadingMore(false);
          setPagingPaused(true);
          setLocalError(
            resolveActionFailureMessage(error, m.profileTimelineUnavailable)
          );
        }
      );
    } else {
      loadingMoreRef.current = false;
      if (mountedRef.current && generationRef.current === generation) {
        setLocalLoadingMore(false);
        if (isActionFailureResult(result)) {
          setPagingPaused(true);
          setLocalError(result.message?.trim() || m.profileTimelineUnavailable);
        }
      }
    }
  }, [
    accessDenied,
    hasMore,
    hasVerifiedPersonalWorkspace,
    loadingMore,
    localLoadingMore,
    m.profileTimelineUnavailable,
    onLoadMore,
    pagingPaused,
    partial,
    refreshing,
  ]);

  const effectiveItems = useMemo(
    () => (hasVerifiedPersonalWorkspace && !accessDenied ? items : []),
    [accessDenied, hasVerifiedPersonalWorkspace, items]
  );

  const referenceNow = now ?? liveNow;
  const today = useMemo(
    () => toCalendarDate(referenceNow, timeZone),
    [referenceNow, timeZone]
  );

  const sections = useMemo<
    SectionListData<ProfileTimelineItem, TimelineDayGroup>[]
  >(
    () =>
      groupTimelineItemsByDay(effectiveItems, {
        filter,
        now: referenceNow,
        timeZone,
      }).map((group) => ({ ...group })),
    [effectiveItems, filter, referenceNow, timeZone]
  );

  const filterActive = isTimelineFilterActive(filter);
  const effectiveLoadingMore = loadingMore || localLoadingMore;
  const canLoadMore =
    hasMore && !pagingPaused && !partial && Boolean(onLoadMore);
  const showManualLoadMore =
    filterActive && (canLoadMore || effectiveLoadingMore);
  const inlineTime =
    width - theme.mobile.gutter * 2 - 56 - 36 - 20 <
    160 * Math.max(1, fontScale);

  const handleRangeChange = (next: ProfileTimelineRangeTab) => {
    if (next === 'all') {
      setFilter((prev) => ({ ...prev, todayOnly: false, source: null }));
    } else {
      setFilter((prev) => ({ ...prev, todayOnly: true }));
    }
  };

  const handleSourceToggle = (source: ProfileTimelineSource) => {
    setFilter((prev) => ({
      ...prev,
      source: prev.source === source ? null : source,
    }));
  };

  const handleClearFilters = () => {
    setFilter(DEFAULT_TIMELINE_FILTER);
    setSearching(false);
  };

  const isNoPermission = status === 'no-permission';
  const scopeBlocked = !hasVerifiedPersonalWorkspace || accessDenied;
  const retryHandler =
    !accessDenied && (onRetry || onRefresh)
      ? () => runRefresh(onRetry ?? onRefresh)
      : undefined;

  const combinedErrorBanner = errorBanner ?? localError;
  const isUnavailable =
    scopeBlocked ||
    status === 'error' ||
    (effectiveItems.length === 0 && (partial || limited));
  const isInitialLoading =
    !scopeBlocked && status === 'loading' && effectiveItems.length === 0;
  const showEmptyBody =
    scopeBlocked || isInitialLoading || sections.length === 0;

  return (
    <Screen
      testID="profile-timeline-screen"
      title={m.profileTimelineTitle}
      onBack={onBack || searching ? handleBack : undefined}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && !scopeBlocked ? (
          <IconButton
            testID="profile-timeline-search"
            icon={searching ? 'close' : 'search'}
            accessibilityLabel={
              searching ? m.commonClose : m.profileTimelineSearch
            }
            selected={searching || filter.query.trim().length > 0}
            onPress={() => (searching ? closeSearch() : setSearching(true))}
          />
        ) : undefined
      }
    >
      {isNoPermission ? (
        <ScreenStateGate
          status="no-permission"
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.profileTimelineEmpty,
            errorTitle: m.profileTimelineUnavailable,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          {null}
        </ScreenStateGate>
      ) : (
        <View style={styles.flex}>
          {!scopeBlocked ? (
            <ProfileTimelineFilterBar
              filter={filter}
              searching={searching}
              locale={locale}
              onQueryChange={(query) =>
                setFilter((prev) => ({ ...prev, query }))
              }
              onRangeChange={handleRangeChange}
              onToggleSource={handleSourceToggle}
            />
          ) : null}

          {!scopeBlocked &&
          effectiveItems.length > 0 &&
          (offline || combinedErrorBanner || partial) ? (
            <View
              style={{
                paddingHorizontal: theme.mobile.gutter,
                paddingTop: theme.space['2'],
                gap: theme.space['2'],
              }}
            >
              {offline ? (
                <Banner
                  testID="timeline-offline-banner"
                  tone="offline"
                  title={m.screenOfflineTitle}
                  description={m.screenOfflineDescription}
                  actionLabel={retryHandler ? m.commonRetry : undefined}
                  onAction={retryHandler}
                />
              ) : null}
              {combinedErrorBanner ? (
                <Banner
                  testID="timeline-error-banner"
                  tone="error"
                  title={combinedErrorBanner}
                  actionLabel={retryHandler ? m.commonRetry : undefined}
                  onAction={retryHandler}
                />
              ) : null}
              {partial ? (
                <Banner
                  testID="timeline-partial-banner"
                  tone="warning"
                  title={m.profileTimelinePartial}
                  actionLabel={retryHandler ? m.commonRetry : undefined}
                  onAction={retryHandler}
                />
              ) : null}
            </View>
          ) : null}

          {showEmptyBody ? (
            <ScrollView
              contentContainerStyle={styles.stateScroll}
              refreshControl={
                !scopeBlocked && (onRefresh || onRetry) ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => runRefresh(onRefresh ?? onRetry)}
                  />
                ) : undefined
              }
            >
              <ProfileTimelineEmptyBody
                scopeBlocked={scopeBlocked}
                accessDenied={accessDenied}
                isInitialLoading={isInitialLoading}
                filterActive={filterActive}
                hasAnyLoadedItems={effectiveItems.length > 0}
                isUnavailable={isUnavailable}
                offline={offline}
                showManualLoadMore={showManualLoadMore}
                loadingMore={effectiveLoadingMore}
                locale={locale}
                onClearFilters={handleClearFilters}
                onLoadMore={canLoadMore ? triggerLoadMore : undefined}
                onRetry={retryHandler}
              />
            </ScrollView>
          ) : (
            <SectionList<ProfileTimelineItem, TimelineDayGroup>
              testID="profile-timeline"
              sections={sections}
              keyExtractor={(item) => `${item.type}:${item.id}`}
              stickySectionHeadersEnabled
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              refreshControl={
                onRefresh ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => runRefresh(onRefresh)}
                  />
                ) : undefined
              }
              onEndReached={
                !filterActive && canLoadMore ? triggerLoadMore : undefined
              }
              onEndReachedThreshold={0.4}
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingBottom: theme.space['8'],
              }}
              renderSectionHeader={({ section }) => {
                const header = formatTimelineDayHeader(
                  section.day,
                  today,
                  locale
                );
                const label = [header.title, header.date]
                  .filter(Boolean)
                  .join(', ');
                return (
                  <View
                    testID={`timeline-day-${section.dayKey}`}
                    accessible
                    accessibilityRole="header"
                    accessibilityLabel={label}
                    style={[
                      styles.dayHeader,
                      {
                        backgroundColor: theme.colors.background,
                        paddingTop: theme.space['3'],
                        paddingBottom: theme.space['2'],
                        gap: theme.space['2'],
                      },
                    ]}
                  >
                    <Text variant="ui" style={styles.flex} numberOfLines={1}>
                      {header.title}
                    </Text>
                    {header.date ? (
                      <Text variant="body-sm" tone="muted" numberOfLines={1}>
                        {header.date}
                      </Text>
                    ) : null}
                  </View>
                );
              }}
              renderItem={({ item, index, section }) => (
                <ProfileTimelineRow
                  item={item}
                  timeLabel={formatTimelineClock(item.createdAt, locale, {
                    timeZone,
                    use24Hour,
                  })}
                  last={index === section.data.length - 1}
                  inlineTime={inlineTime}
                  locale={locale}
                  onOpen={onOpenItem}
                />
              )}
              ListFooterComponent={
                <ProfileTimelineFooter
                  loadingMore={effectiveLoadingMore}
                  showLoadMoreButton={filterActive && canLoadMore}
                  locale={locale}
                  onLoadMore={triggerLoadMore}
                />
              }
            />
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  stateScroll: {
    flexGrow: 1,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
});
