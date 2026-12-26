import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ScreenStateGate,
  SearchField,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatZonedShortDate } from './partsHelpers';
import type { TimeTaskLinkFilter, TimeTaskLinkOption } from './partsTypes';

export interface TaskLinkPickerSheetProps {
  /** Account and workspace scope key; changing it clears search draft and cancels pending debounce. */
  scopeKey: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  timeZone?: string;
  tasks: readonly TimeTaskLinkOption[];
  totalCount?: number;
  selectedTaskId: string | null;
  filter: TimeTaskLinkFilter;
  searchQuery: string;
  /** Debounce delay in ms before forwarding typed search text (matches Flutter 300ms). */
  searchDebounceMs?: number;
  loadingMore?: boolean;
  hasMore?: boolean;
  onSearchChange: (query: string) => void;
  onFilterChange: (filter: TimeTaskLinkFilter) => void;
  onSelectTask: (task: TimeTaskLinkOption | null) => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  onClose: () => void;
}

function resolveTicketLabel(task: TimeTaskLinkOption): string | null {
  if (task.displayNumber === null || task.displayNumber === undefined) {
    return null;
  }
  const rawPrefix = task.ticketPrefix?.trim();
  const prefix =
    rawPrefix && rawPrefix.length > 0 ? rawPrefix.toUpperCase() : 'TASK';
  return `${prefix}-${task.displayNumber}`;
}

function resolvePriorityLabel(
  priority: string | null | undefined,
  m: ReturnType<typeof getMessages>
): string | null {
  switch (priority?.trim().toLowerCase()) {
    case 'critical':
      return m.tasksPriorityUrgent;
    case 'high':
      return m.tasksPriorityHigh;
    case 'normal':
      return m.tasksPriorityMedium;
    case 'low':
      return m.tasksPriorityLow;
    default:
      return null;
  }
}

/**
 * Searchable, paginated task link picker matching Flutter's `TaskLinkPickerSheet`.
 * Closing or cancelling never stops or alters any running timer.
 */
