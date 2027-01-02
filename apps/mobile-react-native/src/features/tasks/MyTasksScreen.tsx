import React, { useMemo } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
  type SorbetHueName,
} from '../../ui';
import { MyTaskCard, taskSectionMeta } from './MyTaskCard';
import type { MyTaskItem, MyTaskSectionId, TaskPriority } from './types';

export interface MyTasksScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  tasks: readonly MyTaskItem[];
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  selectedPriority: TaskPriority | null;
  onSelectPriority: (priority: TaskPriority | null) => void;
  selectedBoardId: string | null;
  onSelectBoardId: (boardId: string | null) => void;
  collapsedSections: readonly MyTaskSectionId[];
  onToggleSection: (section: MyTaskSectionId) => void;
  /** Left out in a read-only list. */
  onOpenTask?: (task: MyTaskItem) => void;
  onCompleteTask?: (task: MyTaskItem) => void;
  onSnoozeTask?: (task: MyTaskItem) => void;
  onCreateTask?: () => void;
  hasMoreCompleted?: boolean;
  onLoadMoreCompleted?: () => void;
  onBack?: () => void;
  subtitle?: string;
  headerRight?: React.ReactNode;
  /** Shown above the list in every state. */
  notice?: React.ReactNode;
  onRetry?: () => void;
  /** Pull to refresh; left out where the screen has none. */
  onRefresh?: () => void;
  refreshing?: boolean;
  errorDescription?: string;
}

interface TaskSection {
  id: MyTaskSectionId;
  title: string;
  icon: IconName;
  tone: SorbetHueName;
  totalCount: number;
  collapsed: boolean;
  data: readonly MyTaskItem[];
}

const SECTION_ORDER: readonly MyTaskSectionId[] = [
  'overdue',
  'today',
  'upcoming',
  'noDate',
  'completed',
];

