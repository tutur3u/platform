import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Ionicons } from '@expo/vector-icons';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { HabitLogSheet, type HabitLogDraft } from './HabitLogSheet';
import { privateHabitMessages } from './privateHabitMessages';
import { PrivateHabitsButton } from './PrivateHabitsPanel';
import type { PrivateHabitController } from './usePrivateHabits';

export type { HabitLogDraft } from './HabitLogSheet';

export type HabitsTab = 'overview' | 'activity' | 'library';

export interface HabitItem {
  id: string;
  name: string;
  streak: number;
  target: number;
  todayTotal: number;
  unit?: string;
  doneToday: boolean;
  /** Replaces the target and total, for example "1 of 3 this week". */
  progressLabel?: string;
  /** Replaces the plain count; null shows no streak. */
  streakLabel?: string | null;
  /** False when one tap cannot say everything the habit asks for. */
  quickCheck?: boolean;
  /** Amounts one tap adds. */
  quickAdd?: readonly { readonly value: number; readonly label: string }[];
}

export interface HabitActivityItem {
  id: string;
  habitName: string;
  valueLabel: string;
  dateLabel: string;
  note?: string;
}

export interface HabitsScreenProps {
  /** Personal device data is independent of workspace access and sync. */
  privateHabits?: PrivateHabitController;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** The tabs there is something to show in; a single one needs no bar. */
  tabs?: readonly HabitsTab[];
  activeTab: HabitsTab;
  onTabChange: (tab: HabitsTab) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  habits: readonly HabitItem[];
  activities?: readonly HabitActivityItem[];
  entryDateLabel?: string;
  onPressEntryDate?: () => void;
  onCreateHabit?: () => void;
  onOpenArchived?: () => void;
  onOpenHabit?: (habit: HabitItem) => void;
  onQuickCheck?: (habit: HabitItem) => void | Promise<void>;
  onQuickCheckError?: (error: unknown) => void;
  onQuickAdd?: (habit: HabitItem, value: number) => void;
  /** Opens a form of its own in place of the short one of this screen. */
  onStartLog?: (habit: HabitItem) => void;
  onLogEntry?: (draft: HabitLogDraft) => void | Promise<void>;
  onLogEntryError?: (error: unknown) => void;
  onArchiveHabit?: (habit: HabitItem) => void | Promise<void>;
  onArchiveError?: (error: unknown) => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
  /** Stays above the list, also while the list cannot be read. */
  notice?: React.ReactNode;
}

const ALL_TABS: readonly HabitsTab[] = ['overview', 'activity', 'library'];

