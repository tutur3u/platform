import { Ionicons } from '@expo/vector-icons';
import React, { type ReactNode, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import {
  Dialog,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  type ScreenStatus,
  SearchField,
  Text,
  useTheme,
} from '../../../ui';
import { minutesText } from './amounts';
import { DayBar } from './DayBar';
import { type DayHabit, gardenState } from './dayModel';
import { DaySummary } from './DaySummary';
import { GardenCard } from './GardenCard';
import type { HabitActs, RunningTimer } from './HabitActions';
import { HabitDayRow } from './HabitDayRow';
import { AmountSheet, MoodSheet } from './HabitSheets';
import { useSettledDone } from './useSettledDone';

/** From this width on, the page has the margins of a tablet. */
const TABLET = 700;
/** From this width on, a habit fits in one line with room for its name. */
export const WIDE = 800;
/** Lines longer than this are hard to follow with the eye. */
const WIDEST = 1100;

export interface HabitsDayScreenProps {
  readonly status: ScreenStatus;
  readonly offline: boolean;
  readonly errorBanner: string | null;
  readonly errorDescription: string | undefined;
  readonly locale: Locale;
  readonly day: string;
  readonly today: string;
  readonly habits: readonly DayHabit[];
  readonly timer: RunningTimer | null;
  readonly busy: ReadonlySet<string>;
  readonly acts: Omit<HabitActs, 'askMood' | 'more'>;
  readonly onSetMood: (habit: DayHabit, mood: number) => void;
  readonly onDiscardTimer: () => void;
  readonly onOpenDay: (day: string) => void;
  readonly onChooseDay: () => void;
  readonly onCreateHabit: (() => void) | undefined;
  readonly onOpenArchived: (() => void) | undefined;
  readonly onBack: (() => void) | undefined;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onRetry: () => void;
  /** Whose habits these are and how up to date they are. */
  readonly sync: ReactNode;
  /** Stays above the habits, also while they cannot be read. */
  readonly notice: ReactNode;
}

type Item =
  | {
      readonly key: string;
      readonly type: 'habit';
      readonly habit: DayHabit;
      readonly first: boolean;
      readonly last: boolean;
    }
  | { readonly key: 'completed' | 'nothing'; readonly type: 'line' };

/** The habits of one day: what is left first, then what is done. */
export function HabitsDayScreen({
  status,
  offline,
  errorBanner,
  errorDescription,
  locale,
  day,
  today,
  habits,
  timer,
  busy,
  acts: given,
  onSetMood,
  onDiscardTimer,
  onOpenDay,
  onChooseDay,
  onCreateHabit,
  onOpenArchived,
  onBack,
  refreshing,
  onRefresh,
  onRetry,
  sync,
  notice,
}: HabitsDayScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { width } = useWindowDimensions();
  // The window of a split screen changes, so the list is measured itself.
  const [listWidth, setListWidth] = useState(width);
  const [query, setQuery] = useState<string | null>(null);
  const [showsDone, setShowsDone] = useState(false);
  const [moodFor, setMoodFor] = useState<DayHabit | null>(null);
  const [amountFor, setAmountFor] = useState<DayHabit | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const isToday = day === today;
  // The first habits that arrive are in order at once.
  const done = useSettledDone(habits, habits.length > 0 ? day : '');
  const garden = useMemo(() => gardenState(habits), [habits]);
  const acts: HabitActs = {
    ...given,
    askMood: setMoodFor,
    more: (habit) => {
      if (habit.kind === 'amount') setAmountFor(habit);
    },
  };

  const wanted = query?.trim() ? query : null;
  const items = useMemo((): readonly Item[] => {
    const found = wanted
      ? habits.filter(({ tracker }) =>
          matchesSearchQuery([tracker.name], wanted)
        )
      : habits;
    const group = (all: readonly DayHabit[]): Item[] =>
      all.map((habit, index) => ({
        key: habit.id,
        type: 'habit',
        habit,
        first: index === 0,
        last: index === all.length - 1,
      }));
    // A search finds what is done as well, without another tap.
    if (wanted) return group(found);
    const isDone = ({ id }: DayHabit) => done.has(id) && timer?.habitId !== id;
    const finished = habits.filter(isDone);
    const left = habits.filter((habit) => !isDone(habit));
    return [
      ...(left.length === 0 && finished.length > 0
        ? [{ key: 'nothing', type: 'line' } as const]
        : group(left)),
      ...(finished.length > 0
        ? [{ key: 'completed', type: 'line' } as const]
        : []),
      ...(showsDone ? group(finished) : []),
    ];
  }, [habits, wanted, done, showsDone, timer?.habitId]);

  const line = (key: 'completed' | 'nothing') =>
    key === 'nothing' ? (
      <Text
        variant="body-sm"
        tone="muted"
        style={{ paddingVertical: theme.space['3'] }}
      >
        {m.habitDayNothingLeft}
      </Text>
    ) : (
      <Pressable
        testID="habits-completed"
        accessibilityRole="button"
        accessibilityState={{ expanded: showsDone }}
        onPress={() => setShowsDone(!showsDone)}
        style={({ pressed }) => [
          styles.line,
          {
            minHeight: theme.mobile.touchTarget,
            marginTop: theme.space['3'],
            gap: theme.space['2'],
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons
          name={showsDone ? 'chevron-down' : 'chevron-forward'}
          size={16}
          color={theme.colors.mutedForeground}
          accessible={false}
        />
        <Text variant="ui-sm" tone="muted">
          {formatMessage(
            isToday ? m.habitDayCompletedToday : m.habitDayCompleted,
            { count: habits.filter(({ id }) => done.has(id)).length }
          )}
        </Text>
      </Pressable>
    );

  const isEmpty = habits.length === 0;
  return (
    <Screen
      title={m.habitsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <>
          {isEmpty ? null : (
            <IconButton
              testID="habits-search-toggle"
              icon={query === null ? 'search' : 'close'}
              accessibilityLabel={
                query === null ? m.habitDaySearch : m.habitDaySearchClose
              }
              onPress={() => setQuery(query === null ? '' : null)}
            />
          )}
          {onOpenArchived ? (
            <IconButton
              testID="habits-archived"
              icon="archive-outline"
              accessibilityLabel={m.habitsArchivedTitle}
              onPress={onOpenArchived}
            />
          ) : null}
          {onCreateHabit ? (
            <IconButton
              testID="habits-create"
              icon="add"
              accessibilityLabel={m.habitsCreateTrackerAction}
              onPress={onCreateHabit}
            />
          ) : null}
        </>
      }
    >
      <ScreenStateGate
        // After a failed load nobody knows whether there is nothing.
        status={
          status === 'ready' && isEmpty && !errorBanner ? 'empty' : status
        }
        offline={offline}
        hasSavedContent={!isEmpty}
        errorBanner={errorBanner}
        emptyIcon="checkmark-circle-outline"
        onRetry={onRetry}
        onEmptyAction={onCreateHabit}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.habitsEmptyTitle,
          emptyDescription: onCreateHabit
            ? m.habitsEmptyDescription
            : undefined,
          emptyActionLabel: m.habitsCreateTrackerAction,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          testID="habits-list"
          data={items}
          keyExtractor={({ key }) => key}
          onLayout={({ nativeEvent }) => setListWidth(nativeEvent.layout.width)}
          refreshing={refreshing}
          onRefresh={onRefresh}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            {
              paddingHorizontal:
                listWidth >= TABLET
                  ? theme.mobile.tabletGutter
                  : theme.mobile.gutter,
              paddingBottom: theme.space['8'],
            },
          ]}
          ListHeaderComponent={
            <View
              style={{
                gap: theme.space['3'],
                paddingTop: theme.space['2'],
                paddingBottom: theme.space['3'],
              }}
            >
              {query === null ? null : (
                <SearchField
                  testID="habits-search"
                  value={query}
                  onChangeText={setQuery}
                  placeholder={m.habitDaySearch}
                  clearLabel={m.commonClearSearch}
                />
              )}
              <View>
                <DayBar
                  day={day}
                  today={today}
                  locale={locale}
                  onOpenDay={onOpenDay}
                  onChooseDay={onChooseDay}
                />
                {sync}
              </View>
              {notice}
              <DaySummary
                habits={habits}
                isToday={isToday}
                timer={timer}
                busy={busy}
                locale={locale}
                acts={acts}
                onDiscardTimer={() => setDiscarding(true)}
              />
              <GardenCard garden={garden} locale={locale} />
            </View>
          }
          ListEmptyComponent={
            wanted ? <EmptyState title={m.commonNoSearchResults} /> : null
          }
          renderItem={({ item }) =>
            item.type === 'line' ? (
              line(item.key)
            ) : (
              <View
                style={[
                  styles.frame,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                  item.first && {
                    borderTopWidth: 1,
                    borderTopLeftRadius: theme.radius.lg,
                    borderTopRightRadius: theme.radius.lg,
                  },
                  item.last
                    ? {
                        borderBottomWidth: 1,
                        borderBottomLeftRadius: theme.radius.lg,
                        borderBottomRightRadius: theme.radius.lg,
                      }
                    : { borderBottomWidth: StyleSheet.hairlineWidth },
                ]}
              >
                <HabitDayRow
                  habit={item.habit}
                  day={day}
                  isToday={isToday}
                  timer={timer}
                  busy={busy.has(item.habit.id)}
                  wide={listWidth >= WIDE}
                  locale={locale}
                  acts={acts}
                  onOpenDay={onOpenDay}
                />
              </View>
            )
          }
        />
      </ScreenStateGate>
      <MoodSheet
        habit={moodFor}
        locale={locale}
        onChoose={onSetMood}
        onClose={() => setMoodFor(null)}
      />
      <AmountSheet
        habit={amountFor}
        locale={locale}
        onAdd={acts.add}
        onOpenForm={acts.openForm}
        onClose={() => setAmountFor(null)}
      />
      <Dialog
        testID="habit-timer-discard-dialog"
        visible={discarding && timer !== null}
        title={m.habitDayTimerDiscardTitle}
        description={formatMessage(m.habitDayTimerDiscardBody, {
          time: minutesText(timer?.minutes ?? 0, locale),
        })}
        confirmLabel={m.habitDayTimerDiscard}
        cancelLabel={m.habitDayTimerKeep}
        destructive
        onConfirm={() => {
          setDiscarding(false);
          onDiscardTimer();
        }}
        onCancel={() => setDiscarding(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: WIDEST, alignSelf: 'center' },
  line: { flexDirection: 'row', alignItems: 'center' },
  frame: { borderLeftWidth: 1, borderRightWidth: 1, overflow: 'hidden' },
});