export function MyTasksScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  tasks,
  searchQuery,
  onSearchQueryChange,
  selectedPriority,
  onSelectPriority,
  selectedBoardId,
  onSelectBoardId,
  collapsedSections,
  onToggleSection,
  onOpenTask,
  onCompleteTask,
  onSnoozeTask,
  onCreateTask,
  hasMoreCompleted = false,
  onLoadMoreCompleted,
  onBack,
  subtitle,
  headerRight,
  notice,
  onRetry,
  onRefresh,
  refreshing = false,
  errorDescription,
}: MyTasksScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const query = normalizeSearchText(searchQuery);

  const boardOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of tasks) {
      if (task.boardId && task.boardName) map.set(task.boardId, task.boardName);
    }
    return [
      { value: '__all__', label: m.taskBoardsFilterAll },
      ...Array.from(map.entries()).map(([value, label]) => ({ value, label })),
    ];
  }, [tasks, m.taskBoardsFilterAll]);

  const priorityOptions = useMemo(
    () => [
      { value: '__all__', label: m.taskBoardsFilterAll },
      { value: 'critical', label: m.tasksPriorityUrgent },
      { value: 'high', label: m.tasksPriorityHigh },
      { value: 'normal', label: m.tasksPriorityMedium },
      { value: 'low', label: m.tasksPriorityLow },
    ],
    [m]
  );

  const filtering =
    query.length > 0 || selectedPriority !== null || selectedBoardId !== null;

  const sections = useMemo<readonly TaskSection[]>(() => {
    const matching = tasks.filter((task) => {
      if (selectedPriority !== null && task.priority !== selectedPriority)
        return false;
      if (selectedBoardId && task.boardId !== selectedBoardId) return false;
      if (!query) return true;
      return matchesSearchQuery(
        [
          task.title,
          task.boardName,
          task.listName,
          ...(task.labels?.map((l) => l.name) ?? []),
        ],
        searchQuery
      );
    });

    return SECTION_ORDER.map((id) => {
      const items = matching.filter((t) => t.section === id);
      const collapsed = collapsedSections.includes(id);
      return {
        id,
        ...taskSectionMeta(id, locale),
        totalCount: items.length,
        collapsed,
        data: collapsed ? [] : items,
      };
    }).filter((sec) => sec.totalCount > 0);
  }, [
    tasks,
    selectedPriority,
    selectedBoardId,
    query,
    collapsedSections,
    locale,
  ]);

  const clearFilters = () => {
    onSearchQueryChange('');
    onSelectPriority(null);
    onSelectBoardId(null);
  };

  return (
    <Screen
      title={m.tasksMyTasks}
      subtitle={subtitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onCreateTask ? (
          <>
            {headerRight}
            <IconButton
              testID="my-tasks-create"
              icon="add"
              variant="primary"
              accessibilityLabel={m.taskBoardDetailCreateTask}
              onPress={onCreateTask}
            />
          </>
        ) : (
          headerRight
        )
      }
    >
      {notice}
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={tasks.length > 0}
        errorBanner={errorBanner}
        emptyIcon="checkmark-done-outline"
        onRetry={onRetry}
        onEmptyAction={onCreateTask}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.tasksAllCaughtUp,
          emptyActionLabel: m.taskBoardDetailCreateTask,
          errorTitle: m.tasksLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<MyTaskItem, TaskSection>
          sections={sections}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['2'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="my-tasks-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.taskBoardDetailSearchTasks}
                clearLabel={m.commonClearSearch}
              />
              <View style={[styles.filtersRow, { gap: theme.space['2'] }]}>
                <Select
                  testID="my-tasks-board-filter"
                  style={styles.flex}
                  value={selectedBoardId ?? '__all__'}
                  options={boardOptions}
                  placeholder={m.placeholderSelectBoard}
                  closeLabel={m.commonClose}
                  onChange={(val) =>
                    onSelectBoardId(val === '__all__' ? null : val)
                  }
                />
                <Select
                  testID="my-tasks-priority-filter"
                  style={styles.flex}
                  value={selectedPriority ?? '__all__'}
                  options={priorityOptions}
                  placeholder={m.placeholderSelectPriority}
                  closeLabel={m.commonClose}
                  onChange={(val) =>
                    onSelectPriority(
                      val === '__all__' ? null : (val as TaskPriority)
                    )
                  }
                />
              </View>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon={filtering ? 'filter-outline' : 'checkmark-circle-outline'}
              tone={filtering ? 'gray' : 'green'}
              title={filtering ? m.tasksNoFilterMatches : m.tasksAllCaughtUp}
              actionLabel={
                filtering ? m.taskBoardDetailClearFilters : undefined
              }
              onAction={filtering ? clearFilters : undefined}
            />
          }
          renderSectionHeader={({ section }) => (
            <Pressable
              testID={`task-section-${section.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${section.title} (${section.totalCount})`}
              accessibilityState={{ expanded: !section.collapsed }}
              onPress={() => onToggleSection(section.id)}
              style={[
                styles.sectionHeader,
                { minHeight: theme.mobile.touchTarget, gap: theme.space['2'] },
              ]}
            >
              <Ionicons
                name={section.icon}
                size={18}
                color={theme.hues[section.tone].ink}
                accessible={false}
              />
              <Text variant="ui" style={styles.flex}>
                {section.title}
              </Text>
              <Badge
                label={String(section.totalCount)}
                tone={section.tone}
                calm
                style={styles.count}
              />
              <Ionicons
                name={section.collapsed ? 'chevron-down' : 'chevron-up'}
                size={16}
                color={theme.colors.mutedForeground}
                accessible={false}
              />
            </Pressable>
          )}
          renderItem={({ item }) => (
            <MyTaskCard
              task={item}
              locale={locale}
              onOpen={onOpenTask ? () => onOpenTask(item) : undefined}
              onComplete={
                onCompleteTask ? () => onCompleteTask(item) : undefined
              }
              onSnooze={onSnoozeTask ? () => onSnoozeTask(item) : undefined}
            />
          )}
          ListFooterComponent={
            hasMoreCompleted && onLoadMoreCompleted ? (
              <View style={{ marginTop: theme.space['3'] }}>
                <Button
                  label={m.commonLoadMore}
                  variant="outline"
                  onPress={onLoadMoreCompleted}
                  fullWidth
                />
              </View>
            ) : null
          }
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  count: { alignSelf: 'center' },
  flex: { flex: 1 },
  filtersRow: { flexDirection: 'row' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
});