export function HabitsScreen({
  privateHabits,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  tabs: shownTabs = ALL_TABS,
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  habits,
  activities = [],
  entryDateLabel = '',
  onPressEntryDate,
  onCreateHabit,
  onOpenArchived,
  onOpenHabit,
  onQuickCheck,
  onQuickCheckError,
  onQuickAdd,
  onStartLog,
  onLogEntry,
  onLogEntryError,
  onArchiveHabit,
  onArchiveError,
  refreshing = false,
  onRefresh,
  onRetry,
  onBack,
  notice,
}: HabitsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [loggingHabit, setLoggingHabit] = useState<HabitItem | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<HabitItem | null>(null);
  const [pendingCheckIds, setPendingCheckIds] = useState<readonly string[]>([]);
  const pendingCheckRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const archiveLock = useSubmitLock({ onError: onArchiveError });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleQuickCheck = useCallback(
    (habit: HabitItem) => {
      if (!onQuickCheck || pendingCheckRef.current.has(habit.id)) return;
      pendingCheckRef.current.add(habit.id);
      let result: void | Promise<void>;
      try {
        result = onQuickCheck(habit);
      } catch (error: unknown) {
        pendingCheckRef.current.delete(habit.id);
        onQuickCheckError?.(error);
        return;
      }
      if (result && typeof (result as Promise<void>).then === 'function') {
        if (mountedRef.current) {
          setPendingCheckIds(Array.from(pendingCheckRef.current));
        }
        Promise.resolve(result)
          .then(
            () => undefined,
            (error: unknown) => {
              onQuickCheckError?.(error);
            }
          )
          .finally(() => {
            pendingCheckRef.current.delete(habit.id);
            if (mountedRef.current) {
              setPendingCheckIds(Array.from(pendingCheckRef.current));
            }
          });
      } else {
        pendingCheckRef.current.delete(habit.id);
      }
    },
    [onQuickCheck, onQuickCheckError]
  );

  const tabLabels: Record<HabitsTab, string> = {
    overview: m.habitsOverviewLabel,
    activity: m.habitsActivityLabel,
    library: m.habitsLibraryLabel,
  };
  const tabs = shownTabs.map((key): TabItem<HabitsTab> => ({
    key,
    label: tabLabels[key],
  }));

  const normalizedQuery = normalizeSearchText(searchQuery);
  const visibleHabits = useMemo(() => {
    if (activeTab !== 'overview' || !normalizedQuery) return habits;
    return habits.filter((h) => matchesSearchQuery([h.name], searchQuery));
  }, [activeTab, habits, normalizedQuery, searchQuery]);

  const isEmpty =
    activeTab === 'activity'
      ? activities.length === 0
      : visibleHabits.length === 0;
  // After a failed load nobody knows whether there is nothing.
  const effectiveStatus: ScreenStatus =
    status === 'ready' && isEmpty && !errorBanner ? 'empty' : status;

  return (
    <Screen
      title={m.habitsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
          {onOpenArchived ? (
            <IconButton
              icon="archive-outline"
              accessibilityLabel={m.habitsArchivedTitle}
              onPress={onOpenArchived}
              testID="habits-archived"
            />
          ) : null}
          {onCreateHabit ? (
            <IconButton
              icon="add"
              accessibilityLabel={m.habitsCreateTrackerAction}
              onPress={onCreateHabit}
              testID="habits-create"
            />
          ) : null}
        </View>
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
          gap: theme.space['2'],
        }}
      >
        {privateHabits && activeTab === 'overview' ? (
          <PrivateHabitsButton controller={privateHabits} locale={locale} />
        ) : null}
        {tabs.length > 1 ? (
          <Tabs
            items={tabs}
            value={activeTab}
            onChange={onTabChange}
            testID="habits-tabs"
          />
        ) : null}
        {activeTab === 'overview' ? (
          <SearchField
            value={searchQuery}
            onChangeText={onSearchChange}
            placeholder={m.habitsSearchHint}
            clearLabel={m.commonClearSearch}
            testID="habits-search"
          />
        ) : null}
        {notice}
      </View>

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={habits.length > 0 || activities.length > 0}
        errorBanner={errorBanner}
        emptyIcon="checkmark-circle-outline"
        onRetry={onRetry}
        onEmptyAction={activeTab !== 'activity' ? onCreateHabit : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle:
            activeTab === 'activity'
              ? m.habitsActivityEmptyTitle
              : normalizedQuery
                ? m.commonNoSearchResults
                : m.habitsEmptyTitle,
          emptyDescription:
            activeTab === 'activity'
              ? m.habitsActivityEmptyBody
              : normalizedQuery || !onCreateHabit
                ? undefined
                : m.habitsEmptyDescription,
          emptyActionLabel:
            activeTab !== 'activity' && !normalizedQuery
              ? m.habitsCreateTrackerAction
              : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {activeTab === 'activity' ? (
          <FlatList
            data={activities}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['2'],
            }}
            renderItem={({ item }) => (
              <Card>
                <View style={styles.rowBetween}>
                  <Text variant="ui" style={styles.flex} numberOfLines={1}>
                    {item.habitName}
                  </Text>
                  <Text variant="ui-sm">{item.valueLabel}</Text>
                </View>
                <Text variant="small" tone="muted">
                  {item.dateLabel}
                </Text>
                {item.note ? (
                  <Text variant="body" tone="muted">
                    {item.note}
                  </Text>
                ) : null}
              </Card>
            )}
          />
        ) : (
          <FlatList
            data={visibleHabits}
            refreshing={refreshing}
            onRefresh={onRefresh}
            ListEmptyComponent={
              normalizedQuery ? (
                <EmptyState title={m.commonNoSearchResults} />
              ) : null
            }
            ListHeaderComponent={
              privateHabits && visibleHabits.length > 0 ? (
                <Text variant="small" tone="muted">
                  {privateHabitMessages[locale].shared}
                </Text>
              ) : null
            }
            keyExtractor={(item) => item.id}
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['2'],
            }}
            renderItem={({ item }) => (
              <Card>
                <View style={{ gap: theme.space['2'] }}>
                  <View style={styles.rowBetween}>
                    {onOpenHabit ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.name}
                        onPress={() => onOpenHabit(item)}
                        style={[styles.open, styles.rowBetween]}
                        testID={`habit-open-${item.id}`}
                      >
                        <Text
                          variant="ui"
                          style={styles.flex}
                          numberOfLines={2}
                        >
                          {item.name}
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={18}
                          color={theme.colors.mutedForeground}
                        />
                      </Pressable>
                    ) : (
                      <Text variant="ui" style={styles.flex} numberOfLines={2}>
                        {item.name}
                      </Text>
                    )}
                    {onArchiveHabit ? (
                      <IconButton
                        icon="archive-outline"
                        accessibilityLabel={m.habitsArchiveTrackerAction}
                        onPress={() => setArchiveTarget(item)}
                      />
                    ) : null}
                  </View>

                  <View style={[styles.chips, { gap: theme.space['2'] }]}>
                    {item.streakLabel !== null ? (
                      <Badge
                        label={
                          item.streakLabel ??
                          formatMessage(m.habitsStreakChip, {
                            count: item.streak,
                          })
                        }
                        tone="orange"
                      />
                    ) : null}
                    {item.progressLabel ? (
                      <Text variant="small" tone="muted">
                        {item.progressLabel}
                      </Text>
                    ) : (
                      <>
                        <Badge
                          label={formatMessage(m.habitsTargetChip, {
                            count: item.target,
                          })}
                          tone="blue"
                        />
                        <Text variant="small" tone="muted">
                          {`${m.habitsTodayTotalHint}: ${item.todayTotal}${item.unit ? ` ${item.unit}` : ''}`}
                        </Text>
                      </>
                    )}
                  </View>

                  <View style={[styles.chips, { gap: theme.space['2'] }]}>
                    {onQuickCheck && item.quickCheck !== false ? (
                      <Button
                        label={
                          item.doneToday ? m.habitsMarkedDone : m.habitsMarkDone
                        }
                        variant={item.doneToday ? 'secondary' : 'primary'}
                        size="sm"
                        disabled={pendingCheckIds.includes(item.id)}
                        loading={pendingCheckIds.includes(item.id)}
                        onPress={() => handleQuickCheck(item)}
                        testID={`habit-check-${item.id}`}
                      />
                    ) : item.doneToday ? (
                      <Badge label={m.habitsMetricMet} tone="green" />
                    ) : null}
                    {onQuickAdd
                      ? item.quickAdd?.map(({ value, label }) => (
                          <Button
                            key={value}
                            label={label}
                            accessibilityLabel={`${item.name}: ${label}`}
                            size="sm"
                            onPress={() => onQuickAdd(item, value)}
                            testID={`habit-add-${item.id}-${value}`}
                          />
                        ))
                      : null}
                    {onStartLog || onLogEntry ? (
                      <Button
                        label={m.habitsLogEntryAction}
                        variant="outline"
                        size="sm"
                        onPress={() =>
                          onStartLog ? onStartLog(item) : setLoggingHabit(item)
                        }
                        testID={`habit-log-${item.id}`}
                      />
                    ) : null}
                  </View>
                </View>
              </Card>
            )}
          />
        )}
      </ScreenStateGate>

      {onLogEntry ? (
        <HabitLogSheet
          visible={loggingHabit !== null}
          habitId={loggingHabit?.id ?? null}
          habitName={loggingHabit?.name ?? ''}
          initialTotal={loggingHabit?.todayTotal ?? 0}
          entryDateLabel={entryDateLabel}
          locale={locale}
          onPressEntryDate={onPressEntryDate}
          onLogEntry={onLogEntry}
          onLogEntryError={onLogEntryError}
          onClose={() => setLoggingHabit(null)}
        />
      ) : null}

      <Dialog
        testID="habits-archive-dialog"
        visible={archiveTarget !== null}
        title={m.habitsArchiveTrackerTitle}
        description={m.habitsArchiveTrackerMessage}
        confirmLabel={m.habitsArchiveTrackerAction}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={archiveLock.isLocked}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          const target = archiveTarget;
          if (!target || !onArchiveHabit) return;
          archiveLock.run(async () => {
            await onArchiveHabit(target);
            setArchiveTarget(null);
          });
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  open: {
    flex: 1,
    minHeight: 44,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