export function TaskLinkPickerSheet({
  scopeKey,
  visible,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  timeZone = 'UTC',
  tasks,
  totalCount,
  selectedTaskId,
  filter,
  searchQuery,
  searchDebounceMs = 300,
  loadingMore = false,
  hasMore = false,
  onSearchChange,
  onFilterChange,
  onSelectTask,
  onLoadMore,
  onRetry,
  onClose,
}: TaskLinkPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setDraftQuery('');
    if (visible) {
      onCloseRef.current();
    }
    // Clear draft, cancel debounce, and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  useEffect(() => {
    setDraftQuery(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, []);

  const handleSearchInput = (next: string) => {
    setDraftQuery(next);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const normalized = next.trim();
    if (normalized.length === 0 || searchDebounceMs <= 0) {
      onSearchChange(normalized);
      return;
    }
    const activeScope = scopeKey;
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      if (scopeRef.current !== activeScope) return;
      onSearchChange(normalized);
    }, searchDebounceMs);
  };

  const handleSelect = (task: TimeTaskLinkOption | null) => {
    onSelectTask(task);
    onClose();
  };

  const resolvedCount = totalCount ?? tasks.length;
  const showInteractiveChrome = status !== 'no-permission';

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.timerLinkTask}
      closeLabel={m.commonClose}
      scrollable={false}
      testID="task-link-picker-sheet"
      footer={
        showInteractiveChrome ? (
          <View style={{ gap: theme.space['2'] }}>
            <Button
              testID="task-link-picker-clear"
              label={m.timerTaskPickerNoTask}
              variant="outline"
              onPress={() => handleSelect(null)}
              fullWidth
            />
            <Button
              testID="task-link-picker-cancel"
              label={m.commonCancel}
              variant="ghost"
              onPress={onClose}
              fullWidth
            />
          </View>
        ) : undefined
      }
    >
      <View style={[styles.container, { gap: theme.space['3'] }]}>
        {showInteractiveChrome ? (
          <>
            <SearchField
              testID="task-link-picker-search"
              value={draftQuery}
              onChangeText={handleSearchInput}
              placeholder={m.timerTaskPickerSearch}
              clearLabel={m.commonClearSearch}
            />

            <View style={[styles.filterRow, { gap: theme.space['2'] }]}>
              <Pressable
                testID="task-link-filter-assigned"
                accessibilityRole="button"
                accessibilityState={{ selected: filter === 'assigned_to_me' }}
                onPress={() => {
                  if (filter !== 'assigned_to_me') {
                    onFilterChange('assigned_to_me');
                  }
                }}
                style={[
                  styles.chip,
                  {
                    minHeight: theme.mobile.touchTarget,
                    borderRadius: theme.radius.full,
                    borderColor:
                      filter === 'assigned_to_me'
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                    backgroundColor:
                      filter === 'assigned_to_me'
                        ? theme.colors.accent
                        : theme.colors.surface,
                  },
                ]}
              >
                <Text
                  variant="small"
                  tone={filter === 'assigned_to_me' ? 'primary' : 'default'}
                >
                  {m.timerTaskPickerAssignedToMe}
                </Text>
              </Pressable>

              <Pressable
                testID="task-link-filter-all"
                accessibilityRole="button"
                accessibilityState={{ selected: filter === 'all' }}
                onPress={() => {
                  if (filter !== 'all') {
                    onFilterChange('all');
                  }
                }}
                style={[
                  styles.chip,
                  {
                    minHeight: theme.mobile.touchTarget,
                    borderRadius: theme.radius.full,
                    borderColor:
                      filter === 'all'
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                    backgroundColor:
                      filter === 'all'
                        ? theme.colors.accent
                        : theme.colors.surface,
                  },
                ]}
              >
                <Text
                  variant="small"
                  tone={filter === 'all' ? 'primary' : 'default'}
                >
                  {m.timerTaskPickerAllTasks}
                </Text>
              </Pressable>

              <Text
                testID="task-link-picker-count"
                variant="small"
                tone="muted"
                style={styles.countText}
              >
                {formatMessage(
                  m.timerTaskPickerResultCount,
                  { count: resolvedCount },
                  locale
                )}
              </Text>
            </View>
          </>
        ) : null}

        <View style={styles.listFrame}>
          <ScreenStateGate
            status={status}
            offline={offline}
            hasSavedContent={tasks.length > 0}
            errorBanner={errorBanner}
            emptyIcon="checkbox-outline"
            onRetry={onRetry}
            labels={{
              loading: m.commonLoading,
              emptyTitle: m.timerTaskPickerNoMatchingTasks,
              errorTitle: m.commonSomethingWentWrong,
              errorDescription: errorDescription ?? m.homeSectionLoadFailed,
              retryLabel: m.commonRetry,
              offlineTitle: m.screenOfflineTitle,
              offlineDescription: m.screenOfflineDescription,
              noPermissionTitle: m.screenNoPermissionTitle,
              noPermissionDescription: m.screenNoPermissionDescription,
            }}
          >
            {tasks.length === 0 ? (
              <EmptyState
                icon="checkbox-outline"
                title={m.timerTaskPickerNoMatchingTasks}
              />
            ) : (
              <FlatList
                testID="task-link-picker-list"
                data={tasks}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: theme.space['2'] }}
                onEndReached={() => {
                  if (hasMore && !loadingMore && onLoadMore) {
                    onLoadMore();
                  }
                }}
                onEndReachedThreshold={0.3}
                ListFooterComponent={
                  hasMore && onLoadMore ? (
                    <Button
                      testID="task-link-picker-load-more"
                      label={m.commonLoadMore}
                      variant="outline"
                      size="sm"
                      loading={loadingMore}
                      disabled={loadingMore}
                      onPress={onLoadMore}
                      fullWidth
                    />
                  ) : null
                }
                renderItem={({ item }) => {
                  const selected = item.id === selectedTaskId;
                  const title =
                    item.name.trim().length > 0
                      ? item.name.trim()
                      : m.taskBoardDetailUntitledTask;
                  const ticket = resolveTicketLabel(item);
                  const priority = resolvePriorityLabel(item.priority, m);
                  const dueText = formatZonedShortDate(
                    item.endDate,
                    timeZone,
                    locale
                  );
                  const startText = !dueText
                    ? formatZonedShortDate(item.startDate, timeZone, locale)
                    : null;
                  const timeHint = dueText
                    ? formatMessage(
                        m.taskBoardDetailDueAt,
                        { date: dueText },
                        locale
                      )
                    : startText
                      ? formatMessage(
                          m.taskBoardDetailStartsAt,
                          { date: startText },
                          locale
                        )
                      : null;
                  const assigneesText = formatMessage(
                    m.timerTaskPickerAssignees,
                    { count: item.assigneeCount },
                    locale
                  );

                  return (
                    <Pressable
                      testID={`task-link-option-${item.id}`}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      accessibilityLabel={title}
                      onPress={() => handleSelect(item)}
                    >
                      <Card
                        style={
                          selected
                            ? {
                                borderColor: theme.colors.primary,
                                backgroundColor: theme.colors.accent,
                              }
                            : undefined
                        }
                      >
                        <View style={{ gap: theme.space['1.5'] }}>
                          <View style={styles.cardHeader}>
                            <Text
                              variant="ui"
                              numberOfLines={2}
                              style={styles.flex}
                            >
                              {title}
                            </Text>
                            <Ionicons
                              name={
                                selected
                                  ? 'checkmark-circle'
                                  : 'ellipse-outline'
                              }
                              size={20}
                              color={
                                selected
                                  ? theme.colors.primary
                                  : theme.colors.mutedForeground
                              }
                              accessible={false}
                              importantForAccessibility="no"
                            />
                          </View>

                          {ticket || item.boardName || item.listName ? (
                            <View
                              style={[
                                styles.pillWrap,
                                { gap: theme.space['1.5'] },
                              ]}
                            >
                              {ticket ? (
                                <Badge label={ticket} tone="neutral" calm />
                              ) : null}
                              {item.boardName?.trim() ? (
                                <Badge
                                  label={item.boardName.trim()}
                                  tone="blue"
                                  calm
                                />
                              ) : null}
                              {item.listName?.trim() ? (
                                <Badge
                                  label={item.listName.trim()}
                                  tone="teal"
                                  calm
                                />
                              ) : null}
                            </View>
                          ) : null}

                          <Text variant="small" tone="muted">
                            {[priority, timeHint, assigneesText]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>
                      </Card>
                    </Pressable>
                  );
                }}
              />
            )}
          </ScreenStateGate>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    maxHeight: 500,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    marginLeft: 'auto',
  },
  listFrame: {
    minHeight: 160,
    maxHeight: 340,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  flex: {
    flex: 1,
  },
  pillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
